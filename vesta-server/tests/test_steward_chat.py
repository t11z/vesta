"""Ask vesta acting as a steward.

Seams, each tested joined:

1. **The gate.** :class:`StewardChatPolicy` decides each call by the steward's
   tools, constraints and switches: a steward that may make changes runs a change
   within its limits, one that only reports holds it for the person, and a call
   outside its tools, constraints or PC is refused.
2. **The binding.** :meth:`StewardRunner.chat_binding` refuses triage and a
   steward that is off, and hands over the spec with its parameters filled in.
3. **The route.** Through the real chat stream: the model is offered the
   steward's tools alone, sees its instructions, a change is held for the person,
   the pick survives in the conversation's history, and a person below operator
   may not pick a steward at all.
"""

from __future__ import annotations

import dataclasses
import json
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import pytest
from starlette.testclient import TestClient

from vesta_server.chat import FleetSession
from vesta_server.config import Settings
from vesta_server.copilot_stewards import CopilotStewards
from vesta_server.registry import AgentRegistry
from vesta_server.stewards.catalog import CATALOG
from vesta_server.stewards.chat import CHAT_TOOLS_ALWAYS, StewardChatPolicy, chat_tools
from vesta_server.stewards.runner import StewardRunner
from vesta_server.stewards.spec import SKILL_READ_TOOL, Safeguards, resolve
from vesta_server.stewards.store import StewardStore
from vesta_server.store import TelemetryStore
from vesta_server.toolloop import Allow, Deny, Hold

from test_chat import FakeAnthropic, _Response, text_block, tool_use_block

HOST = "pc-01"
OTHER = "pc-02"
FIREFOX = "Mozilla.Firefox"
KEY_ENV = {"ANTHROPIC_API_KEY": "sk-test-not-a-real-key"}


@pytest.fixture(autouse=True)
def _api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    """These tests drive AI turns with a fake client; AI runs only with a key set."""

    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test-not-a-real-key")


def _patch(**off: bool):
    spec = resolve(CATALOG["patch"], {"packages": [FIREFOX]})
    if off:
        spec = dataclasses.replace(spec, safeguards=Safeguards.from_off(off))
    return spec


def _disk(*off: str):
    spec = resolve(CATALOG["disk_hygiene"], {"targets": ["temp"]})
    if off:
        spec = dataclasses.replace(spec, safeguards=Safeguards.from_off(off))
    return spec


def _session() -> FleetSession:
    return FleetSession(id="s", agent_id=HOST)


# -- the gate ------------------------------------------------------------------


def test_the_conversation_holds_the_stewards_tools_without_its_verdict() -> None:
    spec = CATALOG["patch"]
    tools = chat_tools(spec)
    assert spec.verdict_tool not in tools
    assert tools == (spec.tools - {spec.verdict_tool}) | CHAT_TOOLS_ALWAYS
    policy = StewardChatPolicy(spec, acts=False, skills={})
    assert {t["name"] for t in policy.tool_schemas()} == set(tools)


async def test_a_reporting_steward_holds_a_change_for_the_person() -> None:
    policy = StewardChatPolicy(_patch(), acts=False, skills={})
    decision = await policy.gate(_session(), "winget_update", {"id": FIREFOX}, HOST)
    assert isinstance(decision, Hold)
    assert isinstance(await policy.gate(_session(), "winget_list", {}, HOST), Allow)


async def test_a_steward_that_may_make_changes_runs_one_within_its_limits() -> None:
    policy = StewardChatPolicy(_patch(), acts=True, skills={})
    assert isinstance(await policy.gate(_session(), "winget_update", {"id": FIREFOX}, HOST), Allow)
    outside = await policy.gate(_session(), "winget_update", {"id": "Other.App"}, HOST)
    assert isinstance(outside, Deny) and outside.code == "constraint"


async def test_a_normal_change_asks_unless_needs_permission_is_off() -> None:
    guarded = StewardChatPolicy(_disk(), acts=True, skills={})
    assert isinstance(await guarded.gate(_session(), "fs_cleanup", {"target": "temp"}, HOST), Hold)
    free = StewardChatPolicy(_disk("needs_permission"), acts=True, skills={})
    assert isinstance(await free.gate(_session(), "fs_cleanup", {"target": "temp"}, HOST), Allow)


async def test_a_tool_outside_the_steward_is_refused() -> None:
    policy = StewardChatPolicy(_patch(), acts=True, skills={})
    decision = await policy.gate(_session(), "fs_cleanup", {"target": "temp"}, HOST)
    assert isinstance(decision, Deny) and decision.code == "not_steward_tool"
    for always in (SKILL_READ_TOOL, "select_agent"):
        if always in policy._tools:
            assert isinstance(await policy.gate(_session(), always, {}, HOST), Allow)


async def test_own_pc_only_keeps_the_conversation_on_its_machine() -> None:
    policy = StewardChatPolicy(_patch(), acts=True, skills={})
    decision = await policy.gate(_session(), "winget_update", {"id": FIREFOX}, OTHER)
    assert isinstance(decision, Deny) and decision.code == "scope"
    loose = StewardChatPolicy(_patch(own_pc_only=True), acts=True, skills={})
    assert isinstance(await loose.gate(_session(), "winget_update", {"id": FIREFOX}, OTHER), Allow)


def test_the_system_prompt_carries_the_stewards_instructions() -> None:
    spec = CATALOG["patch"]
    text = "\n".join(
        b["text"] for b in StewardChatPolicy(spec, acts=False, skills={}).system_blocks(_session())
    )
    assert spec.prompt in text and spec.title in text
    assert "only reports what it would do" in text


# -- the binding -----------------------------------------------------------------


@pytest.fixture
async def runner(tmp_path):
    store = StewardStore(str(tmp_path / "bind.sqlite"))
    await store.connect()
    yield StewardRunner(store=store, settings=Settings(None, env=KEY_ENV))
    await store.close()


async def test_binding_fills_parameters_and_reports_the_mode(runner) -> None:
    await runner.set_params("patch", {"packages": [FIREFOX]}, actor="op")
    bound = await runner.chat_binding("patch", default_model="model-a")
    assert bound["acts"] is False
    assert bound["model"] == "model-a"
    assert bound["spec"].constraints_for("winget_update")[0].allowed == frozenset({FIREFOX})


async def test_binding_refuses_triage_unknown_and_off(runner) -> None:
    for missing in ("triage", "no-such-steward"):
        with pytest.raises(KeyError):
            await runner.chat_binding(missing, default_model="m")
    await runner.set_mode("patch", "off", actor="op")
    with pytest.raises(ValueError):
        await runner.chat_binding("patch", default_model="m")


# -- the route ---------------------------------------------------------------------


def _frames(text: str) -> list[dict[str, Any]]:
    return [
        json.loads(line[5:].strip())
        for block in text.split("\n\n")
        for line in block.splitlines()
        if line.startswith("data:")
    ]


def _app(tmp_path, turn: list[_Response]):
    from starlette.applications import Starlette
    from starlette.middleware import Middleware

    from vesta_server.auth import OperatorAuthMiddleware
    from vesta_server.chat import ChatSessions
    from vesta_server.store import ChatHistoryStore, EventStore
    from vesta_server.tools import CallLog, ScreenshotStore
    from vesta_server.tunnel import AgentTunnel
    from vesta_server.userstore import UserStore
    from vesta_server.webui import build_chat_routes

    Path(tmp_path).mkdir(parents=True, exist_ok=True)
    db = str(Path(tmp_path) / "steward-chat.sqlite")
    telemetry = TelemetryStore(db_path=db)
    registry = AgentRegistry(tokens={HOST: "t"})
    registry.register(HOST, "t", {"os": "windows"}, lambda *a, **kw: None)
    tunnel = AgentTunnel(registry, telemetry, EventStore(db_path=db))
    history = ChatHistoryStore(db_path=db)
    steward_store = StewardStore(db)
    users = UserStore(db)
    runner = StewardRunner(store=steward_store, settings=Settings(None, env=KEY_ENV))
    client = FakeAnthropic(turn)
    routes = build_chat_routes(
        registry=registry,
        store=telemetry,
        tunnel=tunnel,
        call_log=CallLog(),
        sessions=ChatSessions(store=history),
        screenshots=ScreenshotStore(),
        history_store=history,
        client_factory=lambda: client,
        copilot_stewards=CopilotStewards(runner=runner, registry=registry, store=telemetry),
    )

    @asynccontextmanager
    async def lifespan(_app):
        for s in (telemetry, history, steward_store, users):
            await s.connect()
        await runner.set_params("patch", {"packages": [FIREFOX]}, actor="op")
        op = await users.create_user("op", "pw-123456", "operator")
        _app.state.pat = await users.create_pat(op["id"], "t")
        member = await users.create_user("member", "pw-123456", "user")
        _app.state.user_pat = await users.create_pat(member["id"], "t")
        yield
        for s in (telemetry, history, steward_store, users):
            await s.close()

    app = Starlette(
        routes=routes,
        middleware=[Middleware(OperatorAuthMiddleware, token="unused", user_store=users)],
        lifespan=lifespan,
    )
    return app, client


def test_a_turn_as_a_steward_offers_its_tools_and_holds_its_change(tmp_path) -> None:
    turn = [
        _Response([tool_use_block("t1", "winget_update", {"id": FIREFOX})], "tool_use"),
    ]
    app, client = _app(tmp_path, turn)
    with TestClient(app) as c:
        stream = c.post(
            "/api/chat/stream",
            json={"message": "update firefox", "agent_id": HOST, "steward_id": "patch"},
            headers={"Authorization": f"Bearer {app.state.pat}"},
        )
        assert stream.status_code == 200, stream.text
        frames = _frames(stream.text)
        assert any(f["type"] == "pending" for f in frames), frames
        call = client.messages.calls[0]
        assert {t["name"] for t in call["tools"]} == set(chat_tools(CATALOG["patch"]))
        system = "\n".join(b["text"] for b in call["system"])
        assert CATALOG["patch"].prompt in system
        session_id = next(f["session_id"] for f in frames if "session_id" in f)
        saved = c.get(
            f"/api/chat/history/{session_id}",
            headers={"Authorization": f"Bearer {app.state.pat}"},
        ).json()
        assert saved["steward_id"] == "patch"


def test_a_person_below_operator_may_not_pick_a_steward(tmp_path) -> None:
    app, client = _app(tmp_path, [_Response([text_block("hi")], "end_turn")])
    with TestClient(app) as c:
        refused = c.post(
            "/api/chat",
            json={"message": "hi", "agent_id": HOST, "steward_id": "patch"},
            headers={"Authorization": f"Bearer {app.state.user_pat}"},
        )
        assert refused.status_code == 403
        assert client.messages.calls == []


def test_an_unknown_steward_is_not_found(tmp_path) -> None:
    app, client = _app(tmp_path, [_Response([text_block("hi")], "end_turn")])
    with TestClient(app) as c:
        missing = c.post(
            "/api/chat",
            json={"message": "hi", "agent_id": HOST, "steward_id": "triage"},
            headers={"Authorization": f"Bearer {app.state.pat}"},
        )
        assert missing.status_code == 404
        assert client.messages.calls == []
