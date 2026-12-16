"""Per-steward safeguards: each one switched off widens exactly what it names.

Every safeguard is on unless a steward's spec switches it off
(``StewardSpec.safeguards``); a steward with every one on keeps its hash and
is held to every rule of ARCHITECTURE §10. These tests switch one off at a
time and check the gate, the spec rules and the runner each widen by that
safeguard and nothing more.
"""

from __future__ import annotations

from typing import Any

import pytest

from vesta_server.stewards.policy import StewardPolicy
from vesta_server.stewards.spec import (
    SAFEGUARDS,
    ArgConstraint,
    Safeguards,
    SpecError,
    StewardSpec,
    validate,
)
from vesta_server.tool_classes import NORMAL_CHANGE
from vesta_server.toolloop import Allow, Deny

from test_steward_policy import FIREFOX, HOST, OTHER, SEVENZIP, _gate, _session
from test_steward_runner import World, _catalog, _generic, _patcher, world  # noqa: F401


def _off(*names: str) -> Safeguards:
    return Safeguards.from_off(set(names))


def test_all_on_by_default_and_only_known_names() -> None:
    assert Safeguards().all_on and Safeguards().to_dict() == dict.fromkeys(SAFEGUARDS, True)
    with pytest.raises(SpecError):
        Safeguards.from_off({"no_brakes"})
    base = _patcher()
    loose = _patcher(safeguards=_off("window_only"))
    assert base.spec_hash != loose.spec_hash
    assert loose.to_public()["safeguards"]["window_only"] is False


def test_a_shell_or_agent_update_needs_its_safeguard_off() -> None:
    shell = _patcher(
        tools=frozenset({"winget_list", "shell_exec"}),
        constraints=(ArgConstraint("shell_exec", "command", frozenset({"hostname"})),),
    )
    with pytest.raises(SpecError, match="no_shell"):
        validate(shell)
    validate(_patcher(**{**_fields(shell), "safeguards": _off("no_shell")}))
    with pytest.raises(SpecError, match="no_agent_update"):
        validate(_patcher(tools=frozenset({"winget_list", "agent_update"}), constraints=()))


def _fields(spec: StewardSpec) -> dict[str, Any]:
    return {"tools": spec.tools, "constraints": spec.constraints}


async def test_bound_arguments_off_leaves_unbound_arguments_free() -> None:
    session = _session(mode="act", constraints=(), safeguards=_off("bound_arguments"))
    policy = StewardPolicy(session)
    assert await _gate(policy, session, "winget_update", {"id": "Any.Package"}) == Allow()
    # Undeclared arguments are still refused: free means the tool's own arguments.
    decision = await _gate(policy, session, "winget_update", {"id": "x", "bogus": 1})
    assert isinstance(decision, Deny) and decision.code == "constraint"
    # A constraint that is declared still binds its argument.
    bound = _session(mode="act", safeguards=_off("bound_arguments"))
    decision = await _gate(StewardPolicy(bound), bound, "winget_update", {"id": "Other.Package"})
    assert isinstance(decision, Deny) and decision.code == "constraint"


async def test_with_bound_arguments_on_an_unconstrained_change_is_refused() -> None:
    with pytest.raises(SpecError, match="carry no argument constraint"):
        StewardPolicy(_session(mode="act", constraints=()))


async def test_needs_permission_off_runs_a_normal_change_without_an_authorization() -> None:
    session = _session(mode="act", safeguards=_off("needs_permission"))
    decision = await _gate(StewardPolicy(session), session, "winget_install", {"id": SEVENZIP})
    assert decision == Allow()
    assert session.actions[0]["tool_class"] == NORMAL_CHANGE
    assert "authorization_id" not in session.actions[0]
    # Still a recommendation in shadow: the safeguard is about permission, not about acting.
    shadow = _session(mode="shadow", safeguards=_off("needs_permission"))
    decision = await _gate(StewardPolicy(shadow), shadow, "winget_install", {"id": SEVENZIP})
    assert isinstance(decision, Deny) and decision.code == "shadow"


async def test_needs_permission_on_refuses_a_normal_change_without_one() -> None:
    session = _session(mode="act")
    decision = await _gate(StewardPolicy(session), session, "winget_install", {"id": SEVENZIP})
    assert isinstance(decision, Deny) and decision.code == "not_authorized"


async def test_own_pc_only_off_reaches_another_machine_and_the_fleet() -> None:
    session = _session(mode="act", safeguards=_off("own_pc_only"))
    policy = StewardPolicy(session)
    args = {"agent_id": OTHER}
    assert policy.resolve_target(session, "winget_list", dict(args)) == OTHER
    assert await _gate(policy, session, "winget_list", args) == Allow()
    assert args == {}  # agent_id is routing, never forwarded
    # Without a name the start machine is the target.
    assert policy.resolve_target(session, "winget_list", {}) == HOST
    # A server tool that names its machine keeps the one the model gave.
    named = {"id": OTHER}
    assert policy.resolve_target(session, "agent_health", named) == OTHER
    assert await _gate(policy, session, "agent_health", named) == Allow() and named == {"id": OTHER}
    # The model is told it may name another machine.
    schema = next(s for s in policy.tool_schemas() if s["name"] == "winget_list")
    assert "agent_id" in schema["input_schema"]["properties"]


async def test_own_pc_only_on_refuses_another_machine() -> None:
    session = _session(mode="act")
    policy = StewardPolicy(session)
    decision = await policy.gate(session, "winget_list", {}, OTHER)
    assert isinstance(decision, Deny) and decision.code == "out_of_scope"
    schema = next(s for s in policy.tool_schemas() if s["name"] == "winget_list")
    assert "agent_id" not in schema["input_schema"]["properties"]


async def test_report_after_edit_off_keeps_a_steward_acting_after_an_edit(world: World) -> None:  # noqa: F811
    for guarded, expected in ((True, "shadow"), (False, "act")):
        spec = _patcher(params=("hosts",), safeguards=Safeguards() if guarded else _off("report_after_edit"))
        runner = world.runner(catalog=_catalog(spec))
        await runner.set_mode("patcher", "act", actor="admin", effective_hash=await runner.live_hash("patcher"))
        before = await runner.live_hash("patcher")
        # A new value each round: the world's store keeps the last one.
        await runner.set_params("patcher", {"hosts": [HOST] if guarded else [HOST, OTHER]}, actor="admin")
        assert await runner.live_hash("patcher") != before
        overview = {a["id"]: a for a in await runner.overview()}
        assert overview["patcher"]["mode"] == expected, guarded
        await runner.set_mode("patcher", "shadow", actor="admin")


async def test_a_run_with_free_arguments_changes_the_machine(world: World) -> None:  # noqa: F811
    spec = _patcher(constraints=(), safeguards=_off("bound_arguments"))
    runner = world.runner(catalog=_catalog(spec))
    await runner.set_mode("patcher", "act", actor="admin", effective_hash=await runner.live_hash("patcher"))
    run, _ = await _generic(world, runner, spec, ("winget_update", {"id": "Any.Package"}))
    assert run is not None
    assert [s["tool"] for s in world.sent] == ["winget_update"]
    assert run.actions and run.actions[0]["args"] == {"id": "Any.Package"}
    assert FIREFOX not in str(run.actions)


def test_the_dashboard_lists_the_same_safeguards_in_the_same_order() -> None:
    """The editor's switches (``safeguards.tsx``) against ``spec.SAFEGUARDS``: a seam."""

    import re
    from pathlib import Path

    source = (
        Path(__file__).resolve().parents[2] / "vesta-web" / "src" / "views" / "stewards" / "safeguards.tsx"
    ).read_text(encoding="utf-8")
    block = re.search(r"SAFEGUARD_ORDER = \[(.*?)\] as const", source, re.S)
    assert block is not None
    assert tuple(re.findall(r"'([a-z_]+)'", block.group(1))) == SAFEGUARDS
