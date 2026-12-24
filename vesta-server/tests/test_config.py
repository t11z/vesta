"""Runtime settings resolver, store, and live-read wiring (config.py)."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from starlette.testclient import TestClient

from vesta_server import notify
from vesta_server.alerting import AlertEngine
from vesta_server.config import CATALOG, SettingNotWritable, Settings
from vesta_server.main import build_app
from vesta_server.store import SettingsStore


class _MemStore:
    """In-memory stand-in for SettingsStore (resolver unit tests)."""

    def __init__(self, initial: dict[str, str] | None = None) -> None:
        self.data = dict(initial or {})

    async def all(self) -> dict[str, str]:
        return dict(self.data)

    async def set(self, key: str, value: str) -> None:
        self.data[key] = value

    async def delete(self, key: str) -> bool:
        existed = key in self.data
        self.data.pop(key, None)
        return existed


def _settings(env=None, initial=None) -> Settings:
    # apply_hooks disabled so resolver tests never touch global logging state.
    return Settings(_MemStore(initial), env=env or {}, apply_hooks={})


# -- precedence: DB > env > default -------------------------------------------


async def test_default_when_unset() -> None:
    s = _settings()
    value, source = s.effective("VESTA_ALERT_COOLDOWN_SECS")
    assert value == 3600 and source == "default"


async def test_env_overrides_default() -> None:
    s = _settings(env={"VESTA_ALERT_COOLDOWN_SECS": "120"})
    value, source = s.effective("VESTA_ALERT_COOLDOWN_SECS")
    assert value == 120 and source == "env"


async def test_empty_env_is_ignored() -> None:
    # An exported-but-empty var must not shadow the coded default.
    s = _settings(env={"VESTA_ALERT_COOLDOWN_SECS": ""})
    assert s.effective("VESTA_ALERT_COOLDOWN_SECS") == (3600, "default")


async def test_db_overrides_env() -> None:
    s = _settings(env={"VESTA_ALERT_COOLDOWN_SECS": "120"})
    await s.load()
    await s.set("VESTA_ALERT_COOLDOWN_SECS", "999")
    assert s.effective("VESTA_ALERT_COOLDOWN_SECS") == (999, "db")


async def test_reset_falls_back_to_env_then_default() -> None:
    s = _settings(env={"VESTA_ALERT_COOLDOWN_SECS": "120"})
    await s.set("VESTA_ALERT_COOLDOWN_SECS", "999")
    await s.reset("VESTA_ALERT_COOLDOWN_SECS")
    assert s.effective("VESTA_ALERT_COOLDOWN_SECS") == (120, "env")  # env still there
    s2 = _settings()
    await s2.set("VESTA_DIGEST_HOUR", "5")
    await s2.reset("VESTA_DIGEST_HOUR")
    assert s2.effective("VESTA_DIGEST_HOUR") == (8, "default")


async def test_get_after_set_is_synchronous() -> None:
    s = _settings()
    await s.set("VESTA_CHAT_MODEL", "claude-opus-4-8")
    # No reload / re-query: the in-memory map is authoritative immediately.
    assert s.get("VESTA_CHAT_MODEL") == "claude-opus-4-8"


# -- typed parsing -------------------------------------------------------------


async def test_typed_parsing() -> None:
    s = _settings(env={
        "VESTA_DIGEST_ENABLED": "0",
        "VESTA_DIGEST_HOUR": "9",
        "VESTA_ALERT_INITIAL_DELAY": "2.5",
        "VESTA_CHAT_MODEL": "m",
    })
    assert s.get("VESTA_DIGEST_ENABLED") is False
    assert s.get("VESTA_DIGEST_HOUR") == 9
    assert s.get("VESTA_ALERT_INITIAL_DELAY") == 2.5
    assert s.get("VESTA_CHAT_MODEL") == "m"


async def test_invalid_env_value_falls_back_to_default() -> None:
    # A garbage env value must not raise on the read path; it falls back.
    s = _settings(env={"VESTA_DIGEST_HOUR": "not-a-number"})
    assert s.get("VESTA_DIGEST_HOUR") == 8


# -- validation on write -------------------------------------------------------


async def test_validate_rejects_bad_values() -> None:
    s = _settings()
    with pytest.raises(ValueError):
        await s.set("VESTA_DIGEST_HOUR", "99")  # > max 23
    with pytest.raises(ValueError):
        await s.set("VESTA_DIGEST_HOUR", "abc")  # not an int
    with pytest.raises(ValueError):
        await s.set("VESTA_DIGEST_DAY", "funday")  # not a choice
    # nothing persisted
    assert s._store.data == {}


async def test_env_only_write_rejected() -> None:
    s = _settings()
    with pytest.raises(SettingNotWritable):
        await s.set("VESTA_OPERATOR_TOKEN", "hunter2")
    with pytest.raises(SettingNotWritable):
        await s.reset("VESTA_HOST")


# -- describe (API serialisation) ---------------------------------------------


async def test_describe_masks_secrets_and_groups() -> None:
    s = _settings(env={"VESTA_NTFY_TOKEN": "s3cret"})
    groups = s.describe()
    names = [g["name"] for g in groups]
    assert "Alerts & notifications" in names
    flat = {row["key"]: row for g in groups for row in g["settings"]}
    tok = flat["VESTA_NTFY_TOKEN"]
    assert tok["value"] is None and tok["is_set"] is True and tok["sensitive"] is True
    # a non-secret live setting exposes its value + source
    cd = flat["VESTA_ALERT_COOLDOWN_SECS"]
    assert cd["value"] == 3600 and cd["source"] == "default" and cd["lifecycle"] == "live"


async def test_describe_lists_only_what_the_dashboard_can_change() -> None:
    """Nothing the Admin page renders is read-only: env-only keys stay out."""

    s = _settings(env={"VESTA_OPERATOR_TOKEN": "s3cret", "VESTA_HOST": "0.0.0.0"})
    rows = [row for g in s.describe() for row in g["settings"]]
    assert rows and all(row["editable"] is True for row in rows)
    listed = {row["key"] for row in rows}
    assert listed == {key for key, spec in CATALOG.items() if spec.writable}
    assert "VESTA_OPERATOR_TOKEN" not in listed and "VESTA_HOST" not in listed


def test_catalog_groups_are_declared() -> None:
    from vesta_server.config import ENV_GROUP, GROUP_ORDER
    for spec in CATALOG.values():
        if spec.writable:
            assert spec.group in GROUP_ORDER, f"{spec.key} in undeclared group {spec.group}"
        else:
            assert spec.group == ENV_GROUP, f"env-only {spec.key} in UI group {spec.group}"


async def test_load_drops_a_stored_override_for_an_env_only_key() -> None:
    """A key demoted to env-only must not keep a stored value nobody can see."""

    store = _MemStore()
    await store.set("VESTA_ALERT_INTERVAL_SECS", "5")
    await store.set("VESTA_ALERT_COOLDOWN_SECS", "120")
    s = Settings(store, env={}, apply_hooks={})
    await s.load()
    assert s.get("VESTA_ALERT_INTERVAL_SECS") == 60
    assert s.get("VESTA_ALERT_COOLDOWN_SECS") == 120
    assert await store.all() == {"VESTA_ALERT_COOLDOWN_SECS": "120"}


async def test_load_moves_a_stored_override_to_the_renamed_key() -> None:
    from vesta_server.env_compat import RENAMED

    old, new = "VESTA_DISCORD_MAX_TURNS_PER_TICKET", "VESTA_TICKET_MAX_TURNS"
    assert RENAMED[old] == new
    store = _MemStore({old: "7"})
    s = Settings(store, env={}, apply_hooks={})
    await s.load()
    assert s.get(new) == 7
    assert await store.all() == {new: "7"}


async def test_load_keeps_the_new_keys_own_override_over_a_renamed_one() -> None:
    store = _MemStore({"VESTA_DISCORD_MAX_TURNS_PER_TICKET": "7", "VESTA_TICKET_MAX_TURNS": "9"})
    s = Settings(store, env={}, apply_hooks={})
    await s.load()
    assert s.get("VESTA_TICKET_MAX_TURNS") == 9
    assert await store.all() == {"VESTA_TICKET_MAX_TURNS": "9"}


def test_every_renamed_setting_points_at_a_catalogued_key() -> None:
    from vesta_server.env_compat import RENAMED

    for old, new in RENAMED.items():
        assert new in CATALOG, new
        assert old not in CATALOG, old


async def test_load_drops_a_stored_override_for_a_retired_key() -> None:
    store = _MemStore({"VESTA_DISCORD_GUILD_IDS": "g1", "VESTA_ALERT_COOLDOWN_SECS": "120"})
    s = Settings(store, env={}, apply_hooks={})
    await s.load()
    assert await store.all() == {"VESTA_ALERT_COOLDOWN_SECS": "120"}


def test_describe_carries_a_slug_per_group() -> None:
    # The dashboard sidebar routes on this slug (#/settings/{slug}); a group
    # rename that silently changes it would break every bookmark and the
    # settings screenshot targets, so the exact mapping is pinned here.
    s = _settings()
    slugs = {g["name"]: g["slug"] for g in s.describe()}
    assert slugs == {
        "Alerts & notifications": "alerts-notifications",
        "AI": "ai",
        "Tickets": "tickets",
        "Backup": "backup",
        "Updates": "updates",
        "Web filter": "web-filter",
        "Shell policy": "shell-policy",
        "System": "system",
    }
    assert len(slugs) == len(set(slugs.values())), "group slugs must be unique"


def test_group_slug_is_stable_and_unique() -> None:
    from vesta_server.config import GROUP_ORDER, group_slug

    slugs = [group_slug(g) for g in GROUP_ORDER]
    assert len(slugs) == len(set(slugs))
    assert all(slug and " " not in slug for slug in slugs)


# -- catalog gaps: env vars the server reads but the old catalog didn't list --


def test_alert_push_channels_are_writable_and_sensitive() -> None:
    # notify.NotifierProvider resolves these through Settings on every dispatch,
    # so they are genuinely live -- the catalog may advertise them
    # as editable. Sensitive is the orthogonal axis and must not move with it:
    # an ntfy topic URL and a webhook URL are bearer-equivalent, so the value
    # is stored but never serialised back out.
    for key in notify.CHANNEL_KEYS:
        spec = CATALOG[key]
        assert spec.lifecycle == "live", key
        assert spec.writable is True, key
        assert spec.sensitive is True, key
        # A masked row's editor starts blank only for type "secret"; a
        # sensitive "str" would prefill the console's draft with the literal
        # mask text ("set"/"not set") and save that as the channel URL.
        assert spec.type == "secret", key
    for key in notify.CHANNEL_KEYS:
        assert CATALOG[key].group == "Alerts & notifications"


def test_channel_keys_match_the_catalog() -> None:
    """The provider's key list and the catalog cannot drift apart.

    ``notify.CHANNEL_KEYS`` decides what is *read* per dispatch; the catalog
    decides what is *writable* in Admin. A key in one and not the other is
    either a dead control or a channel nobody can configure.
    """

    assert set(notify.CHANNEL_KEYS) <= set(CATALOG)
    assert len(set(notify.CHANNEL_KEYS)) == len(notify.CHANNEL_KEYS)


async def test_a_channel_secret_is_never_serialised_back(tmp_path) -> None:
    """Writable does not mean readable: describe() still reports set/not set."""

    s = _settings()
    await s.set("VESTA_WEBHOOK_URL", "https://hook.example/very-secret")
    flat = {row["key"]: row for g in s.describe() for row in g["settings"]}
    row = flat["VESTA_WEBHOOK_URL"]
    assert row["editable"] is True and row["source"] == "db"
    assert row["value"] is None and row["is_set"] is True
    assert row["default"] is None
    assert "very-secret" not in str(s.describe())
    assert s.describe_one("VESTA_WEBHOOK_URL")["value"] is None


def test_oauth_ttls_are_in_catalog_with_matching_defaults() -> None:
    # oauth.py's _access_ttl()/_refresh_ttl() fall back to module constants
    # that never flow through Settings; the catalog's coded default must match
    # them exactly or the catalog would document a default the server does not
    # use.
    from vesta_server.oauth import _DEFAULT_ACCESS_TTL_SECS, _DEFAULT_REFRESH_TTL_SECS

    access = CATALOG["VESTA_OAUTH_ACCESS_TTL_SECS"]
    refresh = CATALOG["VESTA_OAUTH_REFRESH_TTL_SECS"]
    assert access.group == refresh.group == "Environment"
    assert access.lifecycle == refresh.lifecycle == "env_only"
    assert access.parse(access.default_raw) == _DEFAULT_ACCESS_TTL_SECS
    assert refresh.parse(refresh.default_raw) == _DEFAULT_REFRESH_TTL_SECS


def test_sqlite_busy_timeout_is_env_only_and_matches_coded_default() -> None:
    # store._BUSY_TIMEOUT_MS is read once from os.environ at import time
    # -- it cannot be changed live, and the catalog's coded default
    # must match it or the catalog would document a default the server does not use.
    from vesta_server.store import _BUSY_TIMEOUT_MS

    spec = CATALOG["VESTA_SQLITE_BUSY_TIMEOUT_MS"]
    assert spec.lifecycle == "env_only"
    assert spec.parse(spec.default_raw) == _BUSY_TIMEOUT_MS


def test_telemetry_retention_is_live_and_matches_coded_default() -> None:
    # store.TELEMETRY_RETENTION_DAYS is TelemetryStore's fallback when no live
    # setting value is resolved; the catalog default must match it or an
    # operator who never touches the setting would be shown the wrong
    # effective value. Deliberately its own constant, not store.RETENTION_DAYS
    # (which EventStore/WebFilterStore still default to) -- so this assertion
    # cannot be satisfied by a change that silently moves their retention too.
    from vesta_server.store import TELEMETRY_RETENTION_DAYS

    spec = CATALOG["VESTA_TELEMETRY_RETENTION_DAYS"]
    assert spec.lifecycle == "live"
    assert spec.min == 1
    assert spec.parse(spec.default_raw) == TELEMETRY_RETENTION_DAYS


# -- SettingsStore persistence -------------------------------------------------


async def test_settings_store_roundtrip(tmp_path) -> None:
    db = str(tmp_path / "settings.sqlite")
    store = SettingsStore(db)
    await store.connect()
    try:
        await store.set("VESTA_CHAT_MODEL", "claude-opus-4-8")
        await store.set("VESTA_CHAT_MODEL", "claude-sonnet-5")  # upsert
        await store.set("VESTA_LOG_LEVEL", "DEBUG")
        assert await store.all() == {
            "VESTA_CHAT_MODEL": "claude-sonnet-5",
            "VESTA_LOG_LEVEL": "DEBUG",
        }
        assert await store.delete("VESTA_LOG_LEVEL") is True
        assert await store.delete("VESTA_LOG_LEVEL") is False
    finally:
        await store.close()

    # survives close + reopen
    store2 = SettingsStore(db)
    await store2.connect()
    try:
        assert await store2.all() == {"VESTA_CHAT_MODEL": "claude-sonnet-5"}
    finally:
        await store2.close()


async def test_settings_load_restores_overrides(tmp_path) -> None:
    db = str(tmp_path / "load.sqlite")
    store = SettingsStore(db)
    await store.connect()
    try:
        await store.set("VESTA_ALERT_COOLDOWN_SECS", "42")
        settings = Settings(store, apply_hooks={})
        await settings.load()
        assert settings.effective("VESTA_ALERT_COOLDOWN_SECS") == (42, "db")
    finally:
        await store.close()


# -- AlertEngine reads settings live ------------------------------------------


async def test_alert_engine_reads_cooldown_live() -> None:
    from datetime import datetime, timedelta, timezone

    settings = _settings()
    engine = AlertEngine(
        store=None, alert_state=None, event_store=None, registry=None,
        notifiers=[], settings=settings,
    )
    assert engine._cooldown == timedelta(seconds=3600)
    await settings.set("VESTA_ALERT_COOLDOWN_SECS", "10")
    # No reconstruction: the property reflects the new value immediately.
    assert engine._cooldown == timedelta(seconds=10)

    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    recent = {"last_notified_at": (now - timedelta(seconds=30)).isoformat()}
    # 30s since last notify: still suppressed under the old 3600s window...
    settings._overrides["VESTA_ALERT_COOLDOWN_SECS"] = "3600"
    assert engine._cooldown_passed(recent, now) is False
    # ...but a live drop to 5s lets it through.
    settings._overrides["VESTA_ALERT_COOLDOWN_SECS"] = "5"
    assert engine._cooldown_passed(recent, now) is True


# -- durations stay inside what a date can express ----------------------------


def _duration_keys() -> list[str]:
    return [
        key
        for key, spec in CATALOG.items()
        if spec.writable and spec.type == "int" and key.endswith(("_SECS", "_DAYS"))
    ]


@pytest.mark.parametrize("key", _duration_keys())
async def test_every_writable_duration_is_bounded(key) -> None:
    """Consumers do ``now - timedelta(...)``; an unbounded value raises there."""

    s = _settings()
    with pytest.raises(ValueError):
        await s.set(key, "9" * 30)
    unit = "seconds" if key.endswith("_SECS") else "days"
    datetime.now(timezone.utc) - timedelta(**{unit: CATALOG[key].max})


async def test_an_oversized_stored_or_env_value_reads_as_the_bound() -> None:
    """Not as the default: 30 days would delete data meant to be kept forever."""

    key = "VESTA_TELEMETRY_RETENTION_DAYS"
    stored = _settings(initial={key: "999999"})
    await stored.load()
    assert stored.get(key) == CATALOG[key].max
    assert _settings(env={key: "999999"}).get(key) == CATALOG[key].max


async def test_server_boots_with_an_oversized_stored_retention(tmp_path) -> None:
    db_path = str(tmp_path / "boot.sqlite")
    store = SettingsStore(db_path)
    await store.connect()
    await store.set("VESTA_TELEMETRY_RETENTION_DAYS", "999999")
    await store.set("VESTA_TICKET_STALL_NUDGE_SECS", "9" * 30)
    await store.close()

    def boot() -> int:
        app = build_app(db_path=db_path)
        with TestClient(app) as c:
            headers = {"Authorization": f"Bearer {app.state.operator_token}"}
            return c.get("/api/today", headers=headers).status_code

    assert await asyncio.to_thread(boot) == 200
