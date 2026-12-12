"""A ticket-assistant bench over one SQLite file, with a scripted model.

Everything runs against real protocol boundaries: a scripted fake Anthropic
client for the model, a stubbed ``AgentTunnel.send_request`` for the wire, and a
recording :class:`~vesta_server.ticket_assistant.TicketSurface` for what leaves
the server. An assertion is therefore about what the assistant *did*, never
about which private function it called. Nothing here touches the network.

A turn is driven the way the dashboard's ticket chat route drives one
(``webui/tickets.py``: ``session_for`` → ``append_inbound`` → ``append_message``
→ ``run_turn``), and a gate is decided the way the approval routes decide one
(``TicketService.decide_approval`` → ``TicketAssistant.resume``).
"""

from __future__ import annotations

import json
import re
import sqlite3
from typing import Any

from vesta_server.auth import Principal
from vesta_server.registry import AgentRegistry
from vesta_server.store import EventStore, TelemetryStore
from vesta_server.ticket_assistant import TicketAssistant, TicketSession, _principal_from_row
from vesta_server.ticketstore import Ticket, TicketStore
from vesta_server.tickets import TicketService
from vesta_server.toolloop import ToolExecutor
from vesta_server.tools import CallLog, ScreenshotStore
from vesta_server.tunnel import AgentTunnel
from vesta_server.userstore import UserStore

MIA_PC = "mia-pc"
NOAH_PC = "noah-pc"


# -- scripted model ----------------------------------------------------------


class _Block:
    def __init__(self, **kw: Any) -> None:
        self.__dict__.update(kw)


class _Response:
    def __init__(self, content: list[_Block], stop_reason: str) -> None:
        self.content = content
        self.stop_reason = stop_reason


class _Stream:
    def __init__(self, response: _Response) -> None:
        self._response = response

    def __iter__(self) -> Any:
        # The ``content_block_delta`` shape the loop reads: a text block streams
        # as several ``text_delta``s, a thinking block as a ``thinking_delta``.
        for block in self._response.content:
            kind = getattr(block, "type", None)
            if kind == "text":
                for chunk in re.findall(r"\S+\s*", block.text) or [block.text]:
                    yield _Block(
                        type="content_block_delta",
                        delta=_Block(type="text_delta", text=chunk),
                    )
            elif kind == "thinking":
                yield _Block(
                    type="content_block_delta",
                    delta=_Block(type="thinking_delta", thinking=getattr(block, "thinking", "")),
                )

    def __enter__(self) -> _Stream:
        return self

    def __exit__(self, *_exc: Any) -> bool:
        return False

    def get_final_message(self) -> _Response:
        return self._response


class _Messages:
    def __init__(self, scripted: list[_Response]) -> None:
        self._scripted = scripted
        self.calls: list[dict[str, Any]] = []

    def stream(self, **kwargs: Any) -> _Stream:
        self.calls.append(kwargs)
        if not self._scripted:
            raise AssertionError("the model was called more times than the test scripted")
        return _Stream(self._scripted.pop(0))


class FakeAnthropic:
    def __init__(self, scripted: list[_Response]) -> None:
        self.messages = _Messages(scripted)


def says(text: str) -> _Response:
    return _Response([_Block(type="text", text=text)], "end_turn")


def calls(*blocks: _Block) -> _Response:
    return _Response(list(blocks), "tool_use")


def use(block_id: str, name: str, args: dict[str, Any] | None = None) -> _Block:
    return _Block(type="tool_use", id=block_id, name=name, input=dict(args or {}))


# -- a surface that records what leaves the server ----------------------------


class RecordingSurface:
    """A :class:`TicketSurface` that keeps everything it was handed."""

    name = "recorder"

    def __init__(self) -> None:
        self.replies: list[str] = []
        self.gates: list[str] = []
        self.transitions: list[tuple[str, str]] = []
        self.stalls: list[tuple[str, str]] = []

    async def deliver_reply(self, ticket: Ticket, session: TicketSession, text: str) -> None:
        self.replies.append(text)

    async def announce_gate(self, ticket: Ticket, session: TicketSession) -> None:
        self.gates.append(ticket.id)

    async def on_transition(self, ticket: Ticket, to_state: str) -> None:
        self.transitions.append((ticket.id, to_state))

    async def notify_stalled(self, ticket: Ticket, blocked_on: str) -> None:
        self.stalls.append((ticket.id, blocked_on))

    @property
    def posted(self) -> str:
        return "\n".join(self.replies)


# -- the bench ---------------------------------------------------------------


class Bench:
    """One boot of the ticket assistant over a single SQLite file.

    Seeds three accounts: ``mia`` (user, scoped to ``mia-pc``), ``noah`` (user,
    scoped to ``noah-pc``) and ``root`` (operator).
    """

    def __init__(self, db_path: str) -> None:
        self.db_path = db_path
        #: Every capability call that reached the tunnel: the ground truth for
        #: "which machine did vesta actually touch?".
        self.forwarded: list[dict[str, Any]] = []
        self.tool_results: dict[str, Any] = {}
        self.client: FakeAnthropic | None = None
        self.surface = RecordingSurface()

    async def open(self, *, seed: bool = True) -> None:
        self.telemetry = TelemetryStore(db_path=self.db_path)
        await self.telemetry.connect()
        self.events = EventStore(db_path=self.db_path)
        self.ticket_store = TicketStore(self.db_path)
        await self.ticket_store.connect()
        self.users = UserStore(self.db_path)
        await self.users.connect()
        self.tickets = TicketService(self.ticket_store)

        self.registry = AgentRegistry(tokens={MIA_PC: "t", NOAH_PC: "t"})
        self.tunnel = AgentTunnel(self.registry, self.telemetry, self.events)

        async def forward(agent_id, tool, args, timeout_s):  # type: ignore[no-untyped-def]
            self.forwarded.append({"agent_id": agent_id, "tool": tool, "args": dict(args)})
            return self.tool_results.get(tool, {"ok": True, "tool": tool})

        self.tunnel.send_request = forward  # type: ignore[assignment]
        self.executor = ToolExecutor(
            registry=self.registry,
            store=self.telemetry,
            tunnel=self.tunnel,
            call_log=CallLog(),
            screenshots=ScreenshotStore(),
        )

        if not seed:
            for attr in ("mia", "noah", "root"):
                setattr(self, attr, dict(await self.users.get_by_username(attr)))
            return

        self.mia = await self.users.create_user("mia", "pw-123456", "user")
        self.noah = await self.users.create_user("noah", "pw-123456", "user")
        self.root = await self.users.create_user("root", "pw-123456", "operator")
        await self.users.set_user_hosts(self.mia["id"], [MIA_PC])
        await self.users.set_user_hosts(self.noah["id"], [NOAH_PC])
        await self.users.set_capability_profile(self.mia["id"], "self-service-basic")
        await self.users.set_capability_profile(self.noah["id"], "self-service-basic")

    async def close(self) -> None:
        for store in (self.telemetry, self.ticket_store, self.users):
            await store.close()

    def model(self, *scripted: _Response, **kw: Any) -> TicketAssistant:
        """A fresh assistant whose model answers with ``scripted``, in order."""

        self.client = FakeAnthropic(list(scripted))
        self.assistant = TicketAssistant(
            tickets=self.tickets,
            users=self.users,
            executor=self.executor,
            client=self.client,
            model="scripted",
            **kw,
        )
        return self.assistant

    # -- acting --------------------------------------------------------------

    async def principal(self, row: dict[str, Any]) -> Principal:
        return await _principal_from_row(self.users, row)

    @staticmethod
    def actor(principal: Principal) -> str:
        return f"{'operator' if principal.at_least('operator') else 'user'}:{principal.user_id}"

    async def open_ticket(
        self, text: str, *, by: dict[str, Any] | None = None, agent_id: str = MIA_PC
    ) -> Ticket:
        """Open a ticket for ``by`` (default mia) on ``agent_id`` and take its first turn."""

        row = by or self.mia
        principal = await self.principal(row)
        ticket = await self.tickets.create(
            title=text[:80],
            origin="dashboard",
            requester_user_id=principal.user_id,
            agent_id=agent_id,
            role_snapshot=principal.role,
            profile_snapshot=await self.users.get_capability_profile(principal.user_id),
            actor=self.actor(principal),
        )
        await self.say(ticket, text, by=row)
        return await self.tickets.get(ticket.id)

    async def say(self, ticket: Ticket, text: str, *, by: dict[str, Any] | None = None) -> None:
        """One chat message on ``ticket`` and the turn it drives, as the dashboard route does."""

        principal = await self.principal(by or self.mia)
        ticket = await self.tickets.get(ticket.id)
        session = await self.assistant.session_for(ticket, actor=principal)
        assert session is not None, "no session for this actor"
        self.assistant.append_inbound(
            session,
            author_id=self.actor(principal),
            kenny_user=principal.username,
            role=principal.role,
            actionable=True,
            content=text,
        )
        await self.assistant.append_message(
            ticket,
            actor=self.actor(principal),
            text=text,
            actionable=True,
            surface="dashboard",
            verbatim=True,
        )
        async for _event in self.assistant.run_turn(session, ticket, surfaces=(self.surface,)):
            pass

    async def decide(self, approval_id: str, *, by: dict[str, Any], approve: bool) -> str:
        """Decide a gate the way the approval route does, then resume the ticket."""

        principal = await self.principal(by)
        decided = await self.tickets.decide_approval(
            approval_id,
            approve=approve,
            decided_by=principal.user_id,
            decided_via="dashboard",
            actor=self.actor(principal),
        )
        return await self.assistant.resume(
            decided.ticket_id, approval=decided, decided_by=principal, surfaces=(self.surface,)
        )

    # -- observations -------------------------------------------------------

    @property
    def model_calls(self) -> int:
        return len(self.client.messages.calls) if self.client else 0

    @property
    def offered_tools(self) -> set[str]:
        assert self.client is not None, "no model call was made"
        return {t["name"] for t in self.client.messages.calls[-1]["tools"]}

    @property
    def posted(self) -> str:
        return self.surface.posted

    def fed_back(self) -> list[dict[str, Any]]:
        """Every ``tool_result`` block the loop handed back to the model."""

        assert self.client is not None
        blocks: list[dict[str, Any]] = []
        for message in self.client.messages.calls[-1]["messages"]:
            if message["role"] == "user" and isinstance(message["content"], list):
                blocks += [b for b in message["content"] if b.get("type") == "tool_result"]
        return blocks

    async def the_ticket(self) -> Ticket:
        rows = await self.ticket_store.list()
        assert len(rows) == 1, f"expected exactly one ticket, got {len(rows)}"
        return rows[0]

    async def trail(self, ticket_id: str, kind: str | None = None):  # type: ignore[no-untyped-def]
        rows = await self.tickets.events(ticket_id)
        return [e for e in rows if kind is None or e.kind == kind]

    def raw_ticket_events(self) -> str:
        """Every ``ticket_events`` row, as one blob, read straight from SQLite."""

        conn = sqlite3.connect(self.db_path)
        try:
            rows = conn.execute(
                "SELECT ticket_id, kind, actor, tool, summary, IFNULL(fields, '') "
                "FROM ticket_events"
            ).fetchall()
        finally:
            conn.close()
        return json.dumps(rows)
