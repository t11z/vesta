"""Power settings: the two typed tools and their dashboard write path.

What would silently rot without a test:

1. **Gate parity.** Both tools are Windows-only, mutating on the agent, and
   sit in different change tiers; the role each dashboard route demands must be
   the role the MCP surface demands for the same tool.
2. **The model-facing schema** types the nested timer objects and the booleans;
   a string-typed ``ac`` would make every model call a ``bad_args``.
3. **The read-back.** A successful call writes the returned ``power`` section
   into the newest stored snapshot, so the dashboard shows what the host now
   reports instead of what it reported before the change.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

import httpx
import pytest
from starlette.testclient import TestClient

from vesta_server.chat import is_state_changing
from vesta_server.tool_classes import NORMAL_CHANGE, STANDARD_CHANGE, classify
from vesta_server.toolloop import _capability_schema
from vesta_server.tools import (
    _OS_SCOPED_TOOLS,
    _TOOL_MIN_ROLE,
    CAPABILITY_TOOLS,
    supports_tool,
)

FIXTURES_DIR = Path(__file__).resolve().parents[2] / "docs" / "fixtures"
POWER_TOOLS = ("power_set", "power_features_set")


# --- gate parity -------------------------------------------------------------


@pytest.mark.parametrize("tool", POWER_TOOLS)
def test_power_tool_is_windows_only_and_confirm_gated(tool: str) -> None:
    assert tool in CAPABILITY_TOOLS
    assert _OS_SCOPED_TOOLS[tool] == frozenset({"windows"})
    assert supports_tool(tool, "windows")
    assert not supports_tool(tool, "linux")
    assert is_state_changing(tool)


def test_timers_are_a_standard_change_and_features_a_normal_change() -> None:
    # The timers are routine and bounded by the agent's sleep floor; switching
    # hibernation off deletes hiberfil.sys and takes fast startup with it.
    assert classify("power_set") == STANDARD_CHANGE
    assert classify("power_features_set") == NORMAL_CHANGE


def test_only_the_feature_switch_needs_the_operator_role() -> None:
    assert "power_set" not in _TOOL_MIN_ROLE
    assert _TOOL_MIN_ROLE["power_features_set"] == "operator"


@pytest.mark.parametrize("tool", POWER_TOOLS)
def test_power_tool_fixture_args_are_declared(tool: str) -> None:
    payload = json.loads((FIXTURES_DIR / f"request_{tool}.json").read_text())
    assert payload["tool"] == tool
    declared = {key.rstrip("?") for key in CAPABILITY_TOOLS[tool]}
    assert set(payload["args"]) <= declared


def test_vector_args_are_declared() -> None:
    """Every key an accepted vector sends is one the catalog declares.

    Refused vectors may carry an unknown key on purpose."""

    vectors = json.loads((FIXTURES_DIR / "vectors" / "power_set_args.json").read_text())
    declared = {key.rstrip("?") for key in CAPABILITY_TOOLS["power_set"]}
    for case in vectors["cases"]:
        if case["verdict"] != "ok":
            continue
        assert set(case["args"]) <= declared, case


# --- model-facing schema -----------------------------------------------------


def test_schema_types_the_timer_objects_and_booleans() -> None:
    timers = _capability_schema("power_set", CAPABILITY_TOOLS["power_set"])
    for side in ("ac", "dc"):
        prop = timers["properties"][side]
        assert prop["type"] == "object"
        assert prop["properties"]["sleep_s"]["type"] == "integer"
    assert timers["properties"]["scheme"]["type"] == "string"
    assert timers.get("required", []) == []

    features = _capability_schema("power_features_set", CAPABILITY_TOOLS["power_features_set"])
    assert features["properties"]["hibernate"] == {"type": "boolean"}
    assert features["properties"]["fast_startup"] == {"type": "boolean"}


def test_timer_schema_names_exactly_the_contract_keys() -> None:
    """The schema's timer keys are the section's timer keys."""

    snapshot = json.loads((FIXTURES_DIR / "telemetry_snapshot.json").read_text())
    section_keys = set(snapshot["snapshot"]["power"]["ac"])
    schema = _capability_schema("power_set", CAPABILITY_TOOLS["power_set"])
    assert set(schema["properties"]["ac"]["properties"]) == section_keys


# --- dashboard route ---------------------------------------------------------

from test_server_e2e import (  # noqa: E402
    SERVER_SEED_B64,
    MockAgent,
    _free_port,
    _Server,
)
from vesta_server.main import build_app  # noqa: E402


class PowerMockAgent(MockAgent):
    """Replays the power fixtures, or refuses with a chosen error code."""

    def __init__(self, *args, refuse: str | None = None, **kwargs) -> None:
        super().__init__(*args, **kwargs)
        self.refuse = refuse
        self.last_args: dict | None = None

    async def _handle_request(self, frame: dict) -> None:
        assert self.ws is not None
        if frame["tool"] in POWER_TOOLS:
            self.last_args = frame.get("args")
            if self.refuse is not None:
                await self.ws.send(json.dumps({
                    "type": "response", "id": frame["id"], "ok": False,
                    "error": {"code": self.refuse, "message": "refused"},
                }))
                return
        await super()._handle_request(frame)


async def _with_agent(tmp_path, monkeypatch, fn, **agent_kwargs) -> None:
    monkeypatch.setenv("VESTA_SERVER_PRIVATE_KEY", SERVER_SEED_B64)
    port = _free_port()
    app = build_app(db_path=str(tmp_path / "power.sqlite"))
    base = f"http://127.0.0.1:{port}"
    headers = {"Authorization": f"Bearer {app.state.operator_token}"}
    async with _Server(app, port):
        agent = PowerMockAgent(f"ws://127.0.0.1:{port}/agent/ws", "dev", **agent_kwargs)
        await app.state.key_store.enroll("dev", agent.public_key_b64)
        await agent.start()
        await asyncio.sleep(0.1)
        try:
            async with httpx.AsyncClient(headers=headers) as c:
                await fn(app, agent, c, base)
        finally:
            await agent.stop()


@pytest.mark.asyncio
async def test_power_set_forwards_and_writes_the_read_back(tmp_path, monkeypatch) -> None:
    async def run(app, agent, c, base) -> None:
        await agent.push_telemetry()
        await asyncio.sleep(0.2)
        before = await app.state.store.latest("dev")
        assert before is not None

        args = {"ac": {"sleep_s": 1800}, "agent_id": "elsewhere"}
        r = await c.post(f"{base}/api/agent/dev/power/power_set", json=args)
        assert r.status_code == 200
        body = r.json()
        assert body["ok"] is True
        # The path names the target; a body cannot redirect it.
        assert agent.last_args == {"ac": {"sleep_s": 1800}}

        response = json.loads((FIXTURES_DIR / "response_power_set.json").read_text())
        after = await app.state.store.latest("dev")
        assert after is not None
        assert after["snapshot"]["power"] == response["result"]["power"]
        # Patched in place: same row, other sections untouched.
        assert after["collected_at"] == before["collected_at"]
        for name, section in before["snapshot"].items():
            if name != "power":
                assert after["snapshot"][name] == section, name

    await _with_agent(tmp_path, monkeypatch, run)


@pytest.mark.asyncio
@pytest.mark.parametrize("code", ["blocked", "unsupported", "bad_args", "disabled"])
async def test_expected_refusals_are_explained_not_errors(tmp_path, monkeypatch, code) -> None:
    async def run(app, agent, c, base) -> None:
        await agent.push_telemetry()
        await asyncio.sleep(0.2)
        before = await app.state.store.latest("dev")
        r = await c.post(
            f"{base}/api/agent/dev/power/power_features_set", json={"hibernate": False}
        )
        assert r.status_code == 200
        assert r.json() == {"ok": False, "error": code, "message": "refused"}
        after = await app.state.store.latest("dev")
        assert after == before

    await _with_agent(tmp_path, monkeypatch, run, refuse=code)


@pytest.mark.asyncio
async def test_power_route_refuses_a_linux_host_before_forwarding(tmp_path, monkeypatch) -> None:
    async def run(app, agent, c, base) -> None:
        r = await c.post(f"{base}/api/agent/dev/power/power_set", json={"ac": {"sleep_s": 0}})
        assert r.status_code == 200
        assert r.json()["error"] == "unsupported"
        assert agent.last_args is None

    await _with_agent(tmp_path, monkeypatch, run, os="linux")


def test_store_patch_without_a_snapshot_is_a_no_op(tmp_path) -> None:
    async def run() -> None:
        from vesta_server.store import TelemetryStore

        store = TelemetryStore(str(tmp_path / "s.sqlite"))
        await store.connect()
        try:
            assert await store.patch_latest_section("nobody", "power", {"status": "ok"}) is False
            assert await store.latest("nobody") is None
        finally:
            await store.close()

    asyncio.run(run())


# --- route roles match the MCP roles -----------------------------------------


def _setup(c) -> str:
    r = c.post(
        "/setup", data={"username": "admin", "password": "pw-123456"},
        follow_redirects=False,
    )
    assert r.status_code == 303
    kid = c.post("/api/users", json={
        "username": "kid", "password": "pw-123456", "role": "user"}).json()
    c.put(f"/api/users/{kid['id']}/hosts", json={"hosts": ["PC-KID"]})
    users = {u["username"]: u for u in c.get("/api/users").json()["users"]}
    return c.post(f"/api/users/{users['kid']['id']}/pats", json={"label": "t"}).json()["token"]


@pytest.mark.parametrize("tool", POWER_TOOLS)
def test_route_role_matches_the_mcp_role(tmp_path, tool: str) -> None:
    """A scoped user reaches a power route exactly when MCP would let them."""

    app = build_app(db_path=str(tmp_path / "rbac.sqlite"))
    with TestClient(app) as c:
        kid_pat = _setup(c)
    with TestClient(app) as c:
        h = {"Authorization": f"Bearer {kid_pat}"}
        own = c.post(f"/api/agent/PC-KID/power/{tool}", json={}, headers=h)
        other = c.post(f"/api/agent/PC-OTHER/power/{tool}", json={}, headers=h)
    assert other.status_code == 403
    if _TOOL_MIN_ROLE.get(tool) == "operator":
        assert own.status_code == 403
    else:
        # Past the guard; the host is offline, so it fails at the tunnel.
        assert own.status_code != 403


@pytest.mark.asyncio
@pytest.mark.parametrize("literal", ["1e999", "NaN"])
async def test_a_non_finite_result_is_refused_and_not_stored(
    tmp_path, monkeypatch, literal
) -> None:
    """An agent's result is not trusted to be JSON-servable: stored into the snapshot,
    a non-finite number would fail every later read of the host."""

    async def run(app, agent, c, base) -> None:
        await agent.push_telemetry()
        await asyncio.sleep(0.2)
        before = await app.state.store.latest("dev")

        async def reply(frame: dict) -> None:
            await agent.ws.send(
                '{"type": "response", "id": "%s", "ok": true, "result": '
                '{"power": {"status": "ok", "summary": "s", "x": %s}}}' % (frame["id"], literal)
            )

        agent._handle_request = reply
        r = await c.post(f"{base}/api/agent/dev/power/power_set", json={"ac": {"sleep_s": 1800}})
        assert r.status_code == 502
        assert "non-finite" in r.json()["error"]
        assert await app.state.store.latest("dev") == before
        assert (await c.get(f"{base}/api/agent/dev")).status_code == 200

    await _with_agent(tmp_path, monkeypatch, run)
