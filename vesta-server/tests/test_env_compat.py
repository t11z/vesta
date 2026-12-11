"""Pre-rename KENNY_* names keep working as VESTA_*."""

from __future__ import annotations

import logging

import aiosqlite
import pytest

from vesta_server import env_compat
from vesta_server.store import SettingsStore


def test_a_legacy_variable_is_read_under_its_new_name() -> None:
    env = {"KENNY_DB_PATH": "/data/vesta.sqlite"}
    notices = env_compat.adopt_legacy_env(env)
    assert env["VESTA_DB_PATH"] == "/data/vesta.sqlite"
    assert [lvl for lvl, _ in notices] == [logging.WARNING]
    assert "set VESTA_DB_PATH instead" in notices[0][1]


def test_the_new_name_wins_when_both_are_set() -> None:
    env = {"KENNY_PORT": "1", "VESTA_PORT": "2"}
    notices = env_compat.adopt_legacy_env(env)
    assert env["VESTA_PORT"] == "2"
    assert "both set and differ" in notices[0][1]


def test_agreeing_names_and_unrelated_variables_are_left_alone() -> None:
    env = {"KENNY_PORT": "2", "VESTA_PORT": "2", "PATH": "/bin"}
    assert env_compat.adopt_legacy_env(env) == []
    assert env == {"KENNY_PORT": "2", "VESTA_PORT": "2", "PATH": "/bin"}


def test_a_renamed_setting_is_read_under_its_new_key() -> None:
    env = {"VESTA_DISCORD_MAX_TURNS_PER_TICKET": "7"}
    notices = env_compat.adopt_legacy_env(env)
    assert env["VESTA_TICKET_MAX_TURNS"] == "7"
    assert "set VESTA_TICKET_MAX_TURNS instead" in notices[0][1]


def test_the_new_key_wins_over_a_renamed_one() -> None:
    env = {"VESTA_DISCORD_MAX_TURNS_PER_TICKET": "7", "VESTA_TICKET_MAX_TURNS": "9"}
    notices = env_compat.adopt_legacy_env(env)
    assert env["VESTA_TICKET_MAX_TURNS"] == "9"
    assert "both set and differ" in notices[0][1]


def test_the_package_import_already_applied_the_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    """The shim is wired where it runs before any module reads the environment."""

    import importlib

    import vesta_server

    monkeypatch.delenv("VESTA_SERVER_VERSION", raising=False)
    monkeypatch.setenv("KENNY_SERVER_VERSION", "9.9.9")
    importlib.reload(vesta_server)
    try:
        assert vesta_server.__version__ == "9.9.9"
    finally:
        monkeypatch.delenv("VESTA_SERVER_VERSION", raising=False)
        monkeypatch.delenv("KENNY_SERVER_VERSION", raising=False)
        importlib.reload(vesta_server)


async def test_stored_overrides_move_to_their_new_keys(tmp_path) -> None:
    db = str(tmp_path / "s.sqlite")
    async with aiosqlite.connect(db) as conn:
        await conn.executescript(
            "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);"
            "INSERT INTO settings VALUES ('KENNY_CHAT_MODEL', 'old-model', 't0');"
            "INSERT INTO settings VALUES ('KENNY_AI_ENABLED', '0', 't0');"
            "INSERT INTO settings VALUES ('VESTA_AI_ENABLED', '1', 't1');"
        )
        await conn.commit()
    store = SettingsStore(db)
    await store.connect()
    try:
        assert await store.all() == {"VESTA_CHAT_MODEL": "old-model", "VESTA_AI_ENABLED": "1"}
    finally:
        await store.close()
