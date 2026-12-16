"""Adjusting a shipped steward: what may change, what a save does, and a release's update.

An operator may change what a shipped steward is told, what it may use and its
safeguards (``builder.OVERRIDE_FIELDS``); its id, verdict, trigger set,
parameters and preconditions stay the release's. The adjustment runs in the
shipped steward's place under its own id, an edit like any other: its
authorizations are voided and ``act`` drops to ``shadow``. When a release ships
a newer version, the adjustment keeps running and the editor is offered what
vesta changed, field by field, until a person takes or declines it.
"""

from __future__ import annotations

from typing import Any

import pytest
from starlette.testclient import TestClient

from vesta_server.stewards.builder import (
    OVERRIDE_FIELDS,
    BuilderError,
    build_override,
    override_fields,
)
from vesta_server.stewards.catalog import CATALOG

from test_stewards_api import BROWSER, LEGACY_TOKEN, _app_with_operator, _h, _login


@pytest.fixture(autouse=True)
def _env(monkeypatch: pytest.MonkeyPatch) -> None:
    for key in ("VESTA_TRIAGE_ENABLED", "VESTA_TRIAGE_RESOLVE", "VESTA_STEWARDS_ENABLED"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test-not-a-real-key")
    monkeypatch.setenv("VESTA_OPERATOR_TOKEN", LEGACY_TOKEN)


def _errors(spec_id: str, data: dict[str, Any]) -> set[str]:
    with pytest.raises(BuilderError) as exc:
        build_override(CATALOG[spec_id], data, None)
    return {e["field"] for e in exc.value.errors}


# -- what may change -----------------------------------------------------------


@pytest.mark.parametrize("steward_id", sorted(CATALOG))
def test_every_shipped_steward_reads_back_unchanged(steward_id: str) -> None:
    shipped = CATALOG[steward_id]
    again = build_override(shipped, override_fields(shipped), None)
    assert again.spec_hash == shipped.spec_hash


def test_only_the_adjustable_fields_change() -> None:
    patch = CATALOG["patch"]
    adjusted = build_override(patch, {"prompt": "Patch only browsers."}, None)
    assert adjusted.prompt == "Patch only browsers." and adjusted.spec_hash != patch.spec_hash
    assert (adjusted.id, adjusted.trigger, adjusted.params) == (patch.id, patch.trigger, patch.params)
    for field in ("id", "trigger", "params", "preconditions", "verdict_tool", "triggers_allowed"):
        assert field not in OVERRIDE_FIELDS
        assert _errors("patch", {field: "x"}) == {field}


def test_what_the_release_granted_stays_and_nothing_more_is_added() -> None:
    hygiene = CATALOG["config_hygiene"]
    # Its evidence bindings and steward-only tools are the release's: kept.
    kept = build_override(hygiene, {"prompt": "Shorter."}, None)
    assert kept.constraints == hygiene.constraints
    # A new evidence binding is server code no install may add.
    data = override_fields(hygiene)
    data["constraints"] = [*data["constraints"], {"tool": "ticket_rule_remove", "arg": "x", "evidence": "y"}]
    assert any(f.startswith("constraints[") for f in _errors("config_hygiene", data))
    # Dropping a constraint the release bound a change with is refused.
    patch = override_fields(CATALOG["patch"])
    patch["constraints"] = []
    assert _errors("patch", patch) == {"tools[2]"}


def test_a_shell_needs_its_safeguard_off_on_a_shipped_steward_too() -> None:
    data = override_fields(CATALOG["posture"])
    data["tools"] = [*data["tools"], "shell_exec"]
    data["constraints"] = [*data["constraints"], {"tool": "shell_exec", "arg": "command", "allowed": ["hostname"]}]
    assert any("no_shell" in f or f.startswith("tools[") for f in _errors("posture", data))
    # (A shell command's timeout cannot be bound; it takes free arguments too.)
    data["safeguards"] = {"no_shell": False, "bound_arguments": False}
    assert "shell_exec" in build_override(CATALOG["posture"], data, None).tools


# -- through the API -----------------------------------------------------------


def _shown(c: TestClient, steward_id: str) -> str:
    listed = {s["id"]: s for s in c.get("/api/stewards", headers=BROWSER).json()["stewards"]}
    return listed[steward_id]["effective_hash"]


def _listed(c: TestClient, steward_id: str) -> dict[str, Any]:
    return {s["id"]: s for s in c.get("/api/stewards", headers=BROWSER).json()["stewards"]}[steward_id]


def _save(c: TestClient, steward_id: str, spec: dict[str, Any], **extra: Any) -> Any:
    body = {"spec": spec, "effective_hash": _shown(c, steward_id), **extra}
    return c.put(f"/api/stewards/{steward_id}/adjustment", json=body, headers=BROWSER)


def test_an_operator_adjusts_and_resets_a_shipped_steward(tmp_path) -> None:
    app, pats = _app_with_operator(tmp_path)
    with TestClient(app) as c:
        _login(c, "op")
        shipped_hash = CATALOG["patch"].spec_hash
        before = _listed(c, "patch")
        assert before["adjustable"] is True and before["adjustment"] is None
        r = _save(c, "patch", {"prompt": "Patch only browsers."})
        assert r.status_code == 200, r.text
        assert r.json()["adjusted"] is True and r.json()["mode"] == "shadow"
        # One catalog: what runs, and what the scheduler holds, is the adjustment.
        assert app.state.stewards.catalog["patch"].prompt == "Patch only browsers."
        assert app.state.steward_scheduler.catalog["patch"].prompt == "Patch only browsers."
        listed = _listed(c, "patch")
        assert listed["adjustment"]["updated_by"] == "op"
        assert listed["adjustment"]["update_available"] is False and listed["spec_hash"] != shipped_hash
        got = c.get("/api/stewards/patch/adjustment", headers=BROWSER).json()
        assert got["adjusted"] is True and got["data"]["prompt"] == "Patch only browsers."
        assert got["full"]["prompt"] == "Patch only browsers." and got["full"]["params"] == list(CATALOG["patch"].params)
        assert got["shipped"]["prompt"] == CATALOG["patch"].prompt and got["changes"] == []

        stale = c.put(
            "/api/stewards/patch/adjustment",
            json={"spec": {"prompt": "x"}, "effective_hash": "0" * 64},
            headers=BROWSER,
        )
        assert stale.status_code == 409
        bad = _save(c, "patch", {"trigger": {"kind": "schedule"}})
        assert bad.status_code == 400 and {e["field"] for e in bad.json()["errors"]} == {"trigger"}

        reset = c.post(
            "/api/stewards/patch/adjustment/reset",
            json={"effective_hash": _shown(c, "patch")},
            headers=BROWSER,
        )
        assert reset.status_code == 200, reset.text
        assert reset.json()["adjusted"] is False
        assert app.state.stewards.catalog["patch"].spec_hash == shipped_hash
        assert _listed(c, "patch")["adjustment"] is None
        # Nothing left to reset.
        again = c.post(
            "/api/stewards/patch/adjustment/reset",
            json={"effective_hash": _shown(c, "patch")},
            headers=BROWSER,
        )
        assert again.status_code == 404

        # Triage is the ticket assistant's; it is not adjusted here.
        assert c.get("/api/stewards/triage/adjustment", headers=BROWSER).status_code == 404
        assert _listed(c, "triage")["adjustable"] is False
        # A person with role user cannot; a token is no person at a browser.
        assert c.get("/api/stewards/patch/adjustment", headers=_h(pats["kid"])).status_code == 403
        c.cookies.clear()
        token = c.put(
            "/api/stewards/patch/adjustment",
            json={"spec": {"prompt": "x"}, "effective_hash": "x"},
            headers=_h(pats["op"]),
        )
        assert token.status_code == 403


def test_a_save_equal_to_what_vesta_ships_is_a_reset(tmp_path) -> None:
    app, _pats = _app_with_operator(tmp_path)
    with TestClient(app) as c:
        _login(c, "op")
        assert _save(c, "posture", {"prompt": "Look only."}).status_code == 200
        r = _save(c, "posture", override_fields(CATALOG["posture"]))
        assert r.status_code == 200 and r.json()["adjusted"] is False
        assert c.portal.call(app.state.stewards.store.get_override, "posture") is None


def test_an_adjustment_is_an_edit_that_drops_act(tmp_path) -> None:
    app, _pats = _app_with_operator(tmp_path)
    with TestClient(app) as c:
        _login(c, "op")
        live = _shown(c, "posture")
        r = c.put(
            "/api/stewards/posture/mode",
            json={"mode": "act", "effective_hash": live},
            headers=BROWSER,
        )
        assert r.status_code == 200, r.text
        assert _listed(c, "posture")["mode"] == "act"
        assert _save(c, "posture", {"prompt": "Look only."}).json()["mode"] == "shadow"
        # With its report_after_edit safeguard off, an adjustment keeps it acting.
        r = c.put(
            "/api/stewards/posture/mode",
            json={"mode": "act", "effective_hash": _shown(c, "posture")},
            headers=BROWSER,
        )
        assert r.status_code == 200, r.text
        loose = _save(c, "posture", {"prompt": "Look again.", "safeguards": {"report_after_edit": False}})
        assert loose.json()["mode"] == "act"


def test_a_newer_release_is_offered_field_by_field(tmp_path) -> None:
    app, _pats = _app_with_operator(tmp_path)
    runner = app.state.stewards
    with TestClient(app) as c:
        _login(c, "op")
        assert _save(c, "patch", {"prompt": "Patch only browsers."}).status_code == 200
        row = c.portal.call(runner.store.get_override, "patch")
        # As if the adjustment was made against an older release whose
        # description and prompt differed from what ships now.
        older = {**row.base, "description": "An older description.", "prompt": "An older prompt."}
        c.portal.call(
            lambda: runner.store.put_override(
                "patch",
                {**row.data, "description": "An older description."},
                base=older,
                based_on="0" * 64,
                expected_revision=row.revision,
                actor="test",
            )
        )
        c.portal.call(runner.load_overrides)
        listed = _listed(c, "patch")
        assert listed["adjustment"]["update_available"] is True
        # The adjustment keeps running meanwhile.
        assert runner.catalog["patch"].prompt == "Patch only browsers."
        got = c.get("/api/stewards/patch/adjustment", headers=BROWSER).json()
        changes = {ch["field"]: ch for ch in got["changes"]}
        assert set(changes) == {"description", "prompt"}
        assert changes["prompt"]["you_changed"] is True
        assert changes["description"]["you_changed"] is False
        assert changes["description"]["shipped"] == CATALOG["patch"].description
        assert changes["description"]["yours"] == "An older description."

        # An unrelated save keeps the offer open.
        assert _save(c, "patch", {"prompt": "Patch browsers."}).status_code == 200
        assert _listed(c, "patch")["adjustment"]["update_available"] is True
        # Taking vesta's description, keeping the own prompt, settles it.
        r = _save(c, "patch", got["data"] | {"prompt": "Patch browsers."}, take_shipped=["description"])
        assert r.status_code == 200, r.text
        assert _listed(c, "patch")["adjustment"]["update_available"] is False
        assert runner.catalog["patch"].description == CATALOG["patch"].description
        assert runner.catalog["patch"].prompt == "Patch browsers."
        bad = _save(c, "patch", {}, take_shipped=["trigger"])
        assert bad.status_code == 400


def test_an_adjustment_that_no_longer_validates_leaves_the_shipped_steward_running(tmp_path) -> None:
    app, _pats = _app_with_operator(tmp_path)
    runner = app.state.stewards
    with TestClient(app) as c:
        _login(c, "op")
        data = override_fields(CATALOG["patch"]) | {"tools": ["winget_list", "no_such_tool"]}
        c.portal.call(
            lambda: runner.store.put_override(
                "patch",
                data,
                base=override_fields(CATALOG["patch"]),
                based_on=CATALOG["patch"].spec_hash,
                expected_revision=None,
                actor="test",
            )
        )
        c.portal.call(runner.load_overrides)
        assert runner.catalog["patch"].spec_hash == CATALOG["patch"].spec_hash
        adjustment = _listed(c, "patch")["adjustment"]
        assert adjustment["errors"] and adjustment["update_available"] is False
        got = c.get("/api/stewards/patch/adjustment", headers=BROWSER).json()
        assert got["adjusted"] is True and got["errors"]
        # Resetting clears it.
        r = c.post(
            "/api/stewards/patch/adjustment/reset",
            json={"effective_hash": _shown(c, "patch")},
            headers=BROWSER,
        )
        assert r.status_code == 200 and _listed(c, "patch")["adjustment"] is None
