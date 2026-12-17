"""No store write may leave a transaction open on its connection.

Every store holds its own aiosqlite connection to the one SQLite file. A write
that raises -- or is cancelled -- between ``execute()`` and ``commit()`` leaves
an implicit transaction open, and that transaction keeps SQLite's single WAL
writer slot: every other store's writes then fail with "database is locked"
until the stuck connection commits again. :func:`vesta_server.store.writes`
rolls such a transaction back. These tests join two real stores on one file
(the seam where the failure shows up), and check statically that every method
that commits is guarded.
"""

from __future__ import annotations

import ast
import asyncio
import pathlib
import sqlite3
import threading
from datetime import datetime, timezone

import pytest

import vesta_server
from vesta_server.store import EventStore, TelemetryStore, _configure_connection, writes

_PACKAGE = pathlib.Path(vesta_server.__file__).parent

#: Functions that commit but own a short-lived connection they close in
#: ``finally`` -- closing a connection ends its transaction, so no guard is due.
_OWN_CONNECTION = {("backup.py", "_scrub_excluded_settings")}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


async def _short_busy_timeout(*stores: object) -> None:
    # The production 20 s busy_timeout would make the failing case wait 20 s.
    for store in stores:
        async with store._db.execute("PRAGMA busy_timeout=200"):  # type: ignore[attr-defined]
            pass


async def _two_stores(tmp_path: pathlib.Path) -> tuple[EventStore, TelemetryStore]:
    path = str(tmp_path / "vesta.sqlite")
    events, telemetry = EventStore(path), TelemetryStore(path)
    await events.connect()
    await telemetry.connect()
    await _short_busy_timeout(events, telemetry)
    return events, telemetry


async def _log(events: EventStore) -> None:
    await events.insert_log(source="server", at=_now(), level="info", message="x")


async def test_failed_write_does_not_lock_out_other_stores(tmp_path) -> None:
    events, telemetry = await _two_stores(tmp_path)
    try:

        async def failing_commit() -> None:
            raise sqlite3.OperationalError("disk I/O error")

        events._db.commit = failing_commit  # type: ignore[method-assign]
        with pytest.raises(sqlite3.OperationalError):
            await _log(events)
        assert not events._db.in_transaction
        # The joined half: another store's write still gets the writer slot.
        await telemetry.insert("pc-03", _now(), {"cpu": {}})
        assert (await telemetry.latest("pc-03")) is not None
    finally:
        await events.close()
        await telemetry.close()


async def test_cancelled_write_does_not_lock_out_other_stores(tmp_path) -> None:
    events, telemetry = await _two_stores(tmp_path)
    try:
        reached_commit = asyncio.Event()

        async def hanging_commit() -> None:
            reached_commit.set()
            await asyncio.Event().wait()

        events._db.commit = hanging_commit  # type: ignore[method-assign]
        task = asyncio.create_task(_log(events))
        await asyncio.wait_for(reached_commit.wait(), 5)
        assert events._db.in_transaction  # the INSERT ran; its transaction is open
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert not events._db.in_transaction
        await telemetry.insert("pc-03", _now(), {"cpu": {}})
    finally:
        await events.close()
        await telemetry.close()


async def test_write_cancelled_before_its_statement_ran_does_not_lock_out_other_stores(
    tmp_path,
) -> None:
    """Cancelled while its INSERT is still queued on aiosqlite's worker thread.

    At the moment of cancellation the INSERT has not run, so the connection
    reports no open transaction; the worker runs it afterwards regardless. The
    guard must still end the transaction that INSERT opens.
    """

    events, telemetry = await _two_stores(tmp_path)
    gate = threading.Event()
    try:
        # Occupy the worker so the guarded write's INSERT queues behind it.
        blocker = asyncio.ensure_future(events._db._execute(gate.wait, 5))
        task = asyncio.create_task(_log(events))
        for _ in range(20):
            await asyncio.sleep(0)
        assert not task.done()
        assert not events._db.in_transaction  # the INSERT has not run yet
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        gate.set()
        await blocker
        # Drain the worker queue: the INSERT, then whatever the guard queued.
        await events._db._execute(lambda: None)
        assert not events._db.in_transaction
        await telemetry.insert("pc-03", _now(), {"cpu": {}})
    finally:
        gate.set()
        await events.close()
        await telemetry.close()


async def test_unguarded_failed_write_does_lock_out_other_stores(tmp_path) -> None:
    """Control: without the guard the same failure produces the reported error.

    Proves the two tests above exercise the real failure rather than passing
    because the stuck transaction never formed.
    """

    events, telemetry = await _two_stores(tmp_path)
    try:

        async def failing_commit() -> None:
            raise sqlite3.OperationalError("disk I/O error")

        events._db.commit = failing_commit  # type: ignore[method-assign]
        unguarded = EventStore.insert_log.__wrapped__  # type: ignore[attr-defined]
        with pytest.raises(sqlite3.OperationalError):
            await unguarded(events, source="server", at=_now(), level="info", message="x")
        assert events._db.in_transaction
        with pytest.raises(sqlite3.OperationalError, match="database is locked"):
            await telemetry.insert("pc-03", _now(), {"cpu": {}})
        await events._db.rollback()
    finally:
        await events.close()
        await telemetry.close()


class _Nested:
    """Two guarded writes on one connection, the inner one called by the outer."""

    def __init__(self, path: str) -> None:
        self.path = path
        self._db = None

    async def connect(self) -> None:
        import aiosqlite

        self._db = await aiosqlite.connect(self.path)
        await _configure_connection(self._db)
        await self._db.execute("CREATE TABLE t (v TEXT)")
        await self._db.commit()

    @writes
    async def inner(self) -> None:
        await self._db.execute("INSERT INTO t VALUES ('inner')")
        raise ValueError("inner failed")

    @writes
    async def outer(self) -> None:
        await self._db.execute("INSERT INTO t VALUES ('outer')")
        try:
            await self.inner()
        except ValueError:
            pass
        await self._db.commit()


async def test_inner_guard_leaves_the_callers_transaction_alone(tmp_path) -> None:
    store = _Nested(str(tmp_path / "nested.sqlite"))
    await store.connect()
    try:
        await store.outer()
        async with store._db.execute("SELECT v FROM t ORDER BY v") as cur:
            rows = [r[0] for r in await cur.fetchall()]
        assert rows == ["inner", "outer"]
    finally:
        await store._db.close()


def _commits(node: ast.AST) -> bool:
    return any(isinstance(n, ast.Attribute) and n.attr == "commit" for n in ast.walk(node))


def _is_guarded(fn: ast.AsyncFunctionDef) -> bool:
    # A module-level helper handed a connection guards inline instead.
    if any(isinstance(n, ast.Name) and n.id == "_end_open_transaction" for n in ast.walk(fn)):
        return True
    for d in fn.decorator_list:
        target = d.func if isinstance(d, ast.Call) else d
        if (isinstance(target, ast.Name) and target.id == "writes") or (
            isinstance(target, ast.Attribute) and target.attr == "writes"
        ):
            return True
    return False


def test_every_committing_function_is_guarded() -> None:
    unguarded = []
    for path in sorted(_PACKAGE.rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for fn in ast.walk(tree):
            if not isinstance(fn, ast.AsyncFunctionDef) or not _commits(fn):
                continue
            rel = path.relative_to(_PACKAGE).as_posix()
            if (rel, fn.name) in _OWN_CONNECTION or _is_guarded(fn):
                continue
            unguarded.append(f"{rel}:{fn.lineno} {fn.name}")
    assert not unguarded, (
        "these functions commit without @writes, so a failure between execute() "
        "and commit() leaves the writer lock held:\n" + "\n".join(unguarded)
    )


class _Shared:
    """One connection shared by concurrent callers, as every store's is."""

    def __init__(self, path: str) -> None:
        self.path = path
        self._db = None
        self.gate = asyncio.Event()
        self.in_txn = asyncio.Event()

    async def connect(self) -> None:
        import aiosqlite

        self._db = await aiosqlite.connect(self.path)
        await _configure_connection(self._db)
        await self._db.execute("CREATE TABLE t (v TEXT)")
        await self._db.commit()

    @writes
    async def slow_write(self) -> None:
        await self._db.execute("INSERT INTO t VALUES ('slow')")
        self.in_txn.set()
        await self.gate.wait()
        await self._db.commit()

    @writes
    async def quick(self) -> None:
        async with self._db.execute("SELECT 1"):
            pass
        if False:  # pragma: no cover - a commit path, as in KeyStore.verify_signature
            await self._db.commit()


async def test_guard_never_ends_another_tasks_transaction(tmp_path) -> None:
    store = _Shared(str(tmp_path / "shared.sqlite"))
    await store.connect()
    try:
        slow = asyncio.create_task(store.slow_write())
        await asyncio.wait_for(store.in_txn.wait(), 5)
        quick = asyncio.create_task(store.quick())
        await asyncio.sleep(0.05)
        assert not quick.done()  # waits for the writer instead of judging its transaction
        store.gate.set()
        await asyncio.wait_for(asyncio.gather(slow, quick), 5)
        async with store._db.execute("SELECT v FROM t") as cur:
            assert [r[0] for r in await cur.fetchall()] == ["slow"]
    finally:
        await store._db.close()
