"""A steward's own model: chosen from the provider's list, hashed, and replaced when retired.

``StewardSpec.model`` is ``None`` for a steward on the instance's chat model
(``VESTA_CHAT_MODEL``) and a model id otherwise. A run asks for that model
unless the provider's model list no longer has it; it then runs on the
standard model and the steward's record says so.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from vesta_server.ai import AiAccess
from vesta_server.stewards.builder import BuilderError, build_override, spec_from_data, spec_to_data
from vesta_server.stewards.catalog import CATALOG
from vesta_server.stewards.spec import SpecError, validate

from test_steward_builder import _data
from test_steward_runner import HOST, World, _catalog, _patcher, _text, world  # noqa: F401
from test_triage import FakeAnthropic


def test_the_model_is_part_of_the_data_form_and_the_hash() -> None:
    plain = spec_from_data(_data())
    assert plain.model is None and spec_to_data(plain)["model"] is None
    own = spec_from_data(_data(model="claude-haiku-5-5"))
    assert own.model == "claude-haiku-5-5" and own.spec_hash != plain.spec_hash
    assert spec_from_data(spec_to_data(own)).spec_hash == own.spec_hash
    with pytest.raises(BuilderError) as exc:
        spec_from_data(_data(model="no spaces allowed"))
    assert {e["field"] for e in exc.value.errors} == {"model"}
    with pytest.raises(SpecError, match="model"):
        validate(_patcher(model="bad model"))


def test_every_shipped_steward_keeps_its_hash_and_may_be_given_a_model() -> None:
    for spec in CATALOG.values():
        assert spec.model is None
    patch = CATALOG["patch"]
    adjusted = build_override(patch, {"model": "claude-opus-5-5"}, None)
    assert adjusted.model == "claude-opus-5-5" and adjusted.spec_hash != patch.spec_hash


class _Models:
    """A client whose Models API lists ``ids``, counting the reads."""

    def __init__(self, ids: list[str]) -> None:
        self.ids = ids
        self.reads = 0
        self.models = self

    def list(self, **_kw: Any) -> list[Any]:
        self.reads += 1
        return [SimpleNamespace(id=i, display_name=i.title()) for i in self.ids]


def test_the_model_list_is_read_once_and_reused() -> None:
    client = _Models(["claude-sonnet-5-5", "claude-haiku-5-5"])
    access = AiAccess(client_factory=lambda: client, env={"ANTHROPIC_API_KEY": "k"})
    assert access.cached_models() is None
    first = access.models()
    assert [m["id"] for m in first] == ["claude-sonnet-5-5", "claude-haiku-5-5"]
    assert first[0]["name"] == "Claude-Sonnet-5-5"
    access.models()
    assert client.reads == 1 and access.cached_models() == ["claude-sonnet-5-5", "claude-haiku-5-5"]
    access.models(max_age_s=0)
    assert client.reads == 2


class _Access:
    def __init__(self, ids: list[str] | None) -> None:
        self.ids = ids

    def models(self) -> list[dict[str, str]]:
        if self.ids is None:
            raise RuntimeError("this gateway lists no models")
        return [{"id": i, "name": i} for i in self.ids]

    def cached_models(self) -> list[str] | None:
        return self.ids

    def enabled(self, _feature: str) -> bool:
        return True

    def master_on(self) -> bool:
        return True

    def available(self) -> bool:
        return True


async def test_a_run_asks_for_the_stewards_model(world: World) -> None:  # noqa: F811
    spec = _patcher(model="claude-haiku-5-5")
    runner = world.runner(catalog=_catalog(spec))
    await runner.set_mode(spec.id, "shadow", actor="op")
    client = FakeAnthropic([_text("done")])
    runner.configure(executor=world.executor, client_factory=lambda: client, model="standard-model")
    runner.ai_access = _Access(["claude-haiku-5-5", "standard-model"])
    run = await runner.run_generic(spec, host_id=HOST, trigger="on_demand", brief="Look.")
    assert run is not None
    assert client.messages.calls[0]["model"] == "claude-haiku-5-5"


async def test_a_retired_model_falls_back_to_the_standard_one_and_says_so(world: World) -> None:  # noqa: F811
    spec = _patcher(model="claude-retired-1")
    runner = world.runner(catalog=_catalog(spec))
    runner.ai_access = _Access(["standard-model"])
    recorded: list[str] = []

    async def record(steward_id: str, message: str, *_a: Any, **_kw: Any) -> None:
        recorded.append(message)

    runner._record_event = record  # type: ignore[method-assign]
    assert runner.model_missing(spec) is True
    assert await runner._model_for(spec, "standard-model") == "standard-model"
    assert any("claude-retired-1 is no longer offered" in m for m in recorded)
    # Without a list (a gateway that lists none) the model is tried as chosen.
    runner.ai_access = _Access(None)
    assert await runner._model_for(spec, "standard-model") == "claude-retired-1"
    assert runner.model_missing(spec) is False
    # A steward without its own model runs on the standard one, nothing asked.
    plain = _patcher()
    assert await runner._model_for(plain, "standard-model") == "standard-model"
    assert runner.model_missing(plain) is False


def test_the_dashboard_reads_the_model_list_or_why_there_is_none(tmp_path, monkeypatch) -> None:
    from starlette.testclient import TestClient

    from test_stewards_api import LEGACY_TOKEN, _app_with_operator, _h

    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test-not-a-real-key")
    monkeypatch.setenv("VESTA_OPERATOR_TOKEN", LEGACY_TOKEN)
    app, pats = _app_with_operator(tmp_path)
    with TestClient(app) as c:
        listed = _Models(["claude-sonnet-5-5"])
        from vesta_server import ai

        monkeypatch.setattr(ai.current(), "client", lambda: listed)
        r = c.get("/api/ai/models", headers=_h(pats["op"]))
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["models"] == [{"id": "claude-sonnet-5-5", "name": "Claude-Sonnet-5-5"}]
        assert body["error"] is None and body["default"]
        # A provider or gateway that lists none: an error, never a guessed list.
        monkeypatch.setattr(ai.current(), "client", lambda: (_ for _ in ()).throw(RuntimeError("no list here")))
        ai.current()._models = None
        failed = c.get("/api/ai/models", headers=_h(pats["op"])).json()
        assert failed["models"] == [] and "no list here" in failed["error"]
        assert c.get("/api/ai/models", headers=_h(pats["kid"])).status_code == 403
