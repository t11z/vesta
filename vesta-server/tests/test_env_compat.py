"""Renamed variables are read under their new name; KENNY_* is not read at all."""

from __future__ import annotations

import os

import aiosqlite
import pytest

from vesta_server import env_compat
from vesta_server.store import SettingsStore


def test_a_renamed_setting_is_read_under_its_new_key() -> None:
    env = {"VESTA_DISCORD_MAX_TURNS_PER_TICKET": "7"}
    notices = env_compat.adopt_renamed_env(env)
    assert env["VESTA_TICKET_MAX_TURNS"] == "7"
    assert "set VESTA_TICKET_MAX_TURNS instead" in notices[0][1]


def test_the_new_key_wins_over_a_renamed_one() -> None:
    env = {"VESTA_DISCORD_MAX_TURNS_PER_TICKET": "7", "VESTA_TICKET_MAX_TURNS": "9"}
    notices = env_compat.adopt_renamed_env(env)
    assert env["VESTA_TICKET_MAX_TURNS"] == "9"
    assert "both set and differ" in notices[0][1]


def test_a_kenny_variable_is_not_read() -> None:
    env = {"KENNY_PORT": "1", "PATH": "/bin"}
    assert env_compat.adopt_renamed_env(env) == []
    assert env == {"KENNY_PORT": "1", "PATH": "/bin"}


def test_the_package_import_adopts_renamed_names_only(monkeypatch: pytest.MonkeyPatch) -> None:
    """The shim runs before any module reads the environment, and ignores KENNY_*."""

    import importlib

    import vesta_server

    for key in ("VESTA_SERVER_VERSION", "VESTA_TICKET_MAX_TURNS"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("KENNY_SERVER_VERSION", "9.9.9")
    monkeypatch.setenv("VESTA_DISCORD_MAX_TURNS_PER_TICKET", "7")
    importlib.reload(vesta_server)
    try:
        assert vesta_server.__version__ != "9.9.9"
        assert os.environ["VESTA_TICKET_MAX_TURNS"] == "7"
    finally:
        monkeypatch.delenv("KENNY_SERVER_VERSION", raising=False)
        monkeypatch.delenv("VESTA_DISCORD_MAX_TURNS_PER_TICKET", raising=False)
        monkeypatch.delenv("VESTA_TICKET_MAX_TURNS", raising=False)
        importlib.reload(vesta_server)


def test_the_server_refuses_to_start_with_a_kenny_variable(monkeypatch: pytest.MonkeyPatch) -> None:
    """``vesta-server`` stops before serving and names every variable to rename."""

    import uvicorn

    from vesta_server import main

    def _never(*_a, **_kw):  # pragma: no cover - reaching it is the failure
        raise AssertionError("served despite a KENNY_* variable")

    monkeypatch.setattr(uvicorn, "run", _never)
    monkeypatch.setenv("KENNY_PORT", "8000")
    monkeypatch.setenv("KENNY_OPERATOR_TOKEN", "t")
    with pytest.raises(SystemExit) as exc:
        main.run()
    message = str(exc.value)
    assert "KENNY_OPERATOR_TOKEN -> VESTA_OPERATOR_TOKEN" in message
    assert "KENNY_PORT -> VESTA_PORT" in message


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
