"""Composition-root tests: what ``build_app`` actually wires up.

Two properties this module pins down, because each of them is a promise the
integration makes rather than a property of any single component:

* **The ticket surface stands on its own.** A server with no AI configuration
  starts, serves the fleet API and serves the whole ticket API; the ticket chat
  appears as soon as an API key does.
* **The optional loops are opt-out at startup.** The ticket sweeper is created
  when its interval is non-zero and not created when it is zero, the same
  convention the alert/backup/update loops follow.

Plus the alert -> ticket hook, which is injected into the alert engine and must
not make alert delivery any less best-effort.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from functools import partial
from typing import Any

import pytest
from starlette.testclient import TestClient

from vesta_server.alerting import AlertEngine
from vesta_server.main import build_app
from vesta_server.notify import Notification
from vesta_server.store import AlertStateStore, EventStore, TelemetryStore
from vesta_server.ticketstore import TicketStore
from vesta_server.tickets import TicketService

NOW = datetime(2026, 8, 1, 12, 0, 0, tzinfo=timezone.utc)

# These keys are read at build/startup time; a leaked value from the ambient
# environment would silently change what these tests are testing.
_STARTUP_ENV = (
    "VESTA_TICKET_SWEEP_INTERVAL_SECS",
    "VESTA_TICKET_SWEEP_INITIAL_DELAY",
)


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch: pytest.MonkeyPatch) -> None:
    for key in _STARTUP_ENV:
        monkeypatch.delenv(key, raising=False)


class _FakeAnthropic:
    """Stands in for the Anthropic client so no API key is needed anywhere."""


def _on_app_loop(client: TestClient, coro: Any) -> Any:
    """Run ``coro`` on the running app's own event loop and return its result.

    ``asyncio.run`` would use a second loop. The stores serialize their writes per
    loop, so the app's background writers could then roll back the test's write.
    """

    return client.portal.call(lambda: coro)


def _bearer(app: Any) -> dict[str, str]:
    return {"Authorization": f"Bearer {app.state.operator_token}"}


# -- a server with no AI configuration -----------------------------------------


def test_server_serves_fleet_and_tickets_without_an_assistant(tmp_path) -> None:
    app = build_app(db_path=str(tmp_path / "plain.sqlite"))

    with TestClient(app) as c:
        h = _bearer(app)
        assert c.get("/api/fleet", headers=h).status_code == 200

        # The whole ticket surface works without an assistant.
        created = c.post("/api/tickets", json={"title": "printer jam"}, headers=h)
        assert created.status_code == 201
        ticket_id = created.json()["id"]
        assert c.get("/api/tickets", headers=h).json()["tickets"][0]["id"] == ticket_id
        assert c.get(f"/api/tickets/{ticket_id}", headers=h).status_code == 200
        assert c.get(f"/api/tickets/{ticket_id}/events", headers=h).status_code == 200
        assert c.get("/api/approvals", headers=h).json() == {"approvals": []}
        assert c.get("/api/tool-classes", headers=h).status_code == 200


def test_no_discord_route_is_served(tmp_path) -> None:
    """vesta has no chat-platform surface of its own: nothing under /api/discord
    and no per-user Discord binding is routed."""

    app = build_app(db_path=str(tmp_path / "routes.sqlite"))
    paths = {getattr(r, "path", "") for r in app.router.routes}
    assert not [p for p in paths if "discord" in p.lower()]
    with TestClient(app) as c:
        h = _bearer(app)
        assert c.get("/api/discord/status", headers=h).status_code == 404
        assert c.get("/api/me/discord", headers=h).status_code == 404


def test_assistant_exists_with_an_api_key(tmp_path, monkeypatch) -> None:
    """The ticket assistant only needs an API key and a usable Anthropic client,
    and the dashboard route it powers is registered on every server that has one.
    """

    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test-not-a-real-key")
    app = build_app(
        db_path=str(tmp_path / "assistant_only.sqlite"), client_factory=_FakeAnthropic
    )
    assert app.state.ticket_assistant is not None

    chat_routes = [
        r for r in app.router.routes if getattr(r, "path", None) == "/api/tickets/{tid}/chat/stream"
    ]
    assert len(chat_routes) == 1
    assert "POST" in (chat_routes[0].methods or set())

    with TestClient(app) as c:
        h = _bearer(app)
        created = c.post("/api/tickets", json={"title": "slow pc"}, headers=h)
        assert created.status_code == 201
        body = c.get(f"/api/tickets/{created.json()['id']}", headers=h).json()
        assert body["assistant_available"] is True
        assert "discord_thread" not in body


def test_the_ticket_chat_is_unavailable_without_a_key(tmp_path, monkeypatch) -> None:
    """A constructible client is not a working one: without a key no turn runs."""

    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    app = build_app(db_path=str(tmp_path / "nokey_chat.sqlite"), client_factory=_FakeAnthropic)
    with TestClient(app) as c:
        h = _bearer(app)
        created = c.post("/api/tickets", json={"title": "no key"}, headers=h)
        body = c.get(f"/api/tickets/{created.json()['id']}", headers=h).json()
        assert body["assistant_available"] is False


def test_no_assistant_without_a_usable_anthropic_client(tmp_path) -> None:
    """A client factory that raises (no API key) disables the assistant too."""

    def _boom() -> None:
        raise RuntimeError("no ANTHROPIC_API_KEY")

    app = build_app(db_path=str(tmp_path / "no_client.sqlite"), client_factory=_boom)
    assert app.state.ticket_assistant is None


# -- the sweeper's start/no-start convention -----------------------------------


def test_ticket_sweeper_task_is_created_when_the_interval_is_non_zero(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("VESTA_TICKET_SWEEP_INTERVAL_SECS", "300")
    # A long initial delay keeps this short-lived app instance from ever
    # sweeping; the assertion is about the task existing, not about a pass.
    monkeypatch.setenv("VESTA_TICKET_SWEEP_INITIAL_DELAY", "3600")
    app = build_app(db_path=str(tmp_path / "sweep_on.sqlite"))
    with TestClient(app):
        assert app.state.ticket_task is not None
        assert not app.state.ticket_task.done()
    assert app.state.ticket_task.cancelled()


def test_ticket_sweeper_task_is_not_created_when_the_interval_is_zero(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("VESTA_TICKET_SWEEP_INTERVAL_SECS", "0")
    app = build_app(db_path=str(tmp_path / "sweep_off.sqlite"))
    with TestClient(app):
        assert app.state.ticket_task is None


# -- alerts opening tickets ----------------------------------------------------


class _Agent:
    online = True


class _Registry:
    def get(self, agent_id: str) -> Any:
        return _Agent()


def _snapshot(disk_pct: float) -> dict[str, Any]:
    return {
        "disk": {
            "status": "ok",
            "summary": f"C: {disk_pct:.0f}% full",
            "volumes": [{"mount": "C:", "percent_used": disk_pct}],
        }
    }


async def _alert_stores(tmp_path, name: str):
    db = str(tmp_path / name)
    store, events, state = TelemetryStore(db), EventStore(db), AlertStateStore(db)
    tickets = TicketStore(db)
    for s in (store, events, state, tickets):
        await s.connect()
    return store, events, state, tickets


async def test_an_alert_opens_an_unowned_ticket_for_the_alerting_agent(tmp_path) -> None:
    store, events, state, ticket_store = await _alert_stores(tmp_path, "alert_ticket.sqlite")
    service = TicketService(ticket_store, now=lambda: NOW)
    engine = AlertEngine(
        store=store,
        alert_state=state,
        event_store=events,
        registry=_Registry(),
        notifiers=[],
        open_ticket=lambda note: service.create(
            title=note.title,
            origin="alert",
            requester_user_id=None,
            agent_id=note.agent_id,
            summary=note.body,
            actor="system",
        ),
    )
    await store.insert(
        "pc1",
        (NOW - timedelta(minutes=1)).isoformat(),
        _snapshot(96.0),
        received_at=(NOW - timedelta(minutes=1)).isoformat(),
    )

    sent = await engine.evaluate_once(NOW)
    assert [n.kind for n in sent] == ["alert"]

    tickets = await ticket_store.list()
    assert len(tickets) == 1
    assert tickets[0].origin == "alert"
    assert tickets[0].agent_id == "pc1"
    assert tickets[0].requester_user_id is None  # nobody asked; operator-only
    assert "disk" in tickets[0].summary

    # A repeat pass is silent, so it opens no second ticket either.
    assert await engine.evaluate_once(NOW + timedelta(minutes=5)) == []
    assert len(await ticket_store.list()) == 1
    for s in (store, events, state, ticket_store):
        await s.close()


async def test_a_failing_ticket_hook_never_breaks_alert_delivery(tmp_path) -> None:
    store, events, state, ticket_store = await _alert_stores(tmp_path, "alert_boom.sqlite")
    sent_to_channel: list[Notification] = []

    class _Notifier:
        name = "fake"

        async def send(self, note: Notification) -> None:
            sent_to_channel.append(note)

    async def _boom(_note: Notification) -> None:
        raise RuntimeError("ticket store is on fire")

    engine = AlertEngine(
        store=store,
        alert_state=state,
        event_store=events,
        registry=_Registry(),
        notifiers=[_Notifier()],
        open_ticket=_boom,
    )
    await store.insert(
        "pc1",
        (NOW - timedelta(minutes=1)).isoformat(),
        _snapshot(96.0),
        received_at=(NOW - timedelta(minutes=1)).isoformat(),
    )

    sent = await engine.evaluate_once(NOW)
    assert len(sent) == 1
    assert len(sent_to_channel) == 1  # delivered anyway
    assert len(await events.query(kind="alert")) == 1  # and recorded anyway
    for s in (store, events, state, ticket_store):
        await s.close()


# -- auto-ticket rules (ticket_rules.py) -------------------------------------


def test_ticket_rules_are_wired_and_a_seeded_rule_survives_a_boot(tmp_path) -> None:
    """Seed a rule through the real API, reboot the app against the same DB,
    and assert the freshly-loaded mirror (not just the store) enforces it --
    the ``ticket_rules.load()`` seam in the lifespan."""

    db_path = str(tmp_path / "ticket_rules_wiring.sqlite")
    app1 = build_app(db_path=db_path)
    with TestClient(app1) as c:
        h = _bearer(app1)
        assert app1.state.ticket_rules is not None
        resp = c.post(
            "/api/ticket-rules", headers=h,
            json={"event_type": "offline", "decision": "never"},
        )
        assert resp.status_code == 201

    app2 = build_app(db_path=db_path)
    with TestClient(app2) as client:
        # The lifespan's ``await ticket_rules.load()`` ran before any request
        # could be served -- the mirror already reflects the seeded row.
        rules = app2.state.ticket_rules.rules()
        assert len(rules) == 1
        assert rules[0]["event_type"] == "offline"
        assert rules[0]["decision"] == "never"

        # And it is the exact mirror the alert engine consults.
        assert app2.state.alert_engine._ticket_rules is app2.state.ticket_rules

        _on_app_loop(
            client,
            app2.state.store.insert(
                "pc1",
                (NOW - timedelta(days=8)).isoformat(),
                _snapshot(50.0),
                received_at=(NOW - timedelta(days=8)).isoformat(),
            )
        )
        opened: list[Any] = []

        async def spy_open_ticket(note: Notification) -> None:
            opened.append(note)

        app2.state.alert_engine._open_ticket = spy_open_ticket

        # An empty registry (no live connection) plus a week of silence makes
        # this host read missing -- the one offline event that notifies.
        class _OfflineRegistry:
            def get(self, agent_id: str) -> Any:
                return None

        app2.state.alert_engine._registry = _OfflineRegistry()
        sent = _on_app_loop(client, app2.state.alert_engine.evaluate_once(NOW))
        assert len(sent) == 1
        assert sent[0].event_type == "offline"
        assert opened == []  # suppressed by the seeded rule


def _alert(agent: str, *, title: str, sections: dict[str, str]) -> Notification:
    return Notification(
        title=title,
        body="body",
        agent_id=agent,
        kind="alert",
        event_type="health",
        sections=sections,
    )


def test_a_recurring_alert_notes_itself_on_the_open_ticket_instead_of_opening_another(
    tmp_path,
) -> None:
    """One open ticket per subject; the recurrence is kept, the duplicate is not.

    The measured failure this closes: a condition that keeps re-crossing a
    threshold minted a fresh ticket every time, because ``crit`` escalations
    deliberately bypass the alert cooldown (``alerting.py``). On a real
    four-host fleet that produced 38 alert tickets in a month, 34 of which were
    cancelled or never touched.
    """

    app = build_app(db_path=str(tmp_path / "dedup.sqlite"))
    with TestClient(app) as client:
        open_ticket = app.state.alert_engine._open_ticket
        store = app.state.ticket_store

        note = _alert("pc1", title="pc1 health: crit", sections={"reliability": "crit"})
        _on_app_loop(client, open_ticket(note))
        _on_app_loop(client, open_ticket(note))
        _on_app_loop(client, open_ticket(note))

        tickets = _on_app_loop(client, store.list(limit=50))
        assert len(tickets) == 1
        # The two suppressed alerts are still on the record, on that ticket.
        events = _on_app_loop(client, store.list_events(tickets[0].id))
        recurrences = [e for e in events if "alerted again" in (e.summary or "")]
        assert len(recurrences) == 2


def test_a_different_subject_still_opens_its_own_ticket(tmp_path) -> None:
    """Deduplication must not merge two unrelated problems on one host.

    The key is built from the notification's structured discriminators, so a
    different section -- or a different producer -- is a different subject.
    """

    app = build_app(db_path=str(tmp_path / "dedup2.sqlite"))
    with TestClient(app) as client:
        open_ticket = app.state.alert_engine._open_ticket
        store = app.state.ticket_store

        _on_app_loop(client, open_ticket(_alert("pc1", title="t", sections={"reliability": "crit"})))
        _on_app_loop(client, open_ticket(_alert("pc1", title="t", sections={"disk": "crit"})))
        # Same section, different host.
        _on_app_loop(client, open_ticket(_alert("pc2", title="t", sections={"reliability": "crit"})))

        assert len(_on_app_loop(client, store.list(limit=50))) == 3


def test_the_dedup_key_ignores_section_ordering_but_not_the_title(tmp_path) -> None:
    """The subject is the set of sections, not the wording of the headline.

    Keying on the title would tie this identity to a display string; keying on
    an unsorted join would make it depend on dict iteration order.
    """

    app = build_app(db_path=str(tmp_path / "dedup3.sqlite"))
    with TestClient(app) as client:
        open_ticket = app.state.alert_engine._open_ticket
        store = app.state.ticket_store

        _on_app_loop(
            client,
            open_ticket(_alert("pc1", title="one wording", sections={"disk": "warn", "memory": "warn"}))
        )
        _on_app_loop(
            client,
            open_ticket(_alert("pc1", title="quite another", sections={"memory": "warn", "disk": "warn"}))
        )
        assert len(_on_app_loop(client, store.list(limit=50))) == 1


def test_a_resolved_ticket_does_not_suppress_a_fresh_one(tmp_path) -> None:
    """Once somebody has dealt with the condition, its return is news again."""

    app = build_app(db_path=str(tmp_path / "dedup4.sqlite"))
    with TestClient(app) as client:
        open_ticket = app.state.alert_engine._open_ticket
        service = app.state.tickets
        store = app.state.ticket_store

        note = _alert("pc1", title="pc1 health: crit", sections={"reliability": "crit"})
        _on_app_loop(client, open_ticket(note))
        first = _on_app_loop(client, store.list(limit=50))[0]
        _on_app_loop(client, service.transition(first.id, "resolved", actor="operator", reason="handled"))

        _on_app_loop(client, open_ticket(note))
        assert len(_on_app_loop(client, store.list(limit=50))) == 2


def test_human_tickets_are_never_deduplicated(tmp_path) -> None:
    """Two people asking the same question are two cases.

    ``dedup_key`` defaults to empty, and an empty key never matches -- so the
    suppression can only ever reach tickets a producer deliberately keyed.
    """

    app = build_app(db_path=str(tmp_path / "dedup5.sqlite"))
    with TestClient(app) as client:
        service = app.state.tickets
        store = app.state.ticket_store

        for _ in range(3):
            _on_app_loop(client, service.create(title="my PC is slow", origin="dashboard", agent_id="pc1"))
        assert len(_on_app_loop(client, store.list(limit=50))) == 3
        assert _on_app_loop(client, store.find_open_by_dedup_key("")) is None


def test_triage_is_not_wired_without_an_api_key(tmp_path, monkeypatch) -> None:
    """No key, no investigation — and specifically not one doomed per ticket.

    ``anthropic.Anthropic()`` constructs happily without ``ANTHROPIC_API_KEY``
    and only fails when it is used, so "the assistant was built" is not the same
    question as "an investigation could work". Binding triage to the former
    would schedule one failing task for every ticket ever created, including in
    every test that opens one.
    """

    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    app = build_app(db_path=str(tmp_path / "nokey.sqlite"))
    with TestClient(app):
        assert app.state.tickets._triage is None


def test_triage_is_wired_when_a_key_is_configured(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test-not-a-real-key")
    app = build_app(db_path=str(tmp_path / "key.sqlite"))
    with TestClient(app):
        assert app.state.tickets._triage is not None


def test_triage_can_be_switched_off_while_a_key_is_configured(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test-not-a-real-key")
    monkeypatch.setenv("VESTA_TRIAGE_ENABLED", "0")
    app = build_app(db_path=str(tmp_path / "off.sqlite"))
    with TestClient(app):
        assert app.state.tickets._triage is None


def _create_ticket_and_drain(app: Any, c: TestClient) -> Any:
    """Create an alert ticket on the app's own loop and wait for its triage task."""

    async def go() -> Any:
        ticket = await app.state.tickets.create(
            title="pc1 health: crit", origin="alert", agent_id="pc1", summary="disk: crit"
        )
        await asyncio.gather(*list(app.state.tickets._triage_tasks))
        return ticket

    return c.portal.call(go)


def _fake_investigation(app: Any) -> list[dict[str, Any]]:
    """Replace only the model-driven investigation; everything around it is real."""

    calls: list[dict[str, Any]] = []

    async def investigate(ticket: Any, **kw: Any) -> str:
        calls.append({"ticket_id": ticket.id, **kw})
        return "phantom"

    app.state.triage.investigate = investigate
    return calls


def test_a_created_ticket_reaches_the_steward_runner_when_triage_is_enabled(
    tmp_path, monkeypatch
) -> None:
    """Joined: TicketService -> the bound hook -> StewardRunner -> TriageService."""

    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test-not-a-real-key")
    monkeypatch.delenv("VESTA_TRIAGE_ENABLED", raising=False)
    monkeypatch.delenv("VESTA_TRIAGE_RESOLVE", raising=False)
    app = build_app(db_path=str(tmp_path / "runner.sqlite"), client_factory=_FakeAnthropic)
    assert app.state.stewards.triage is app.state.triage
    with TestClient(app) as c:
        assert app.state.tickets._triage == app.state.stewards.on_ticket_created
        calls = _fake_investigation(app)
        ticket = _create_ticket_and_drain(app, c)

        runs = c.portal.call(lambda: app.state.steward_store.list_runs(limit=10))
        assert [(r.steward_id, r.ticket_id, r.status, r.verdict, r.mode) for r in runs] == [
            ("triage", ticket.id, "completed", "phantom", "shadow")
        ]
        assert [(k["ticket_id"], k["run_id"], k["resolve"]) for k in calls] == [
            (ticket.id, runs[0].id, False)
        ]


def test_a_created_ticket_starts_no_run_when_triage_is_disabled(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test-not-a-real-key")
    monkeypatch.setenv("VESTA_TRIAGE_ENABLED", "0")
    app = build_app(db_path=str(tmp_path / "norunner.sqlite"), client_factory=_FakeAnthropic)
    with TestClient(app) as c:
        calls = _fake_investigation(app)
        _create_ticket_and_drain(app, c)
        assert calls == []
        assert c.portal.call(lambda: app.state.steward_store.list_runs(limit=10)) == []


def test_boot_fails_steward_runs_a_dead_process_left_open(tmp_path) -> None:
    db = str(tmp_path / "interrupted.sqlite")
    app = build_app(db_path=db, client_factory=_FakeAnthropic)
    with TestClient(app) as c:
        run = c.portal.call(
            lambda: app.state.steward_store.start_run(
                steward_id="triage", spec_hash="h", trigger="t", mode="shadow"
            )
        )
    app = build_app(db_path=db, client_factory=_FakeAnthropic)
    with TestClient(app) as c:
        after = c.portal.call(app.state.steward_store.get_run, run.id)
        assert after is not None and after.status == "failed"


# -- the persisted event classification rides the store seam -----


def test_store_annotators_are_wired_in_order(tmp_path) -> None:
    """``build_app`` composes suppression first, classification second on the
    telemetry store's read-path seam, and hands the tunnel the classifier's
    insert-time hook -- the wiring every "one verdict per host" guarantee
    rests on."""

    from vesta_server import event_categories

    app = build_app(db_path=str(tmp_path / "annotators.sqlite"))
    store = app.state.store
    assert [getattr(fn, "__func__", fn) for fn in store.annotators] == [
        app.state.suppression.mark.__func__,
        event_categories.mark,
    ]
    hooks = app.state.tunnel.after_insert.hooks
    classify, callbacks = hooks
    assert isinstance(classify, partial) and classify.func is event_categories.schedule_classification
    # Ticket callbacks start on the same push, after classification.
    assert callbacks == app.state.ticket_callbacks.on_telemetry
    assert app.state.classification_store is not None


def test_boot_warms_the_classifier_from_stored_snapshots(tmp_path, monkeypatch) -> None:
    """After an upgrade the first alert-loop pass must already score on
    severity: startup schedules a classification batch for whatever the
    latest stored snapshots carry that is still unclassified."""

    from functools import partial as _partial

    from vesta_server import event_categories

    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    monkeypatch.setenv("VESTA_ALERT_INTERVAL_SECS", "0")

    class _Messages:
        calls = 0

        def create(self, **_kwargs):
            _Messages.calls += 1

            class _R:
                content = [type("B", (), {"text": '[{"category": "Other", "severity": "benign", "cause": "noise"}]'})()]

            return _R()

    class _Client:
        messages = _Messages()

    db_path = str(tmp_path / "warm.sqlite")
    snap = {"reliability": {"status": "ok", "summary": "", "recent_crashes": 3, "events": [
        {"source": "Warm", "event_id": 7, "level": "error", "count": 3, "sample": "x"}]}}
    event_categories.reset_state()
    try:
        app1 = build_app(db_path=db_path)
        with TestClient(app1) as c:
            c.portal.call(_partial(app1.state.store.insert, "pc1", "2026-07-07T23:30:00Z", snap))
        assert _Messages.calls == 0

        app2 = build_app(db_path=db_path, client_factory=lambda: _Client())
        with TestClient(app2) as c:
            c.portal.call(_partial(asyncio.sleep, 0.2))
            assert _Messages.calls == 1
            assert event_categories._cache[("Warm", 7)]["severity"] == "benign"
            # ... and it was written through, so boot #3 needs no client at all.
            rows = c.portal.call(app2.state.classification_store.list)
            assert [(r["source"], r["event_id"]) for r in rows] == [("Warm", 7)]
    finally:
        event_categories.reset_state()


def _within_retention() -> datetime:
    """A dispatch time the running app's event prune leaves alone.

    The wired app prunes events older than the retention window against the real
    clock, in the background. A fixed calendar date ages out of that window and
    lets the prune delete rows mid-test, so these tests dispatch a few hours ago.
    """

    return datetime.now(timezone.utc).replace(microsecond=0) - timedelta(hours=6)


def test_the_alert_event_is_linked_to_the_ticket_it_opened(tmp_path) -> None:
    """Dispatch writes the alert, decides, opens the ticket, and hangs the
    alert on it — so the ticket can show what it is about.

    Driven through ``_dispatch`` on the wired engine rather than a stub
    ``open_ticket``: a stub returning a made-up id would prove the call shape
    and nothing about whether the two halves agree on which ticket that is.
    """

    app = build_app(db_path=str(tmp_path / "link.sqlite"))
    with TestClient(app) as client:
        engine = app.state.alert_engine
        note = _alert("pc1", title="pc1: disk is full", sections={"disk": "crit"})

        _on_app_loop(client, engine._dispatch(note, _within_retention()))

        tickets = _on_app_loop(client, app.state.ticket_store.list(limit=50))
        assert len(tickets) == 1
        alerts = _on_app_loop(client, app.state.event_store.alerts_for_ticket(tickets[0].id))
        assert [a["title"] for a in alerts] == ["pc1: disk is full"]


def test_a_deduplicated_recurrence_links_to_the_same_ticket(tmp_path) -> None:
    """The recurrence opens no second ticket, and its alert is still readable
    on the one that absorbed it — that is what makes "alerted again" more than
    a line of prose on the trail."""

    app = build_app(db_path=str(tmp_path / "link2.sqlite"))
    with TestClient(app) as client:
        engine = app.state.alert_engine
        at = _within_retention()
        for i in range(3):
            note = _alert("pc1", title=f"pc1: disk is full ({i})", sections={"disk": "crit"})
            _on_app_loop(client, engine._dispatch(note, at + timedelta(hours=i)))

        tickets = _on_app_loop(client, app.state.ticket_store.list(limit=50))
        assert len(tickets) == 1
        alerts = _on_app_loop(client, app.state.event_store.alerts_for_ticket(tickets[0].id))
        assert [a["title"] for a in alerts] == [
            "pc1: disk is full (0)",
            "pc1: disk is full (1)",
            "pc1: disk is full (2)",
        ]


def test_an_alert_that_opens_no_ticket_is_linked_to_nothing(tmp_path) -> None:
    """A recovery can never open a ticket (``NEVER_TICKETED_KINDS``), so its
    event row stays unowned rather than attaching itself to a nearby ticket."""

    app = build_app(db_path=str(tmp_path / "link3.sqlite"))
    with TestClient(app) as client:
        engine = app.state.alert_engine
        at = _within_retention()
        _on_app_loop(client, engine._dispatch(_alert("pc1", title="up", sections={"disk": "crit"}), at))
        recovery = Notification(
            title="pc1 recovered",
            body="body",
            agent_id="pc1",
            kind="recovery",
            event_type="health",
            sections={"disk": "ok"},
        )
        _on_app_loop(client, engine._dispatch(recovery, at + timedelta(hours=1)))

        tickets = _on_app_loop(client, app.state.ticket_store.list(limit=50))
        assert len(tickets) == 1
        alerts = _on_app_loop(client, app.state.event_store.alerts_for_ticket(tickets[0].id))
        assert [a["title"] for a in alerts] == ["up"]


def test_a_forecast_and_an_acute_disk_finding_share_one_ticket(tmp_path) -> None:
    """One filling volume is one case, whichever producer noticed it.

    The forecast ("~11 days until full") and the health rule ("96% used") are
    two views of the same condition. Keyed by producer they opened two tickets;
    keyed by subject the second attaches to the first.
    """

    app = build_app(db_path=str(tmp_path / "subject.sqlite"))
    with TestClient(app) as client:
        open_ticket = app.state.alert_engine._open_ticket

        forecast = Notification(
            title="pc1: disk filling up",
            body="C: ~11d until full",
            agent_id="pc1",
            kind="alert",
            event_type="disk_forecast",
            sections={"disk": "warn"},
        )
        _on_app_loop(client, open_ticket(forecast))
        _on_app_loop(client, open_ticket(_alert("pc1", title="pc1: disk is crit", sections={"disk": "crit"})))

        tickets = _on_app_loop(client, app.state.ticket_store.list(limit=50))
        assert len(tickets) == 1
        events = _on_app_loop(client, app.state.ticket_store.list_events(tickets[0].id))
        assert any("alerted again" in (e.summary or "") for e in events)


def test_a_change_and_a_finding_on_one_section_stay_separate(tmp_path) -> None:
    """The space axis, doing its job.

    "a service appeared" and "a service is down" both name ``services``, but
    only the second can ever come back to ok. Merging them would produce a
    ticket whose linked findings are answerable for half its alerts.
    """

    app = build_app(db_path=str(tmp_path / "space.sqlite"))
    with TestClient(app) as client:
        open_ticket = app.state.alert_engine._open_ticket

        change = Notification(
            title="pc1: a new service appeared",
            body="Foo",
            agent_id="pc1",
            kind="alert",
            event_type="change",
            sections={"services": ""},
        )
        _on_app_loop(client, open_ticket(change))
        _on_app_loop(client, open_ticket(_alert("pc1", title="pc1: services crit", sections={"services": "crit"})))

        assert len(_on_app_loop(client, app.state.ticket_store.list(limit=50))) == 2


def test_offline_and_a_forecast_on_one_host_stay_separate(tmp_path) -> None:
    """Neither names a section it can be keyed on before the forecast declares
    ``disk``; without the event_type fallback both collapse into one subject and
    "the PC is unreachable" absorbs "the disk is filling up"."""

    app = build_app(db_path=str(tmp_path / "fallback.sqlite"))
    with TestClient(app) as client:
        open_ticket = app.state.alert_engine._open_ticket

        offline = Notification(
            title="pc1 is offline",
            body="No telemetry for 1.2h",
            agent_id="pc1",
            kind="alert",
            event_type="offline",
        )
        forecast = Notification(
            title="pc1: disk filling up",
            body="C: ~11d until full",
            agent_id="pc1",
            kind="alert",
            event_type="disk_forecast",
            sections={"disk": "warn"},
        )
        _on_app_loop(client, open_ticket(offline))
        _on_app_loop(client, open_ticket(forecast))

        assert len(_on_app_loop(client, app.state.ticket_store.list(limit=50))) == 2


# -- the presence record (availability) -----------------------------------------


def test_presence_ages_with_the_snapshots_it_is_rebuilt_from(tmp_path) -> None:
    """Before the presence record begins, availability is reconstructed from
    snapshot arrival times -- so the record must be pruned under the same live
    retention key as the snapshots, never on a fixed default of its own."""

    app = build_app(db_path=str(tmp_path / "presence_prune.sqlite"))
    keys = {id(store): key for store, key in app.state.alert_engine._prunables}
    assert id(app.state.presence) in keys, "the presence record is never pruned"
    assert keys[id(app.state.presence)] == keys[id(app.state.store)]
    assert app.state.tunnel.presence is app.state.presence


def test_each_boot_is_a_server_run_closed_on_shutdown(tmp_path) -> None:
    """The lifespan opens a run on start and closes it on shutdown; a second boot
    opens a second run. Time between the two is covered by neither (unknown)."""

    db = str(tmp_path / "presence_runs.sqlite")
    app = build_app(db_path=db)
    with TestClient(app) as client:
        first_run = app.state.presence.run_id
        assert first_run is not None
    assert app.state.presence.run_id is None

    app2 = build_app(db_path=db)
    with TestClient(app2) as client:
        runs = _on_app_loop(
            client,
            app2.state.presence.runs("2000-01-01", "2100-01-01")
        )
        assert [r["current"] for r in runs] == [False, True]


def test_stewards_are_wired_end_to_end(tmp_path) -> None:
    """The scheduler, the verdict tool and standing authorizations reach the app.

    Joined at the app: a scheduled run's verdict call must find its handler on
    the executor the runner forwards through, and a granted authorization must
    be the store the runner consumes from — each half alone would pass its own
    unit tests and still fail in production.
    """

    from vesta_server.toolloop import STEWARD_VERDICT_TOOL

    app = build_app(db_path=str(tmp_path / "stewards.sqlite"))
    runner = app.state.stewards
    assert runner.authorizations is app.state.steward_authorizations
    scheduler = app.state.steward_scheduler
    assert scheduler.runner is runner
    assert STEWARD_VERDICT_TOOL in scheduler.executor.server_tool_handlers

    with TestClient(app) as c:
        h = _bearer(app)
        listing = c.get("/api/stewards", headers=h)
        assert listing.status_code == 200
        ids = {a["id"] for a in listing.json()["stewards"]}
        assert {"triage", "patch", "posture"} <= ids
        assert (
            c.get("/api/stewards/patch/authorizations", headers=h).status_code == 200
        )
