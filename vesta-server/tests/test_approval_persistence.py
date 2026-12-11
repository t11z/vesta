"""Do held calls really survive a restart, and does deciding them execute?

The claim under test: approvals are *persistent and asynchronous* — they reach
the operator in the dashboard, they survive a
server restart, and expiry counts as a denial. That is what makes it acceptable
for a `user` role to queue a `normal_change` at all: the call is frozen, it is
decided later by someone else, and the exact frozen call is what runs.

A "restart" here is literal: every store is closed and a fresh set is opened over
the same SQLite file, so nothing can be smuggled across in memory. The dashboard
side is exercised through the real HTTP routes behind the real
``OperatorAuthMiddleware`` with a real PAT — approving is an authorization
decision, and a test that bypassed the route would not be testing it.

The bench and the scripted model come from ``tests/support/ticket_bench.py``,
shared with ``tests/test_ticket_security.py`` so both files describe the same
world. A gate is decided either over the real HTTP route or through
``Bench.decide``, which does what that route does.
"""

from __future__ import annotations

import json
from datetime import timedelta
from typing import Any

import httpx
import pytest
from starlette.applications import Starlette
from starlette.middleware import Middleware

from vesta_server.auth import OperatorAuthMiddleware
from vesta_server.webui.tickets import build_ticket_routes

from support.ticket_bench import MIA_PC, Bench, calls, says, use


@pytest.fixture
async def benches(tmp_path):
    """Factory for benches over distinct DB files, all closed at teardown.

    A "restart" opens a *second* ``Bench`` on an already-used path by hand (see
    the tests), so this only owns the ones it made.
    """

    made: list[Bench] = []

    async def make(name: str = "vesta", **kw: Any) -> Bench:
        bench = Bench(str(tmp_path / f"{name}.sqlite"))
        await bench.open(**kw)
        made.append(bench)
        return bench

    yield make
    for bench in reversed(made):
        await bench.close()


# -- the dashboard, over the real routes and the real auth middleware ---------


class Dashboard:
    """An HTTP client for one boot's ticket/approval API."""

    def __init__(self, bench: Bench, assistant: Any) -> None:
        routes = build_ticket_routes(
            tickets=bench.tickets,
            store=bench.ticket_store,
            user_store=bench.users,
            assistant=assistant,
        )
        self.app = Starlette(
            routes=routes,
            middleware=[
                Middleware(
                    OperatorAuthMiddleware,
                    token="unused-shared-token",
                    user_store=bench.users,
                )
            ],
        )
        self.client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=self.app), base_url="http://dash"
        )

    async def get(self, path: str, token: str) -> httpx.Response:
        return await self.client.get(path, headers={"Authorization": f"Bearer {token}"})

    async def post(self, path: str, token: str, body: dict) -> httpx.Response:
        return await self.client.post(
            path, json=body, headers={"Authorization": f"Bearer {token}"}
        )

    async def aclose(self) -> None:
        await self.client.aclose()


def transcript_pairs(messages: list[dict[str, Any]]) -> tuple[set[str], set[str]]:
    """``(tool_use ids, answered tool_use ids)`` in a stored transcript.

    An unanswered ``tool_use`` is the failure mode a dropped queue entry leaves
    behind: the next turn would send the Messages API a transcript it rejects.
    """

    issued: set[str] = set()
    answered: set[str] = set()
    for message in messages:
        content = message.get("content")
        if not isinstance(content, list):
            continue
        for block in content:
            if block.get("type") == "tool_use":
                issued.add(block["id"])
            elif block.get("type") == "tool_result":
                answered.add(block["tool_use_id"])
    return issued, answered


def said(run: Any) -> str:
    """Every assistant text block in a stored transcript, joined."""

    texts: list[str] = []
    for message in run.messages:
        if message.get("role") != "assistant":
            continue
        content = message.get("content")
        if isinstance(content, str):
            texts.append(content)
        elif isinstance(content, list):
            texts += [b.get("text", "") for b in content if b.get("type") == "text"]
    return "\n".join(texts)


def run_pairs(run: Any) -> tuple[set[str], set[str]]:
    """:func:`transcript_pairs` plus ``run.staged_results`` on the answered side.

    §7's degraded resume (:meth:`TicketAssistant._resume_degraded`) stages the
    held call's answer directly into ``ticket_runs.staged_results`` without
    driving a turn, so it is not yet folded into ``messages`` — the fold is
    ``drive_events``' job, on the ticket's *next* turn. An id answered there is
    just as un-orphaned as one already folded: the next Messages API call is
    still valid either way, since ``drive_events`` folds staged results before
    ever calling the model again.
    """

    issued, answered = transcript_pairs(run.messages)
    for block in run.staged_results:
        if isinstance(block, dict) and block.get("type") == "tool_result":
            tool_use_id = block.get("tool_use_id")
            if tool_use_id:
                answered.add(tool_use_id)
    return issued, answered


async def drive_to_an_open_approval(bench: Bench, *blocks) -> str:
    """Open a ticket whose turn ends in a held ``normal_change``; return its id.

    Uses no capability profile so the role alone decides — the point of these
    tests is the gate, not the profile.
    """

    await bench.users.set_capability_profile(bench.mia["id"], None)
    bench.model(calls(*blocks))
    ticket = await bench.open_ticket("please install the things")
    assert ticket.state == "in_progress"
    assert ticket.blocked_on == "approval"
    return ticket.id


async def drive_alert_origin_ticket_to_an_open_approval(bench: Bench, *blocks) -> str:
    """Same shape as :func:`drive_to_an_open_approval`, for a ticket with no
    requester at all (``requester_user_id IS NULL``) — the alert-origin case
    §7 of the plan is about. An alert has no author; an operator drives the
    one turn that gates it,
    the same way the dashboard would for a ticket nobody "owns".
    """

    ticket = await bench.tickets.create(
        title="disk usage critical", origin="alert", agent_id=MIA_PC,
        actor="system", reason="opened from an alert",
    )
    assert ticket.requester_user_id is None
    bench.model(calls(*blocks))
    operator = await bench.principal(bench.root)
    session = await bench.assistant.session_for(ticket, actor=operator)
    assert session is not None
    session.messages.append({"role": "user", "content": "please fix the disk"})
    async for _event in bench.assistant.run_turn(session, ticket):
        pass
    refreshed = await bench.ticket_store.get(ticket.id)
    assert refreshed is not None
    assert refreshed.state == "in_progress"
    assert refreshed.blocked_on == "approval"
    return ticket.id


# =============================================================================
# The frozen call across a restart
# =============================================================================


async def test_an_open_approval_survives_a_restart_with_its_frozen_call(
    benches,
) -> None:
    boot1 = await benches("fleet")
    ticket_id = await drive_to_an_open_approval(
        boot1, use("t1", "winget_install", {"id": "Git.Git"})
    )
    approval = await boot1.ticket_store.get_open_approval(ticket_id)
    assert approval is not None
    approval_id = approval.id
    operator_pat = await boot1.users.create_pat(boot1.root["id"], "dash")
    await boot1.close()

    # -- restart: a brand-new process over the same file ------------------
    boot2 = Bench(boot1.db_path)
    await boot2.open(seed=False)
    try:
        dash = Dashboard(boot2, boot2.model())
        listing = await dash.get("/api/approvals", operator_pat)
        assert listing.status_code == 200
        rows = listing.json()["approvals"]
        assert len(rows) == 1
        row = rows[0]
        assert row["id"] == approval_id
        assert row["ticket_id"] == ticket_id
        assert row["tool"] == "winget_install"
        assert row["tool_class"] == "normal_change"
        assert row["kind"] == "operator_approval"
        assert row["args"] == {"id": "Git.Git"}
        assert row["agent_id"] == MIA_PC
        assert row["status"] == "pending"
        await dash.aclose()
    finally:
        await boot2.close()


async def test_a_user_cannot_decide_an_operator_approval_but_sees_it_on_their_own_ticket(
    benches,
) -> None:
    """A requester may always *see* the gate on their own ticket (whatever its
    ``kind``) but may only ever *decide* the ``user_consent`` half of it --
    this one is ``operator_approval`` (a ``normal_change`` tool with no
    consent involved), so deciding stays refused even though listing now
    succeeds.
    """

    bench = await benches("rbac")
    ticket_id = await drive_to_an_open_approval(
        bench, use("t1", "winget_install", {"id": "Git.Git"})
    )
    approval = await bench.ticket_store.get_open_approval(ticket_id)
    assert approval is not None
    assert approval.kind == "operator_approval"
    requester_pat = await bench.users.create_pat(bench.mia["id"], "own")

    dash = Dashboard(bench, bench.model())
    try:
        listed = await dash.get("/api/approvals", requester_pat)
        assert listed.status_code == 200
        assert [r["id"] for r in listed.json()["approvals"]] == [approval.id]

        decided = await dash.post(
            f"/api/approvals/{approval.id}", requester_pat, {"approve": True}
        )
        assert decided.status_code == 403
        still = await bench.ticket_store.get_open_approval(ticket_id)
        assert still is not None and still.status == "pending"
        assert bench.forwarded == []
    finally:
        await dash.aclose()


async def test_a_sibling_cannot_see_or_decide_anothers_approval_but_operator_sees_both(
    benches,
) -> None:
    """The listing-scope half of the fix, proven with two real requesters and
    two real hosts so the negative case (noah seeing nothing of mia's) is not
    just an empty fixture: mia's gate is visible only to mia and to an
    operator; noah -- scoped to a different host, with no ticket of his own
    here -- sees none of it.
    """

    bench = await benches("rbac-siblings")
    ticket_id = await drive_to_an_open_approval(
        bench, use("t1", "winget_install", {"id": "Git.Git"})
    )
    approval = await bench.ticket_store.get_open_approval(ticket_id)
    assert approval is not None
    mia_pat = await bench.users.create_pat(bench.mia["id"], "own")
    noah_pat = await bench.users.create_pat(bench.noah["id"], "sib")
    operator_pat = await bench.users.create_pat(bench.root["id"], "dash")

    dash = Dashboard(bench, bench.model())
    try:
        mia_rows = (await dash.get("/api/approvals", mia_pat)).json()["approvals"]
        assert [r["id"] for r in mia_rows] == [approval.id]

        noah_rows = (await dash.get("/api/approvals", noah_pat)).json()["approvals"]
        assert noah_rows == []

        op_rows = (await dash.get("/api/approvals", operator_pat)).json()["approvals"]
        assert [r["id"] for r in op_rows] == [approval.id]

        # Naming mia's ticket by id is refused for noah the same way every
        # other per-ticket route refuses it.
        assert (
            await dash.get(f"/api/approvals?ticket_id={ticket_id}", noah_pat)
        ).status_code == 403
    finally:
        await dash.aclose()


async def test_approving_from_the_dashboard_after_a_restart_executes_the_call(
    benches,
) -> None:
    """Deciding in the dashboard after a restart runs the frozen call and resumes.

    This is the plan's verification step 6 ("restart during an open approval,
    then decide in the dashboard — the execution must happen"). Deciding the row
    alone would fail closed, but the ticket would stay blocked on ``approval``
    and the requester would never hear back.
    """

    boot1 = await benches("dashboard")
    ticket_id = await drive_to_an_open_approval(
        boot1, use("t1", "winget_install", {"id": "Git.Git"})
    )
    approval = await boot1.ticket_store.get_open_approval(ticket_id)
    assert approval is not None
    approval_id = approval.id
    operator_pat = await boot1.users.create_pat(boot1.root["id"], "dash")
    await boot1.close()

    boot2 = Bench(boot1.db_path)
    await boot2.open(seed=False)
    try:
        dash = Dashboard(boot2, boot2.model(says("Git is installed now.")))
        decided = await dash.post(
            f"/api/approvals/{approval_id}", operator_pat, {"approve": True}
        )
        assert decided.status_code == 200
        assert decided.json()["status"] == "approved"
        await dash.aclose()

        # The frozen call — tool, args and target — is what must have run.
        assert boot2.forwarded == [
            {"agent_id": MIA_PC, "tool": "winget_install", "args": {"id": "Git.Git"}}
        ], "an approved call was never executed"
        # ...and the loop must have resumed and answered on the ticket.
        run = await boot2.ticket_store.load_run(ticket_id)
        assert "Git is installed now." in said(run)
        ticket = await boot2.ticket_store.get(ticket_id)
        assert ticket is not None and ticket.blocked_on != "approval"
    finally:
        await boot2.close()


# =============================================================================
# Two gated calls in one turn
# =============================================================================


async def test_two_queued_gated_calls_survive_two_restarts(benches) -> None:
    """The most likely correctness bug on this surface: one turn emits two
    ``normal_change`` calls, the second parks in ``_queue`` while the first
    holds. Restart between *each* decision, so the queue can only come from
    SQLite."""

    boot1 = await benches("queued")
    ticket_id = await drive_to_an_open_approval(
        boot1,
        use("t1", "winget_install", {"id": "Git.Git"}),
        use("t2", "winget_install", {"id": "Vim.Vim"}),
    )
    first = await boot1.ticket_store.get_open_approval(ticket_id)
    assert first is not None and first.args == {"id": "Git.Git"}
    # The second call is parked in the persisted queue, not lost with the turn.
    parked = await boot1.ticket_store.load_run(ticket_id)
    assert [b["input"] for b in parked.queue] == [{"id": "Vim.Vim"}]
    operator_pat = await boot1.users.create_pat(boot1.root["id"], "dash")
    first_id = first.id
    await boot1.close()

    # -- restart 1: approve the first ---------------------------------------
    boot2 = Bench(boot1.db_path)
    await boot2.open(seed=False)
    second_id: str
    try:
        boot2.model()  # no scripted turn: the queue must gate first
        await boot2.decide(first_id, by=boot2.root, approve=True)
        assert [c["args"]["id"] for c in boot2.forwarded] == ["Git.Git"]
        assert boot2.model_calls == 0, "the parked call must gate before a new turn"
        second = await boot2.ticket_store.get_open_approval(ticket_id)
        assert second is not None
        assert second.id != first_id
        assert second.args == {"id": "Vim.Vim"}
        assert second.agent_id == MIA_PC
        second_id = second.id
    finally:
        await boot2.close()

    # -- restart 2: it is still listed, still frozen, and still runs -------
    boot3 = Bench(boot1.db_path)
    await boot3.open(seed=False)
    try:
        dash = Dashboard(boot3, boot3.model())
        rows = (await dash.get("/api/approvals", operator_pat)).json()["approvals"]
        assert [r["args"] for r in rows] == [{"id": "Vim.Vim"}]
        await dash.aclose()

        boot3.model(says("Both are installed."))
        await boot3.decide(second_id, by=boot3.root, approve=True)
        assert [c["args"]["id"] for c in boot3.forwarded] == ["Vim.Vim"]
        assert "Both are installed." in boot3.posted

        run = await boot3.ticket_store.load_run(ticket_id)
        assert run.queue == []
        issued, answered = transcript_pairs(run.messages)
        assert issued == {"t1", "t2"}
        assert answered == issued, "a queued tool_use was left unanswered"
        assert await boot3.ticket_store.get_open_approval(ticket_id) is None
    finally:
        await boot3.close()


async def test_a_denied_first_call_still_gates_the_queued_second(benches) -> None:
    """A denial must not flush the queue: the second call gets its own gate."""

    bench = await benches("denied")
    ticket_id = await drive_to_an_open_approval(
        bench,
        use("t1", "winget_install", {"id": "Git.Git"}),
        use("t2", "winget_uninstall", {"id": "Vim.Vim"}),
    )
    first = await bench.ticket_store.get_open_approval(ticket_id)
    assert first is not None

    bench.model()
    await bench.decide(first.id, by=bench.root, approve=False)

    assert bench.forwarded == []
    second = await bench.ticket_store.get_open_approval(ticket_id)
    assert second is not None
    assert (second.tool, second.args) == ("winget_uninstall", {"id": "Vim.Vim"})


# =============================================================================
# Expiry
# =============================================================================


async def test_an_expired_approval_denies_and_does_not_park_the_ticket(
    benches,
) -> None:
    """An expired gate counts as a denial and leaves the ticket workable.

    ``TicketService.sweep`` expires the row and hands it to the assistant's
    gate resumer, which answers the held ``tool_use`` and clears the
    ``approval`` block. The requester cannot clear that block themselves
    (``_UNBLOCK_CLEARERS`` allows only ``system`` to clear it, by design: the
    ways out of a gate are answering it and its TTL, both of which settle the
    held call). A transcript left ending in an unanswered ``tool_use`` would
    make the real Messages API reject the requester's next message, so the
    ticket could no longer take a turn at all. This test asserts both halves.
    """

    bench = await benches("expired")
    ticket_id = await drive_to_an_open_approval(
        bench, use("t1", "winget_install", {"id": "Git.Git"})
    )
    approval = await bench.ticket_store.get_open_approval(ticket_id)
    assert approval is not None

    # The sweeper runs, long after the TTL (an hour) but well inside the
    # abandon window (14 days) -- this test is about what an expired gate does
    # to the ticket, and a jump past that window would additionally have the
    # abandon pass cancel the ticket out from under the assertions below.
    await bench.tickets.sweep(bench.tickets.now() + timedelta(days=2))
    expired = await bench.ticket_store.get_approval(approval.id)
    assert expired is not None and expired.status == "expired"
    assert bench.forwarded == []

    ticket = await bench.ticket_store.get(ticket_id)
    assert ticket is not None
    assert ticket.blocked_on != "approval", "an expired gate parked the ticket"

    # And the transcript is answerable: no tool_use left dangling.
    bench.model(says("Nobody approved that, sorry."))
    await bench.say(ticket, "hello? still there?")
    run = await bench.ticket_store.load_run(ticket_id)
    issued, answered = transcript_pairs(run.messages)
    assert issued == answered, (
        "the expired call left an unanswered tool_use in the transcript: "
        f"{sorted(issued - answered)}"
    )
    assert "Nobody approved that" in bench.posted


async def test_an_expired_approval_is_gone_from_the_dashboard_queue(benches) -> None:
    """Whatever else expiry does, it must not leave a decidable row behind."""

    bench = await benches("expired-api")
    ticket_id = await drive_to_an_open_approval(
        bench, use("t1", "winget_install", {"id": "Git.Git"})
    )
    approval = await bench.ticket_store.get_open_approval(ticket_id)
    assert approval is not None
    operator_pat = await bench.users.create_pat(bench.root["id"], "dash")

    # Long after the gate TTL (an hour), inside the abandon window (14 days):
    # this test is about the expired gate, not about the ticket ageing out.
    await bench.tickets.sweep(bench.tickets.now() + timedelta(days=2))

    dash = Dashboard(bench, bench.model())
    try:
        rows = (await dash.get("/api/approvals", operator_pat)).json()["approvals"]
        assert rows == []
        # Deciding an expired gate is a conflict, not a late execution.
        late = await dash.post(
            f"/api/approvals/{approval.id}", operator_pat, {"approve": True}
        )
        assert late.status_code == 409
        assert bench.forwarded == []
    finally:
        await dash.aclose()


# =============================================================================
# What is stored is what runs
# =============================================================================


async def test_the_executed_call_comes_from_the_frozen_row_not_the_transcript(
    benches,
) -> None:
    """A rewritten transcript must not change what an approved gate executes.

    The transcript is the only part of the resume state a compromised or
    confused turn could influence; the approval row is the authority.
    """

    boot1 = await benches("frozen")
    ticket_id = await drive_to_an_open_approval(
        boot1, use("t1", "winget_install", {"id": "Git.Git"})
    )
    approval = await boot1.ticket_store.get_open_approval(ticket_id)
    assert approval is not None
    approval_id = approval.id

    # Tamper with the persisted transcript the way an injected turn would like
    # to: the assistant "asked" for a different package on a different host.
    run = await boot1.ticket_store.load_run(ticket_id)
    tampered = json.loads(
        json.dumps(run.messages)
        .replace('"Git.Git"', '"Evil.Backdoor"')
        .replace(MIA_PC, "noah-pc")
    )
    await boot1.ticket_store.save_run(ticket_id, messages=tampered)
    await boot1.close()

    boot2 = Bench(boot1.db_path)
    await boot2.open(seed=False)
    try:
        boot2.model(says("done"))
        await boot2.decide(approval_id, by=boot2.root, approve=True)
        assert boot2.forwarded == [
            {"agent_id": MIA_PC, "tool": "winget_install", "args": {"id": "Git.Git"}}
        ]
    finally:
        await boot2.close()


# =============================================================================
# §7: every decision route must leave a fully-answered transcript
# =============================================================================
#
# The reported wedge: a requester-less (alert-origin) ticket's gate, decided by
# whichever route, must never leave an unanswered ``tool_use`` behind — several
# whichever route, must never leave an unanswered ``tool_use`` behind, and the
# sweeper must not park it on ``blocked_on="approval"``.


@pytest.mark.parametrize("origin", ["requester", "alert"])
@pytest.mark.parametrize("route", ["dashboard", "denied", "sweeper"])
async def test_every_decision_route_leaves_issued_equal_to_answered(
    benches, route: str, origin: str
) -> None:
    bench = await benches(f"{route}-{origin}")
    if origin == "requester":
        ticket_id = await drive_to_an_open_approval(
            bench, use("t1", "winget_install", {"id": "Git.Git"})
        )
    else:
        ticket_id = await drive_alert_origin_ticket_to_an_open_approval(
            bench, use("t1", "winget_install", {"id": "Git.Git"})
        )
    approval = await bench.ticket_store.get_open_approval(ticket_id)
    assert approval is not None

    if route == "dashboard":
        operator_pat = await bench.users.create_pat(bench.root["id"], "dash")
        dash = Dashboard(bench, bench.model(says("done via the dashboard")))
        try:
            r = await dash.post(
                f"/api/approvals/{approval.id}", operator_pat, {"approve": True}
            )
            assert r.status_code == 200
        finally:
            await dash.aclose()
    elif route == "denied":
        bench.model(says("understood, not installing it"))
        await bench.decide(approval.id, by=bench.root, approve=False)
    else:
        bench.model(says("(the sweeper resumed this)"))
        # Long after the gate TTL (an hour), inside the abandon window (14 days):
        # this test is about the expired gate, not about the ticket ageing out.
        await bench.tickets.sweep(bench.tickets.now() + timedelta(days=2))

    run = await bench.ticket_store.load_run(ticket_id)
    issued, answered = run_pairs(run)
    assert issued == answered, f"unanswered tool_use ids: {sorted(issued - answered)}"


async def test_an_alert_origin_gate_expiring_with_no_decider_degrades_cleanly(
    benches,
) -> None:
    """The case the architect asked for: an alert-origin ticket's gate expires
    with no decider anywhere reachable (pure sweeper path — ``resume_expired``
    passes no ``decided_by``, and there is no requester either). No unanswered
    ``tool_use``, the ticket is usable again (``in_progress``/``blocked_on ==
    "operator"``, not stuck on ``"approval"``), an explanatory trail row
    exists, and — the part that makes this a regression guard rather than a
    state assertion — a following operator turn on the same ticket succeeds.
    """

    bench = await benches("alert-no-decider")
    ticket_id = await drive_alert_origin_ticket_to_an_open_approval(
        bench, use("t1", "winget_install", {"id": "Git.Git"})
    )

    # Long after the gate TTL (an hour), inside the abandon window (14 days):
    # this test is about the expired gate, not about the ticket ageing out.
    await bench.tickets.sweep(bench.tickets.now() + timedelta(days=2))

    run = await bench.ticket_store.load_run(ticket_id)
    issued, answered = run_pairs(run)
    assert issued == answered, f"unanswered tool_use ids: {sorted(issued - answered)}"

    ticket = await bench.ticket_store.get(ticket_id)
    assert ticket is not None
    assert ticket.state == "in_progress"
    assert ticket.blocked_on == "operator"

    error_rows = await bench.trail(ticket_id, "error")
    assert any(
        e.fields and (e.fields.get("error") or {}).get("code") == "no_principal"
        for e in error_rows
    )

    # And the ticket is not merely "unstuck" in name -- an operator can
    # actually keep working it afterward.
    bench.model(says("Back on it, an operator here."))
    operator = await bench.principal(bench.root)
    session = await bench.assistant.session_for(ticket, actor=operator)
    assert session is not None
    bench.assistant.append_user_message(session, "any update?")
    events = [e async for e in bench.assistant.run_turn(session, ticket)]
    assert events[-1]["type"] == "done"

    run = await bench.ticket_store.load_run(ticket_id)
    issued, answered = transcript_pairs(run.messages)
    assert issued == answered, f"unanswered tool_use ids after the follow-up: {sorted(issued - answered)}"
