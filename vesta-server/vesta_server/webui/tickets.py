"""Ticket, approval, tool-class and auto-ticket-rule routes
for the dashboard API.

Everything here is a thin HTTP skin over :class:`~vesta_server.tickets.TicketService`
and :class:`~vesta_server.ticketstore.TicketStore` — the lifecycle rules (legal
transitions, who may drive them, redaction) live there, not here. This module's
own job is role/scope enforcement plus translating lifecycle exceptions into the
same ``{"error": ..., "detail": ...}`` JSON shape the rest of the dashboard API
uses (see :class:`~vesta_server.webui.authz.Forbidden`).

**Ownership.** :func:`~vesta_server.webui.authz.guard` only ever checks *role*
and, optionally, *host* scope (``host_param``) — it has no notion of ticket
ownership. So every per-ticket handler that a scoped ``user`` may reach calls
:func:`_owned_or_operator` itself: an operator+ principal passes unconditionally,
a ``user`` principal only if they are the ticket's ``requester_user_id``. An
alert-origin ticket (``requester_user_id is None``) therefore has no owner and
is operator-only, matching the listing rule below.

**Listing.** ``GET /api/tickets`` never takes an ownership/requester filter from
the caller for a scoped ``user`` — it is always narrowed to
``requester_user_id=principal.user_id`` server-side, so a `user` can never widen
their own view by request parameter.

**Auto-ticket rules** (``ticket_rules.py``) live here too, as a thin CRUD skin over
:class:`~vesta_server.ticket_rules.TicketRuleList` — the mirror
``AlertEngine._dispatch`` consults to decide which alerts open a ticket. See
that module for the matching algorithm.
"""

from __future__ import annotations

import json
import logging
from functools import wraps
from typing import TYPE_CHECKING, Any, Callable

from starlette.requests import Request
from starlette.responses import JSONResponse, Response, StreamingResponse
from starlette.routing import Route

from .. import ai, tool_classes
from ..auth import Principal
from ..copilot_tickets import EvidenceReader
from ..jsonbody import read_json
from ..ticket_alerts import TicketAlertReader
from ..ticket_rules import DECISIONS, EVENT_TYPES, KNOWN_SECTIONS, TicketRuleList
from ..ticket_timeline import project
from ..ticketstore import Ticket, TicketApproval, TicketStore
from ..tickets import (
    ApprovalNotFoundError,
    BLOCKED_REASONS,
    KNOWN_CATEGORIES,
    PRIORITIES,
    STATES as TICKET_STATES,
    TicketError,
    TicketService,
    TransitionError,
)
from ..userstore import UserStore
from .authz import Forbidden, guard, require_host, require_user

if TYPE_CHECKING:  # pragma: no cover - import cycle-free typing only
    from ..ticket_assistant import TicketAssistant

# SSE response headers: disable proxy/browser buffering so events flush live —
# the same headers ``webui/__init__.py``'s streaming routes use.
_STREAM_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}


def _sse(event: dict[str, Any]) -> bytes:
    """Encode one ``drive_events`` event as a Server-Sent Events ``data:`` frame.

    A small, deliberate duplicate of ``webui/__init__.py``'s helper of the same
    name: this module documents itself as a thin, standalone skin, and a
    one-line encoder is cheaper to duplicate than to couple two otherwise
    independent route modules over.
    """

    return f"data: {json.dumps(event, default=str)}\n\n".encode()

logger = logging.getLogger("vesta.webui.tickets")

# -- small local helpers (mirrors webui/users.py's shape) ----------------------


async def _body(request: Request) -> dict[str, Any]:
    try:
        data = await read_json(request)
    except Exception:  # noqa: BLE001 - malformed/empty body
        return {}
    return data if isinstance(data, dict) else {}


def _path_int(request: Request, name: str) -> int | None:
    """Parse a path parameter as an int, or ``None`` when it isn't one.

    Routes here declare a plain ``{uid}`` (no ``:int`` converter), so anything
    reaches this parameter — treated as "not found", not a 500.
    """

    try:
        value = int(request.path_params[name])
    except ValueError:
        return None
    # SQLite INTEGER is 64-bit signed; a larger id can name no row, and binding it
    # would raise OverflowError instead of returning "not found".
    if not -(2**63) <= value < 2**63:
        return None
    return value


_STATUS_ERROR_NAMES = {
    400: "invalid",
    403: "forbidden",
    404: "not_found",
    409: "conflict",
    503: "unavailable",
}



def _assistant_on(assistant: Any) -> bool:
    """Whether a ticket turn may run: an assistant exists and its AI switch is on."""

    return assistant is not None and ai.current().enabled("ticket_assistant")

def _err(detail: str, status: int = 400) -> JSONResponse:
    """One error shape for the whole module: ``{"error": ..., "detail": ...}``.

    The ``error`` name is derived from the status, so a 404/409/503 raised here
    reads the same way as one translated from a :class:`TicketError`.
    """

    return JSONResponse(
        {"error": _STATUS_ERROR_NAMES.get(status, "error"), "detail": detail},
        status_code=status,
    )


def _ticket_error_response(exc: TicketError) -> JSONResponse:
    """Render a lifecycle exception as the dashboard API's standard error shape."""

    if isinstance(exc, TransitionError):
        return JSONResponse(exc.as_dict(), status_code=exc.status_code)
    error = _STATUS_ERROR_NAMES.get(exc.status_code, "error")
    return JSONResponse({"error": error, "detail": str(exc)}, status_code=exc.status_code)


def _catches_ticket_errors(handler: Callable) -> Callable:
    """Translate :class:`Forbidden`/:class:`TicketError` into a JSON response.

    ``guard()`` only catches the ``Forbidden`` it itself raises (the min-role
    check); ownership checks and lifecycle errors happen *inside* the handler,
    so they need their own translation layer. Composed as
    ``guard(_catches_ticket_errors(handler), ...)``.
    """

    @wraps(handler)
    async def wrapped(request: Request) -> JSONResponse:
        try:
            return await handler(request)
        except Forbidden as exc:
            return exc.response
        except TicketError as exc:
            return _ticket_error_response(exc)

    return wrapped


def _actor(principal: Principal) -> str:
    """Render a principal as a ``TicketService`` actor string.

    Only the two documented forms are produced: ``"operator:<uid>"`` for
    operator+ callers (superuser collapses into "operator" here — both may
    drive anything an operator may, per ``tickets.py``'s ``_ROLE_PREFIXES``) and
    ``"user:<uid>"`` for the scoped role. A ``None`` user id (the legacy shared
    env-token superuser has no user row) drops the suffix rather than rendering
    a literal ``"operator:None"``.
    """

    role = "operator" if principal.at_least("operator") else "user"
    return f"{role}:{principal.user_id}" if principal.user_id is not None else role


def _owned_or_operator(principal: Principal, ticket: Ticket) -> None:
    """Raise :class:`Forbidden` unless ``principal`` may see ``ticket``.

    Operator+ always passes. A scoped ``user`` passes only if they are the
    ticket's requester; an alert-origin ticket (``requester_user_id is None``)
    has no owner and so is never visible to a `user`.
    """

    if principal.at_least("operator"):
        return
    if ticket.requester_user_id is None or ticket.requester_user_id != principal.user_id:
        raise Forbidden(403, "not your ticket")


def _affordances(tickets: TicketService, ticket: Ticket, principal: Principal) -> dict[str, Any]:
    """A ticket's ``as_dict()`` plus what *this* principal may legally do to it.

    Computed from :meth:`TicketService.can_transition`/``can_block``/
    ``can_unblock`` rather than duplicated here, so the dashboard's buttons can
    only ever offer a move the service would actually accept — the point of
    this whole change. Kept out of ``Ticket.as_dict()`` itself: that dataclass
    has no principal and should not grow one.
    """

    actor = _actor(principal)
    payload = ticket.as_dict()
    payload["allowed_transitions"] = sorted(
        s for s in TICKET_STATES if tickets.can_transition(ticket, s, actor)
    )
    payload["allowed_blocks"] = sorted(
        r for r in BLOCKED_REASONS if tickets.can_block(ticket, r, actor)
    )
    payload["can_unblock"] = tickets.can_unblock(ticket, actor)
    return payload


def _validate_priority(value: str) -> str | None:
    """Return an error message if ``value`` is outside the closed vocabulary."""

    if value not in PRIORITIES:
        return f"priority must be one of {', '.join(PRIORITIES)}"
    return None


def _warn_if_unknown_category(category: Any) -> None:
    """Log (never reject) a category outside the advertised vocabulary.

    Matches ``ticket_rules.KNOWN_SECTIONS``' discipline: the vocabulary is
    advertised for the dashboard's dropdown, not enforced, because nothing
    downstream branches on a ticket's category the way it does on priority.
    """

    if category and category not in KNOWN_CATEGORIES:
        logger.info("ticket category %r is outside the advertised vocabulary", category)


#: What a ticket's genesis row says, by origin. The timeline renders a creation
#: event's reason as its line (``ticket_timeline._state_text``), which is where
#: "opened from an alert" already comes from; an origin
#: with no entry keeps the store's own "ticket created".
_CREATION_REASONS: dict[str, str] = {
    "copilot": "opened from an Ask vesta conversation",
}


def build_ticket_routes(
    *,
    tickets: TicketService,
    store: TicketStore,
    user_store: UserStore | None = None,
    ticket_rules: TicketRuleList | None = None,
    assistant: TicketAssistant | None = None,
    alert_reader: TicketAlertReader | None = None,
    evidence_reader: EvidenceReader | None = None,
) -> list[Route]:
    """Ticket/approval/tool-class routes. See module docstring.

    ``assistant`` and ``alert_reader`` are optional: a
    server with no usable Anthropic client has no assistant, one without a
    telemetry surface has no alert reader, and only the route that genuinely
    needs each (``/chat/stream``, ``/alerts``) answers ``503`` without it —
    every other ticket route works whether or not they are configured.

    ``evidence_reader`` resolves a copilot chat session to the read-only calls
    that ran in it, so a ticket drafted out of a conversation can record what had
    already been checked. It is a callable rather than the session registry
    itself: this module must not learn about ``chat.py``, and what it needs from
    there is one answer, not an object.
    """

    async def _record_prior_checks(
        ticket: Ticket, session_id: Any, principal: Principal
    ) -> None:
        """Note the read-only calls a drafting conversation had already run.

        Best-effort and deliberately server-composed: the list is derived from
        the chat session itself, not taken from the request, so the trail keeps
        saying what happened rather than what a caller typed. A session that has
        expired, or no ``evidence_reader`` at all, simply means no row — the
        ticket was still opened, and a missing note is not a failed creation.
        """

        if evidence_reader is None or not session_id:
            return
        try:
            calls = await evidence_reader(str(session_id))
        except Exception:  # noqa: BLE001 - a note is never worth losing a ticket over
            logger.warning("could not read prior checks for %s", ticket.id, exc_info=True)
            return
        if not calls:
            return
        await tickets.append_event(
            ticket.id,
            kind="note",
            actor=_actor(principal),
            summary="already checked in the conversation this came from: "
            + ", ".join(
                f"`{c['tool']}`" + (f" on {c['agent_id']}" if c.get("agent_id") else "")
                for c in calls
            ),
            fields={"prior_checks": calls},
        )

    # -- tickets -------------------------------------------------------------

    async def api_tickets_list(request: Request) -> JSONResponse:
        principal = require_user(request)
        q = request.query_params
        try:
            limit = int(q.get("limit", "50"))
        except ValueError:
            limit = 50
        state = q.get("state")
        states_param = q.get("states")
        states = [s for s in states_param.split(",") if s] if states_param else None
        if not principal.at_least("operator"):
            # A scoped `user` only ever sees their own tickets — never a
            # request-supplied requester/agent filter. Alert-origin tickets
            # (requester_user_id is None) are excluded by construction.
            rows = await store.list(
                state=state,
                states=states,
                requester_user_id=principal.user_id,
                limit=limit,
            )
        else:
            agent_id = q.get("agent_id")
            requester_param = q.get("requester_user_id")
            try:
                requester_user_id = int(requester_param) if requester_param else None
            except ValueError:
                return _err("requester_user_id must be an integer")
            # SQLite INTEGER is 64-bit signed; binding a larger id raises
            # OverflowError in the driver instead of matching no ticket.
            if requester_user_id is not None and not -(2**63) <= requester_user_id < 2**63:
                return _err("requester_user_id must be an integer")
            rows = await store.list(
                state=state,
                states=states,
                requester_user_id=requester_user_id,
                agent_id=agent_id,
                limit=limit,
            )
        return JSONResponse(
            {
                "tickets": [
                    {**_affordances(tickets, t, principal), "assistant_available": _assistant_on(assistant)}
                    for t in rows
                ]
            }
        )

    async def api_tickets_vocabulary(_request: Request) -> JSONResponse:
        """The vocabulary the dashboard's ticket UI actually accepts.

        Derived from ``tickets.py``'s live constants so the dashboard never
        hardcodes a second copy that can drift from what the service enforces
        — the exact failure mode this endpoint exists to close off.
        """

        return JSONResponse(
            {
                "states": sorted(TICKET_STATES),
                "blocked_reasons": sorted(BLOCKED_REASONS),
                "priorities": list(PRIORITIES),
                "categories": sorted(KNOWN_CATEGORIES),
            }
        )

    async def api_tickets_summary(request: Request) -> JSONResponse:
        """Bucket counts for the dashboard's grouped ticket list.

        Narrowed to one requester's tickets for a scoped `user`, mirroring
        ``api_tickets_list``'s own scoping rule.
        """

        principal = require_user(request)
        requester_user_id = None if principal.at_least("operator") else principal.user_id
        counts = await store.counts(requester_user_id=requester_user_id)
        return JSONResponse(counts)

    async def api_tickets_create(request: Request) -> JSONResponse:
        """Open a ticket, optionally starting work on it in the same call.

        ``start_immediately`` is a convenience over the two calls the dashboard
        would otherwise make, **not** a way around the ``new -> in_progress``
        gate. It goes through :meth:`TicketService.transition` as the caller,
        so ``tickets.py``'s ``_ACTORS`` rule still decides: system/operator may
        start work, a requester may not ("opening a ticket does not entitle its
        author to drive its lifecycle"). Issuing it as ``actor="system"`` on a
        requester's behalf would have made the flag a bypass of exactly that
        rule, so it does not.

        A refused start is reported, never forced and never fatal: the ticket
        was created and that write is durable, so the response is still 201 with
        the ticket, plus ``started`` and — when it did not start — ``start_error``
        carrying the lifecycle's own reason. Failing the whole call would lose a
        ticket the caller successfully opened.
        """

        principal = require_user(request)
        body = await _body(request)
        title = str(body.get("title", "")).strip()
        if not title:
            return _err("title is required")
        priority = str(body.get("priority", "normal"))
        priority_error = _validate_priority(priority)
        if priority_error:
            return _err(priority_error)
        category = body.get("category")
        if category is not None and not isinstance(category, str):
            return _err("category must be a string")
        _warn_if_unknown_category(category)
        if principal.at_least("operator"):
            requester = body.get("requester_user_id")
            try:
                requester_user_id = int(requester) if requester is not None else None
            except (ValueError, TypeError, OverflowError):
                return _err("requester_user_id must be an integer")
            # SQLite INTEGER is 64-bit signed; binding a larger id would raise
            # OverflowError instead of naming no account.
            if requester_user_id is not None and not -(2**63) <= requester_user_id < 2**63:
                return _err("requester_user_id must be an integer")
        else:
            # A scoped `user` may only ever open a ticket on their own behalf.
            requester_user_id = principal.user_id
        agent_id = body.get("agent_id")
        if agent_id is not None and not isinstance(agent_id, str):
            return _err("agent_id must be a string")
        if agent_id:
            # A ticket's `agent_id` is frozen at creation as the routing target
            # every later tool call is checked against (see `TicketService.create`),
            # so a scoped `user` naming a host outside their scope here would let
            # them aim work at a machine they cannot otherwise even see. Same
            # check `guard(..., host_param=...)` runs for a path parameter; here
            # the host is in the body, so it is checked by hand. A no-op for
            # operator+, which is never host-scoped.
            require_host(principal, str(agent_id))
        origin = str(body.get("origin", "dashboard"))
        ticket = await tickets.create(
            title=title,
            origin=origin,
            requester_user_id=requester_user_id,
            agent_id=agent_id,
            priority=priority,
            category=category,
            summary=str(body.get("summary", "")),
            actor=_actor(principal),
            reason=_CREATION_REASONS.get(origin, ""),
        )
        await _record_prior_checks(ticket, body.get("chat_session_id"), principal)
        started = False
        start_error: str | None = None
        if bool(body.get("start_immediately")):
            try:
                ticket = await tickets.transition(
                    ticket.id,
                    "in_progress",
                    actor=_actor(principal),
                    reason="started on creation",
                )
                started = True
            except TicketError as exc:
                start_error = str(exc)
                logger.info(
                    "ticket %s created but not started: %s", ticket.id, start_error
                )
        payload = _affordances(tickets, ticket, principal)
        payload["started"] = started
        payload["start_error"] = start_error
        return JSONResponse(payload, status_code=201)

    async def api_ticket_get(request: Request) -> JSONResponse:
        principal = require_user(request)
        ticket = await tickets.get(request.path_params["tid"])
        _owned_or_operator(principal, ticket)
        return JSONResponse(
            {
                **_affordances(tickets, ticket, principal),
                # The dashboard's composer keys off this: whether a chat turn
                # can be driven at all.
                "assistant_available": _assistant_on(assistant),
            }
        )

    async def api_ticket_patch(request: Request) -> JSONResponse:
        principal = require_user(request)
        ticket = await tickets.get(request.path_params["tid"])
        _owned_or_operator(principal, ticket)
        body = await _body(request)
        priority = body.get("priority")
        if priority is not None:
            priority_error = _validate_priority(str(priority))
            if priority_error:
                return _err(priority_error)
        for field in ("title", "summary", "resolution", "category"):
            if body.get(field) is not None and not isinstance(body[field], str):
                return _err(f"{field} must be a string")
        category = body.get("category")
        if category is not None:
            _warn_if_unknown_category(category)
        updated = await tickets.update(
            ticket.id,
            actor=_actor(principal),
            title=body.get("title"),
            summary=body.get("summary"),
            resolution=body.get("resolution"),
            priority=priority,
            category=category,
        )
        return JSONResponse(_affordances(tickets, updated, principal))

    async def api_ticket_events(request: Request) -> JSONResponse:
        principal = require_user(request)
        ticket = await tickets.get(request.path_params["tid"])
        _owned_or_operator(principal, ticket)
        q = request.query_params
        try:
            limit = int(q.get("limit", "500"))
        except ValueError:
            limit = 500
        events = await tickets.events(ticket.id, limit=limit)
        return JSONResponse({"events": [e.as_dict() for e in events]})

    async def api_ticket_timeline(request: Request) -> JSONResponse:
        """This ticket's presented timeline: findings, people, and what vesta did.

        The projection twin of ``/events``, which stays the raw trail: the
        detail view reads it when replies are hidden, and reads ``/events`` for
        the stored rows an entry opens onto and the full trail. Same authorization, because it
        is the same rows seen differently: the filtering here is presentation,
        never access control, and a caller who may not read the trail may not
        read this either.
        """

        principal = require_user(request)
        ticket = await tickets.get(request.path_params["tid"])
        _owned_or_operator(principal, ticket)
        q = request.query_params
        try:
            limit = int(q.get("limit", "500"))
        except ValueError:
            limit = 500
        events = await tickets.events(ticket.id, limit=limit)
        return JSONResponse({"entries": [e.as_dict() for e in project(events)]})

    async def api_ticket_conversation(request: Request) -> JSONResponse:
        """This ticket read as a conversation: the timeline plus vesta's replies.

        What the detail view's activity stream renders, and what a reload
        brings back of a chat held there — the live turn is a view, this is the
        durable conversation. Same rows and same authorization as ``/timeline``
        and ``/events``: a reading, never access control.
        """

        principal = require_user(request)
        ticket = await tickets.get(request.path_params["tid"])
        _owned_or_operator(principal, ticket)
        q = request.query_params
        try:
            limit = int(q.get("limit", "500"))
        except ValueError:
            limit = 500
        events = await tickets.events(ticket.id, limit=limit)
        return JSONResponse(
            {"entries": [e.as_dict() for e in project(events, replies=True)]}
        )

    async def api_ticket_alerts(request: Request) -> JSONResponse:
        """This ticket's alerts, and whether what they reported still holds.

        Same authorization as ``/events``: ``_owned_or_operator`` makes an
        alert-origin ticket operator-only, because it has no requester to own it.
        """

        principal = require_user(request)
        ticket = await tickets.get(request.path_params["tid"])
        _owned_or_operator(principal, ticket)
        if alert_reader is None:
            return _err("no telemetry surface is configured", 503)
        return JSONResponse(await alert_reader.for_ticket(ticket))

    async def api_ticket_note(request: Request) -> JSONResponse:
        principal = require_user(request)
        ticket = await tickets.get(request.path_params["tid"])
        # Redundant while the route floor is ``operator``, and deliberately so:
        # every other per-ticket handler carries this check, and the one that
        # does not is the one that breaks silently if the floor ever moves.
        _owned_or_operator(principal, ticket)
        body = await _body(request)
        await tickets.append_event(
            ticket.id,
            kind="note",
            actor=_actor(principal),
            summary=str(body.get("summary", "")),
        )
        return JSONResponse({"ok": True}, status_code=201)

    async def api_ticket_chat_stream(request: Request) -> Response:
        """Drive one turn of the ticket assistant, forwarding events as SSE.

        Mirrors ``webui/__init__.py``'s ``/api/chat/stream``: every check that
        can fail is done *before* the first byte, as a plain JSON error
        response, so the caller never has to distinguish a 4xx/5xx from a
        stream that merely emitted an in-band ``error`` event. Once streaming
        starts the status is fixed at 200 and ``run_turn`` itself is the only
        thing that can still fail, in-band.

        The event vocabulary is exactly ``toolloop.drive_events``'s:
        ``thinking_delta``, ``text_delta``, ``tool_result``, ``pending``,
        ``denied``, ``done``, ``error`` — the same one the copilot's transcript
        already renders, so the dashboard's ticket chat needs no client-side
        event handling of its own, only a new place to point ``streamSSE`` at.
        """

        principal = require_user(request)
        ticket = await tickets.get(request.path_params["tid"])
        _owned_or_operator(principal, ticket)
        body = await _body(request)
        message = str(body.get("message", "")).strip()
        if not message:
            return _err("message is required")

        if not _assistant_on(assistant):
            return _err("the AI assistant is not available on this server", 503)
        if ticket.agent_id is None:
            return _err("this ticket has no target machine", 400)
        if ticket.state in ("closed", "cancelled"):
            return _err("this ticket is closed", 409)
        # The partial unique index (``idx_ticket_approvals_open``) enforces
        # this too, but checking here turns "a gate is already open" into a
        # clean pre-stream 409 instead of a mid-turn failure the model has to
        # be told about — the same reasoning ``_handle_thread_message`` uses.
        if await store.get_open_approval(ticket.id) is not None:
            return _err(
                "a request is already waiting for a decision on this ticket", 409
            )
        session = await assistant.session_for(ticket, actor=principal)
        if session is None:
            # Shouldn't normally happen given the checks above (the caller is
            # already an authenticated, enabled account with a live ticket) —
            # handled anyway, since ``session_for``'s contract is to return
            # ``None`` on failure rather than raise.
            return _err("could not build a session for this ticket", 400)

        # actionable=True: ``_owned_or_operator`` above already admitted only
        # the ticket's own requester or an operator+, exactly who _SYSTEM_PROMPT
        # describes as actionable — the same reasoning the trail row below
        # has always used for this route.
        assistant.append_inbound(
            session,
            author_id=_actor(principal),
            kenny_user=principal.username,
            role=principal.role,
            actionable=True,
            content=message,
        )
        await assistant.append_message(
            ticket,
            actor=_actor(principal),
            text=message,
            actionable=True,
            surface="dashboard",
            verbatim=True,
        )

        async def gen() -> Any:
            try:
                async for event in assistant.run_turn(session, ticket):
                    yield _sse(event)
            except Exception as exc:  # noqa: BLE001 - surface to the UI in-band
                logger.exception("ticket %s: chat stream failed", ticket.id)
                yield _sse({"type": "error", "error": str(exc)})

        return StreamingResponse(
            gen(), media_type="text/event-stream", headers=_STREAM_HEADERS
        )

    async def api_ticket_close(request: Request) -> JSONResponse:
        principal = require_user(request)
        body = await _body(request)
        updated = await tickets.transition(
            request.path_params["tid"],
            "closed",
            actor=_actor(principal),
            reason=str(body.get("reason", "")),
        )
        return JSONResponse(_affordances(tickets, updated, principal))

    async def api_ticket_transition(request: Request) -> JSONResponse:
        """Lifecycle moves: start work, resolve, reopen, cancel.

        One generic route rather than one per verb: ``transition()`` already
        enforces legality (``_check_transition``) and actor authority, so this
        covers every edge without duplicating that logic per action.
        ``and_close`` (only meaningful when ``to == "resolved"``) chains straight
        into ``closed`` in the same call — without removing the
        separate, later "Close ticket" action, since the ``resolved`` dwell
        window (and the sweeper's auto-close) is the intended undo window.

        Floor is ``user``, not ``operator``: a requester's own right to cancel
        their ticket (``_ACTORS`` in ``tickets.py``) needs an HTTP route, and
        ``transition()``'s own actor/ownership checks are the real gate — this
        handler only adds the ownership check every other per-ticket handler
        already carries (``_owned_or_operator``), so a `user` cannot even name
        someone else's ticket id.
        """

        principal = require_user(request)
        ticket = await tickets.get(request.path_params["tid"])
        _owned_or_operator(principal, ticket)
        body = await _body(request)
        to_state = str(body.get("to") or "").strip()
        if not to_state:
            return _err("to is required")
        reason = str(body.get("reason", ""))
        updated = await tickets.transition(
            ticket.id, to_state, actor=_actor(principal), reason=reason
        )
        if to_state == "resolved" and body.get("and_close"):
            updated = await tickets.transition(
                ticket.id,
                "closed",
                actor=_actor(principal),
                reason=reason or "resolved and closed together",
            )
        return JSONResponse(_affordances(tickets, updated, principal))

    async def api_ticket_block(request: Request) -> JSONResponse:
        """Operator-driven: mark a ticket blocked on a reason (see ``BLOCKED_REASONS``).

        No ``requester`` role ever appears in ``_BLOCK_SETTERS`` (see
        ``tickets.py``) — a scoped `user` can never legally set a block, so this
        route's floor is ``operator`` rather than repeating an ownership check
        that would never let a `user` through anyway.
        """

        principal = require_user(request)
        body = await _body(request)
        blocked_on = str(body.get("blocked_on") or "").strip()
        if not blocked_on:
            return _err("blocked_on is required")
        updated = await tickets.block(
            request.path_params["tid"],
            blocked_on,
            actor=_actor(principal),
            reason=str(body.get("reason", "")),
        )
        return JSONResponse(_affordances(tickets, updated, principal))

    async def api_ticket_unblock(request: Request) -> JSONResponse:
        """Clear whatever a ticket is blocked on.

        Floor is ``user``: a requester may clear their own ticket's ``user``
        block (answering vesta's question) — ``unblock()``'s own ``_check_unblock`` still refuses an
        ``approval``/``operator`` block to anyone but an operator.
        """

        principal = require_user(request)
        ticket = await tickets.get(request.path_params["tid"])
        _owned_or_operator(principal, ticket)
        body = await _body(request)
        updated = await tickets.unblock(
            ticket.id, actor=_actor(principal), reason=str(body.get("reason", ""))
        )
        return JSONResponse(_affordances(tickets, updated, principal))

    # -- approvals -------------------------------------------------------------

    async def _check_may_decide(
        principal: Principal, approval_id: str, *, ticket_id: str | None = None
    ) -> TicketApproval | None:
        """Refuse a decision this principal may not make, before anything is written.

        ``TicketService.decide_approval`` enforces who may *approve* a gate
        (only an operator for ``operator_approval``, only the ticket's own
        requester for ``user_consent``), but it explicitly leaves *denial* open
        to any actor ("Denying stays open to every actor" — the sweeper's expiry
        and a requester's own withdrawal both rely on that). Left alone, that
        would let a scoped `user` deny anyone's pending gate over these routes,
        not just their own — a real widening, not the neutral floor-lower it
        looks like. So this pre-check runs first: a `user` may reach only a ``user_consent``
        gate on a ticket they themselves requested; everything else (another
        user's consent gate, any ``operator_approval``) is refused here, before
        either ``approve=True`` or ``approve=False`` gets near the service.

        ``ticket_id`` is passed by the route that is addressed *through* a
        ticket, and it is not a formality: that route authorizes the caller
        against the ticket in its own path, so a gate belonging to some other
        ticket must not be reachable through it whatever the caller's role.

        Returns the approval when it could be read, ``None`` when there is
        nothing to pre-check — ``decide_approval`` itself raises
        ``ApprovalNotFoundError`` for a gate that does not exist, which the
        routes already translate to a 404.
        """

        approval = await store.get_approval(approval_id)
        if approval is None:
            return None
        if ticket_id is not None and approval.ticket_id != ticket_id:
            raise ApprovalNotFoundError(approval_id)
        if not principal.at_least("operator"):
            if approval.kind != "user_consent":
                raise Forbidden(403, "only an operator can decide this step")
            _owned_or_operator(principal, await tickets.get(approval.ticket_id))
        return approval

    async def api_approvals_list(request: Request) -> JSONResponse:
        """Pending approval gates.

        Operator+ sees every open gate, unmodified. A scoped ``user`` sees only
        the gates on tickets *they themselves* opened: ``decide_approval``
        already lets a requester decide a ``user_consent`` gate on their own
        ticket ("Approving is enforced here", ``tickets.py``), but until now
        this listing floored at ``operator`` so that requester had no way to
        even find the gate they are the only person allowed to act on. See
        ``api_approval_decide`` for the matching (and separately gated) widening
        of who may *decide* one.
        """

        principal = require_user(request)
        ticket_id = request.query_params.get("ticket_id")
        if ticket_id is not None and not principal.at_least("operator"):
            _owned_or_operator(principal, await tickets.get(ticket_id))
        approvals = await store.list_open_approvals(ticket_id=ticket_id)
        if not principal.at_least("operator"):
            owned: list[TicketApproval] = []
            for approval in approvals:
                ticket = await tickets.get(approval.ticket_id)
                if ticket.requester_user_id == principal.user_id:
                    owned.append(approval)
            approvals = owned
        return JSONResponse({"approvals": [a.as_dict() for a in approvals]})

    async def api_approval_decide(request: Request) -> JSONResponse:
        """Decide a held call and then let the ticket act on the decision.

        Deciding is only half of it: the frozen call runs when the ticket is
        *resumed*, so a dashboard decision that stopped at the row would leave
        an operator reading "approved" while the ticket sat blocked on
        ``approval`` and nothing ever executed. The resume goes through
:meth:`TicketAssistant.resume` directly.

        The decision is durable before the resume starts, so a resume failure is
        logged and reported (``resumed``/``resume_status`` — the latter is
        :data:`~vesta_server.ticket_assistant.ResumeStatus`'s real value, not a
        hardcoded success), never raised: failing the request would tell the
        caller their decision did not happen when it did.
        """

        principal = require_user(request)
        body = await _body(request)
        approve = body.get("approve")
        if not isinstance(approve, bool):
            return _err("approve must be a boolean")
        await _check_may_decide(principal, request.path_params["aid"])
        decided = await tickets.decide_approval(
            request.path_params["aid"],
            approve=approve,
            decided_by=principal.user_id,
            decided_via="dashboard",
            actor=_actor(principal),
        )
        # Not a ``ResumeStatus`` member — the assistant is a deployment-time
        # optional, distinct from every reason ``resume()`` itself can give up.
        resume_status = "not_configured"
        if assistant is not None:
            try:
                resume_status = await assistant.resume(
                    decided.ticket_id,
                    approval=decided,
                    decided_by=principal,
                )
            except Exception:  # noqa: BLE001 - the decision already happened
                logger.exception(
                    "ticket %s: resuming after a dashboard decision on %s failed",
                    decided.ticket_id,
                    decided.id,
                )
        return JSONResponse(
            {
                **decided.as_dict(),
                "resumed": resume_status == "resumed",
                "resume_status": resume_status,
            }
        )

    async def api_ticket_approval_decide_stream(request: Request) -> Response:
        """Decide this ticket's held call and stream the turn the decision releases.

        The same decision as ``POST /api/approvals/{aid}``, answered where it
        was asked. A gate is durable and may be decided minutes later, by
        somebody else, on another surface — that has not changed — but when it
        *is* decided from the conversation it interrupted, the operator who
        clicked should watch the work continue instead of reloading a page to
        find out what happened (the reason the ticket has a
        chat at all).

        Addressed through the ticket, and authorized through it: the caller must
        pass ``_owned_or_operator`` for *this* ticket, and ``_check_may_decide``
        refuses an approval id belonging to any other one. Every check that can
        fail runs before the first byte, as a plain JSON error, so the caller
        never has to tell a 4xx from a stream that merely said ``error`` — the
        same contract ``api_ticket_chat_stream`` states above.

        The decision is durable before the stream opens. A client that hangs up
        mid-stream therefore loses the *view* of the turn, never the decision,
        and never the run: the loop is driven by this handler, not by the
        browser's attention span.
        """

        principal = require_user(request)
        ticket = await tickets.get(request.path_params["tid"])
        _owned_or_operator(principal, ticket)
        body = await _body(request)
        approve = body.get("approve")
        if not isinstance(approve, bool):
            return _err("approve must be a boolean")
        if not _assistant_on(assistant):
            return _err("the AI assistant is not available on this server", 503)
        await _check_may_decide(principal, request.path_params["aid"], ticket_id=ticket.id)

        decided = await tickets.decide_approval(
            request.path_params["aid"],
            approve=approve,
            decided_by=principal.user_id,
            decided_via="dashboard",
            actor=_actor(principal),
        )

        async def gen() -> Any:
            try:
                async for event in assistant.resume_events(
                    decided.ticket_id,
                    approval=decided,
                    decided_by=principal,
                ):
                    yield _sse(event)
            except Exception as exc:  # noqa: BLE001 - the decision already happened
                logger.exception(
                    "ticket %s: resuming after a dashboard decision on %s failed",
                    decided.ticket_id,
                    decided.id,
                )
                yield _sse({"type": "error", "error": str(exc)})

        return StreamingResponse(
            gen(), media_type="text/event-stream", headers=_STREAM_HEADERS
        )

    # -- capability profiles ----------------------------------------------------

    async def api_tool_classes(_request: Request) -> JSONResponse:
        return JSONResponse(
            {
                "profiles": {
                    name: sorted(tools) for name, tools in tool_classes.PROFILES.items()
                },
                "classes": dict(tool_classes.TOOL_CLASSES),
            }
        )

    async def api_user_profile_put(request: Request) -> JSONResponse:
        if user_store is None:
            return _err("user store is not configured", 503)
        uid = _path_int(request, "uid")
        if uid is None or await user_store.get_user(uid) is None:
            return _err("user not found", 404)
        body = await _body(request)
        profile = body.get("capability_profile")
        if profile is not None and not isinstance(profile, str):
            return _err("capability_profile must be a string or null")
        try:
            await user_store.set_capability_profile(uid, profile)
        except ValueError as exc:
            return _err(str(exc))
        return JSONResponse(
            {"id": uid, "capability_profile": await user_store.get_capability_profile(uid)}
        )

    # -- auto-ticket rules (ticket_rules.py) -------------------------------------
    #
    # Which alerts open a ticket is operator policy, decided by AlertEngine
    # through ``ticket_rules.decide`` -- this is the CRUD skin over the same
    # mirror the engine consults. Operator+ only, on every route including the
    # read: an alert-origin ticket is itself operator-only by
    # ``_owned_or_operator`` above, so a scoped `user` has no legitimate use for
    # the rules that decide when one gets minted, and showing them would leak
    # fleet host names for no benefit.

    async def api_ticket_rules_vocabulary(_request: Request) -> JSONResponse:
        """The vocabulary the add form / API validation actually accepts.

        Derived from ``ticket_rules.py``'s live registries so the dashboard
        never hardcodes a second copy that can drift from what the engine
        emits or the store validates.
        """

        return JSONResponse(
            {
                "event_types": list(EVENT_TYPES),
                "decisions": list(DECISIONS),
                "sections": {k: sorted(v) for k, v in KNOWN_SECTIONS.items()},
            }
        )

    async def api_ticket_rules_list(_request: Request) -> JSONResponse:
        if ticket_rules is None:
            return _err("ticket rules are not configured", 503)
        return JSONResponse({"rules": ticket_rules.rules()})

    async def api_ticket_rules_add(request: Request) -> JSONResponse:
        if ticket_rules is None:
            return _err("ticket rules are not configured", 503)
        principal = require_user(request, "operator")
        body = await _body(request)
        try:
            rules, warnings = await ticket_rules.add(
                event_type=str(body.get("event_type") or ""),
                decision=str(body.get("decision") or ""),
                section=str(body.get("section") or ""),
                agent_id=str(body.get("agent_id") or ""),
                note=str(body.get("note") or ""),
                created_by=getattr(principal, "username", "") or "",
            )
        except ValueError as exc:
            return _err(str(exc))
        return JSONResponse({"rules": rules, "warnings": warnings}, status_code=201)

    async def api_ticket_rules_remove(request: Request) -> JSONResponse:
        if ticket_rules is None:
            return _err("ticket rules are not configured", 503)
        removed, rules = await ticket_rules.remove(request.path_params["rule_id"])
        return JSONResponse({"ok": True, "removed": removed, "rules": rules})

    g = lambda handler, **kw: guard(_catches_ticket_errors(handler), **kw)  # noqa: E731

    return [
        Route("/api/tickets/vocabulary", g(api_tickets_vocabulary, min_role="user")),
        Route("/api/tickets/summary", g(api_tickets_summary, min_role="user")),
        Route("/api/tickets", g(api_tickets_list, min_role="user")),
        Route("/api/tickets", g(api_tickets_create, min_role="user"), methods=["POST"]),
        Route("/api/tickets/{tid}", g(api_ticket_get, min_role="user")),
        Route(
            "/api/tickets/{tid}", g(api_ticket_patch, min_role="user"), methods=["PATCH"]
        ),
        Route("/api/tickets/{tid}/events", g(api_ticket_events, min_role="user")),
        Route("/api/tickets/{tid}/timeline", g(api_ticket_timeline, min_role="user")),
        Route(
            "/api/tickets/{tid}/conversation",
            g(api_ticket_conversation, min_role="user"),
        ),
        Route("/api/tickets/{tid}/alerts", g(api_ticket_alerts, min_role="user")),
        Route(
            "/api/tickets/{tid}/note",
            g(api_ticket_note, min_role="operator"),
            methods=["POST"],
        ),
        Route(
            "/api/tickets/{tid}/chat/stream",
            g(api_ticket_chat_stream, min_role="user"),
            methods=["POST"],
        ),
        Route(
            "/api/tickets/{tid}/close",
            g(api_ticket_close, min_role="user"),
            methods=["POST"],
        ),
        Route(
            "/api/tickets/{tid}/transition",
            g(api_ticket_transition, min_role="user"),
            methods=["POST"],
        ),
        Route(
            "/api/tickets/{tid}/block",
            g(api_ticket_block, min_role="operator"),
            methods=["POST"],
        ),
        Route(
            "/api/tickets/{tid}/unblock",
            g(api_ticket_unblock, min_role="user"),
            methods=["POST"],
        ),
        Route(
            "/api/tickets/{tid}/approvals/{aid}/decide/stream",
            g(api_ticket_approval_decide_stream, min_role="user"),
            methods=["POST"],
        ),
        Route("/api/approvals", g(api_approvals_list, min_role="user")),
        Route(
            "/api/approvals/{aid}",
            g(api_approval_decide, min_role="user"),
            methods=["POST"],
        ),
        Route(
            "/api/users/{uid}/profile",
            g(api_user_profile_put, min_role="superuser"),
            methods=["PUT"],
        ),
        Route("/api/tool-classes", g(api_tool_classes, min_role="operator")),
        Route(
            "/api/ticket-rules/vocabulary",
            g(api_ticket_rules_vocabulary, min_role="operator"),
        ),
        Route("/api/ticket-rules", g(api_ticket_rules_list, min_role="operator")),
        Route(
            "/api/ticket-rules", g(api_ticket_rules_add, min_role="operator"), methods=["POST"]
        ),
        Route(
            "/api/ticket-rules/{rule_id}",
            g(api_ticket_rules_remove, min_role="operator"),
            methods=["DELETE"],
        ),
    ]


__all__ = ["build_ticket_routes"]
