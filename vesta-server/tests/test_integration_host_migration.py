"""Real host migration from the kenny layout to the vesta layout (ADR-0077), no mocks.

Installs a released pre-rename agent (``VESTA_OLD_AGENT_BIN``, e.g. the v2.8.0
``kenny-agent`` asset) as the ``kenny-agent`` service against the real server, swaps the
installed binary for the freshly built one (``VESTA_AGENT_BIN``) exactly as the
self-updater's finish step does (stop, replace in place, start), and checks both outcomes:

* **migration** — the server accepts the new ``vesta-agent`` service, which then removes
  the ``kenny-agent`` service and the old directories;
* **rollback** — the server is down while the new service starts, so it is never
  accepted; after the deadline the watchdog removes the vesta layout, leaves the failure
  marker and restarts ``kenny-agent``, which reconnects once the server is back.

It installs real services and writes to system directories, so it runs only when
``VESTA_E2E_MIGRATION=1`` (CI on a disposable runner: Linux as a user with password-less
sudo, Windows as an administrator).
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import socket
import subprocess
import sys
import time
from pathlib import Path

import pytest
import uvicorn

from vesta_server.main import build_app

WINDOWS = sys.platform == "win32"
DEADLINE_S = 30
AGENT_ID = "dev"  # the registry's built-in dev agent, authenticated by its legacy token
TOKEN = "dev-token"

pytestmark = pytest.mark.skipif(
    os.environ.get("VESTA_E2E_MIGRATION") != "1",
    reason="installs real services; set VESTA_E2E_MIGRATION=1 on a disposable host",
)


def _program_files() -> Path:
    return Path(os.environ.get("ProgramFiles", r"C:\Program Files"))


def _program_data() -> Path:
    return Path(os.environ.get("ProgramData", r"C:\ProgramData"))


def _dirs(product: str) -> list[Path]:
    if WINDOWS:
        return [_program_files() / product, _program_data() / product]
    return [Path(f"/opt/{product}"), Path(f"/etc/{product}"), Path(f"/var/lib/{product}"),
            Path(f"/var/log/{product}")]


def _state_dir(product: str) -> Path:
    return _program_data() / product if WINDOWS else Path(f"/var/lib/{product}")


def _legacy_exe() -> Path:
    if WINDOWS:
        return _program_files() / "kenny" / "kenny-agent.exe"
    return Path("/opt/kenny/kenny-agent")


def _run(cmd: list[str], check: bool = True) -> subprocess.CompletedProcess[str]:
    full = cmd if WINDOWS else ["sudo", "-n", *cmd]
    return subprocess.run(full, capture_output=True, text=True, check=check)


def _read_root(path: Path) -> str | None:
    r = _run(["cmd", "/c", "type", str(path)] if WINDOWS else ["cat", str(path)], check=False)
    return r.stdout if r.returncode == 0 else None


def _exists(path: Path) -> bool:
    if WINDOWS:
        return path.exists()
    return _run(["test", "-e", str(path)], check=False).returncode == 0


def _service_running(name: str) -> bool:
    if WINDOWS:
        r = _run(["sc.exe", "query", name], check=False)
        return r.returncode == 0 and "RUNNING" in r.stdout
    return _run(["systemctl", "is-active", "--quiet", f"{name}.service"], check=False).returncode == 0


def _service_exists(name: str) -> bool:
    if WINDOWS:
        return _run(["sc.exe", "query", name], check=False).returncode == 0
    return _exists(Path(f"/etc/systemd/system/{name}.service"))


def _remove_service(name: str) -> None:
    if WINDOWS:
        _run(["sc.exe", "stop", name], check=False)
        time.sleep(2)
        _run(["sc.exe", "delete", name], check=False)
    else:
        _run(["systemctl", "disable", "--now", f"{name}.service"], check=False)
        _run(["rm", "-rf", f"/etc/systemd/system/{name}.service",
              f"/etc/systemd/system/{name}.service.d"], check=False)
        _run(["systemctl", "daemon-reload"], check=False)


def _clean_host() -> None:
    for name in ("vesta-agent", "kenny-agent"):
        _remove_service(name)
    if WINDOWS:
        subprocess.run(["taskkill", "/F", "/IM", "vesta-agent.exe"], capture_output=True)
        subprocess.run(["taskkill", "/F", "/IM", "kenny-agent.exe"], capture_output=True)
        for value in ("vesta-agent-tray", "kenny-agent-tray"):
            _run(["reg", "delete", r"HKLM\Software\Microsoft\Windows\CurrentVersion\Run",
                  "/v", value, "/f"], check=False)
        for d in _dirs("vesta") + _dirs("kenny"):
            shutil.rmtree(d, ignore_errors=True)
    else:
        _run(["rm", "-rf", *map(str, _dirs("vesta") + _dirs("kenny"))], check=False)


def _diagnostics() -> str:
    if WINDOWS:
        out = []
        for product in ("kenny", "vesta"):
            logs = _program_data() / product / "logs"
            for f in sorted(logs.glob("*"))[-2:] if logs.is_dir() else []:
                out.append(f"--- {f}\n{f.read_text(errors='replace')[-4000:]}")
        return "\n".join(out)
    r = _run(["journalctl", "--no-pager", "-n", "200", "-u", "kenny-agent", "-u", "vesta-agent",
              "-u", "vesta-agent-migrate-watch*"], check=False)
    return r.stdout[-8000:]


def _free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class _Server:
    def __init__(self, app, port: int) -> None:
        self.server = uvicorn.Server(
            uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
        )
        self._task: asyncio.Task | None = None

    async def __aenter__(self) -> "_Server":
        self._task = asyncio.create_task(self.server.serve())
        while not self.server.started:
            await asyncio.sleep(0.02)
        return self

    async def __aexit__(self, *exc) -> None:
        self.server.should_exit = True
        if self._task is not None:
            await self._task


def _binaries() -> tuple[Path, Path]:
    old = os.environ.get("VESTA_OLD_AGENT_BIN")
    new = os.environ.get("VESTA_AGENT_BIN")
    if not old or not new or not Path(old).exists() or not Path(new).exists():
        pytest.fail("VESTA_OLD_AGENT_BIN and VESTA_AGENT_BIN must name existing agent binaries")
    return Path(old), Path(new)


def _install_legacy(old: Path, port: int) -> None:
    exe = _legacy_exe()
    if WINDOWS:
        exe.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(old, exe)
    else:
        _run(["mkdir", "-p", str(exe.parent)])
        _run(["install", "-m", "0755", str(old), str(exe)])
    cmd = [str(exe), "install", "--server", f"ws://127.0.0.1:{port}/agent/ws",
           "--agent-id", AGENT_ID, "--token", TOKEN, "--telemetry-interval-secs", "3600"]
    # No pipes: on Windows `install` also starts the tray, which would inherit them and
    # keep them open long after `install` returned.
    subprocess.run(
        cmd if WINDOWS else ["sudo", "-n", *cmd],
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        check=True, timeout=120,
    )


def _set_deadline() -> None:
    """Give the legacy service a short migration deadline through its environment."""
    if WINDOWS:
        _run(["reg", "add", r"HKLM\SYSTEM\CurrentControlSet\Services\kenny-agent", "/v",
              "Environment", "/t", "REG_MULTI_SZ", "/d", f"VESTA_MIGRATION_DEADLINE_SECS={DEADLINE_S}",
              "/f"])
    else:
        dropin = "/etc/systemd/system/kenny-agent.service.d"
        _run(["mkdir", "-p", dropin])
        subprocess.run(
            ["sudo", "-n", "tee", f"{dropin}/deadline.conf"],
            input=f"[Service]\nEnvironment=VESTA_MIGRATION_DEADLINE_SECS={DEADLINE_S}\n",
            text=True, capture_output=True, check=True,
        )
        _run(["systemctl", "daemon-reload"])


def _swap_in(new: Path) -> None:
    """What the self-updater's finish step does: stop, replace the binary in place, start."""
    exe = _legacy_exe()
    if WINDOWS:
        _run(["sc.exe", "stop", "kenny-agent"], check=False)
        for _ in range(60):
            if not _service_running("kenny-agent"):
                break
            time.sleep(0.5)
        subprocess.run(["taskkill", "/F", "/IM", "kenny-agent.exe"], capture_output=True)
        time.sleep(1)
        shutil.copy2(new, exe)
        _run(["sc.exe", "start", "kenny-agent"])
    else:
        _run(["install", "-m", "0755", str(new), f"{exe}.new"])
        _run(["mv", "-f", f"{exe}.new", str(exe)])
        _run(["systemctl", "restart", "kenny-agent.service"])


async def _wait(predicate, timeout_s: float, what: str) -> None:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if await asyncio.to_thread(predicate):
            return
        await asyncio.sleep(1)
    raise AssertionError(f"timed out waiting for {what}\n{_diagnostics()}")


def _online(app) -> bool:
    agent = app.state.registry.get(AGENT_ID)
    return agent is not None and agent.online


def _record() -> dict | None:
    text = _read_root(_state_dir("vesta") / "migration.json")
    return json.loads(text) if text else None


@pytest.fixture
def clean_host():
    _clean_host()
    yield
    _clean_host()


@pytest.mark.asyncio
@pytest.mark.timeout(420)
async def test_legacy_host_moves_to_the_vesta_layout(tmp_path, clean_host) -> None:
    old, new = _binaries()
    port = _free_port()
    app = build_app(db_path=str(tmp_path / "migration.sqlite"))

    async with _Server(app, port):
        await asyncio.to_thread(_install_legacy, old, port)
        await _wait(lambda: _online(app), 120, "the legacy agent to connect")

        await asyncio.to_thread(_swap_in, new)

        await _wait(
            lambda: (_record() or {}).get("status") == "done",
            240,
            "the migration record to reach done",
        )
        await _wait(lambda: _online(app), 60, "the vesta-agent service to be online")

    assert _service_running("vesta-agent"), _diagnostics()
    assert not _service_exists("kenny-agent"), _diagnostics()
    for d in _dirs("kenny"):
        assert not _exists(d), f"{d} still exists\n{_diagnostics()}"
    config = (
        _program_files() / "vesta" / "vesta-agent.config.json"
        if WINDOWS
        else Path("/etc/vesta/vesta-agent.config.json")
    )
    assert _exists(config)
    assert json.loads(_read_root(config) or "{}").get("agent_id") == AGENT_ID


@pytest.mark.asyncio
@pytest.mark.timeout(420)
async def test_unconfirmed_migration_rolls_back(tmp_path, clean_host) -> None:
    old, new = _binaries()
    port = _free_port()
    app = build_app(db_path=str(tmp_path / "rollback.sqlite"))

    async with _Server(app, port):
        await asyncio.to_thread(_install_legacy, old, port)
        await _wait(lambda: _online(app), 120, "the legacy agent to connect")
        await asyncio.to_thread(_set_deadline)

    # The server is down: the new service can never be accepted.
    await asyncio.to_thread(_swap_in, new)
    await _wait(lambda: _record() is not None, 120, "the migration to start")
    await _wait(
        lambda: _exists(_state_dir("kenny") / "migration-failed.json")
        and not _exists(_state_dir("vesta")),
        DEADLINE_S + 120,
        "the watchdog to roll back",
    )
    await _wait(lambda: _service_running("kenny-agent"), 60, "kenny-agent to run again")
    assert not _service_exists("vesta-agent"), _diagnostics()
    for d in _dirs("vesta"):
        assert not _exists(d), f"{d} still exists\n{_diagnostics()}"

    # The legacy service, now running the new binary in the legacy layout, reconnects.
    async with _Server(app, port):
        await _wait(lambda: _online(app), 120, "the rolled-back agent to reconnect")
    assert _exists(_legacy_exe())
