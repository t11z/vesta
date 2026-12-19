"""Ask vesta knows the selected agent's OS and the cleanup catalog it may ask for.

Seams under test, joined: the registry's ``Agent.os`` against what the model is
told (context note, ``select_agent``), and the cleanup-target enum the model is
offered against the contract vector the agent is tested against.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from vesta_server.chat import ChatExecutor, FleetPolicy, FleetSession
from vesta_server.registry import AgentRegistry
from vesta_server.store import EventStore, TelemetryStore
from vesta_server.toolloop import build_tool_schemas
from vesta_server.tools import CallLog, ScreenshotStore
from vesta_server.tunnel import AgentTunnel

VECTOR = Path(__file__).resolve().parents[2] / "docs" / "fixtures" / "vectors" / "fs_cleanup_targets.json"


async def _send(_frame: Any) -> None:
    return None


def _registry() -> AgentRegistry:
    registry = AgentRegistry(tokens={"pc-01": "t1", "pc-02": "t2", "pc-03": "t3"})
    registry.register("pc-01", "t1", {"os": "linux"}, _send)
    registry.register("pc-02", "t2", {"os": "windows"}, _send)
    return registry


def _note(policy: FleetPolicy, agent_id: str | None) -> str:
    blocks = policy.system_blocks(FleetSession(id="s", agent_id=agent_id))
    return blocks[-1]["text"]


def test_the_context_note_states_the_selected_agents_os() -> None:
    policy = FleetPolicy(registry=_registry())
    assert "It runs Linux." in _note(policy, "pc-01")
    assert "It runs Windows." in _note(policy, "pc-02")


def test_the_context_note_leaves_the_os_out_when_it_is_not_known() -> None:
    policy = FleetPolicy(registry=_registry())
    # Known only from stored telemetry, not registered: no OS to state.
    assert "It runs" not in _note(policy, "pc-03")
    assert "It runs" not in _note(FleetPolicy(), "pc-01")
    assert "fleet-wide" in _note(policy, None)


def test_the_system_prompt_does_not_assume_windows() -> None:
    text = FleetPolicy().system_blocks(FleetSession(id="s"))[0]["text"]
    assert "Windows and Linux" in text
    assert "fleet of Windows machines" not in text


@pytest.fixture
async def store(tmp_path):
    s = TelemetryStore(db_path=str(tmp_path / "os.sqlite"))
    await s.connect()
    yield s
    await s.close()


async def test_select_agent_reports_the_os(store: TelemetryStore) -> None:
    registry = _registry()
    executor = ChatExecutor(
        registry=registry,
        store=store,
        tunnel=AgentTunnel(registry, store, EventStore(db_path=store.db_path)),
        call_log=CallLog(),
        screenshots=ScreenshotStore(),
    )
    assert (await executor._select_agent("pc-01"))["os"] == "linux"
    assert (await executor._select_agent("pc-02"))["os"] == "windows"


@pytest.mark.parametrize("tool", ["fs_cleanup_scan", "fs_cleanup"])
def test_the_cleanup_target_enum_is_the_contract_catalog(tool: str) -> None:
    vector = json.loads(VECTOR.read_text())
    (schema,) = [s for s in build_tool_schemas() if s["name"] == tool]
    target = schema["input_schema"]["properties"]["target"]
    assert set(target["enum"]) == {e["target"] for entries in vector.values() for e in entries}
    # The description names which OS serves which target.
    for os_name, entries in vector.items():
        line = f"{os_name.capitalize()} agents: " + ", ".join(e["target"] for e in entries) + "."
        assert line in target["description"]
