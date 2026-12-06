"""A pre-rename kenny.sqlite becomes vesta.sqlite before anything opens it (ADR-0077)."""

from __future__ import annotations

import sqlite3

from vesta_server import backup
from vesta_server.store import adopt_legacy_db


def test_the_legacy_database_and_its_wal_move_together(tmp_path) -> None:
    for suffix, data in (("", b"main"), ("-wal", b"wal"), ("-shm", b"shm")):
        (tmp_path / f"kenny.sqlite{suffix}").write_bytes(data)
    target = tmp_path / "vesta.sqlite"
    assert adopt_legacy_db(str(target)) is True
    assert target.read_bytes() == b"main"
    assert (tmp_path / "vesta.sqlite-wal").read_bytes() == b"wal"
    assert (tmp_path / "vesta.sqlite-shm").read_bytes() == b"shm"
    assert not list(tmp_path.glob("kenny.sqlite*"))


def test_an_existing_vesta_database_is_never_replaced(tmp_path) -> None:
    (tmp_path / "kenny.sqlite").write_bytes(b"old")
    (tmp_path / "vesta.sqlite").write_bytes(b"new")
    assert adopt_legacy_db(str(tmp_path / "vesta.sqlite")) is False
    assert (tmp_path / "vesta.sqlite").read_bytes() == b"new"
    assert (tmp_path / "kenny.sqlite").read_bytes() == b"old"


def test_an_explicit_other_path_is_left_alone(tmp_path) -> None:
    (tmp_path / "kenny.sqlite").write_bytes(b"old")
    assert adopt_legacy_db(str(tmp_path / "fleet.sqlite")) is False
    assert adopt_legacy_db(str(tmp_path / "kenny.sqlite")) is False
    assert (tmp_path / "kenny.sqlite").exists()


def test_build_app_adopts_before_it_opens_the_database(tmp_path, monkeypatch) -> None:
    """Joined: the server's own start path, not just the helper."""

    legacy = tmp_path / "kenny.sqlite"
    with sqlite3.connect(legacy) as conn:
        conn.execute("CREATE TABLE marker (v TEXT)")
        conn.execute("INSERT INTO marker VALUES ('kept')")
    from vesta_server.main import build_app

    build_app(str(tmp_path / "vesta.sqlite"))
    assert not legacy.exists()
    with sqlite3.connect(tmp_path / "vesta.sqlite") as conn:
        assert conn.execute("SELECT v FROM marker").fetchone() == ("kept",)


def test_backups_under_either_prefix_are_valid_names() -> None:
    backup._validate_name("vesta-backup-20261206T120000Z.sqlite")
    backup._validate_name("kenny-backup-20261206T120000Z.sqlite")
