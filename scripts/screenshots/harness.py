"""Serve the real dashboard against the mock demo fleet, headlessly.

Everything both `capture.py` (writes the doc figures) and `overflow_audit.py`
(asserts the layout holds) need in order to look at the same dashboard: the
env that must be set before ``build_app``, the in-process uvicorn server, the
demo seed, and a Chromium that reaches it.

Keeping this in one place is what makes the two tools comparable — a figure
rendered from one fleet and an audit run against a differently-built one would
say nothing about each other.
"""

from __future__ import annotations

import asyncio
import contextlib
import os
import socket
import sys
import tempfile
from collections.abc import AsyncIterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from scripts.screenshots import seed  # type: ignore
else:
    from . import seed

# The legacy back-compat token, set as VESTA_OPERATOR_TOKEN as a deployment
# would. The browser itself signs in with a real "thomas" session
# (``Dashboard.session_id``), not this cookie: the shared-token identity has no
# user row and would make profile.png show its empty "no editable account"
# state instead of the real one.
OPERATOR_TOKEN = "demo-operator-token"
VIEWPORT = {"width": 1500, "height": 950}
DEVICE_SCALE = 2


@dataclass
class Dashboard:
    """A seeded dashboard being served, and the session a browser signs in with."""

    base_url: str
    session_id: str
    agent_ids: list[str]

    def cookies(self) -> list[dict[str, str]]:
        return [{"name": "vesta_op", "value": self.session_id, "url": self.base_url}]


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def configure_env(db_path: str) -> None:
    """Env that must be set before ``build_app`` (background loops off, token fixed)."""

    os.environ["VESTA_DB_PATH"] = db_path
    os.environ["VESTA_OPERATOR_TOKEN"] = OPERATOR_TOKEN
    os.environ["VESTA_ALERT_INTERVAL_SECS"] = "0"
    os.environ["VESTA_WEBFILTER_REFRESH_SECS"] = "0"
    # No TLS locally; the operator cookie is accepted over plain http.
    os.environ.pop("VESTA_TLS", None)
    # The figures never call a model, whatever the shell exports. Ask vesta is
    # shown (it replays seeded conversations), so AI counts as configured with a
    # key that reaches nothing; every feature that would call out on its own --
    # on a page load, on a seeded ticket -- is switched off, which leaves the
    # forecast panel on its computed summary and the seeded tickets as seeded.
    os.environ["ANTHROPIC_API_KEY"] = "offline-demo-key"
    os.environ.pop("ANTHROPIC_BASE_URL", None)
    os.environ.pop("ANTHROPIC_CUSTOM_HEADERS", None)
    for switch in (
        "VESTA_AI_FORECAST_ENABLED",
        "VESTA_AI_RECOMMEND_ENABLED",
        "VESTA_AI_CLASSIFY_ENABLED",
        "VESTA_AI_TICKET_ASSISTANT_ENABLED",
        "VESTA_AI_DIGEST_ENABLED",
        "VESTA_TRIAGE_ENABLED",
    ):
        os.environ[switch] = "0"


def chromium_executable() -> str | None:
    """Best-effort path to the pre-installed Chromium, else let Playwright resolve."""

    root = Path(os.environ.get("PLAYWRIGHT_BROWSERS_PATH", "/opt/pw-browsers"))
    # `chrome-linux*`: Playwright's builds unpack to `chrome-linux/` or `chrome-linux64/`.
    for pat in (
        "chromium-*/chrome-linux*/chrome",
        "chromium_headless_shell-*/chrome-headless-shell-linux*/chrome-headless-shell",
    ):
        hits = sorted(root.glob(pat))
        if hits:
            return str(hits[0])
    return None


def launch_kwargs() -> dict[str, Any]:
    """Chromium launch options: the pre-installed binary, and the env's proxy
    (bypassed for the loopback server) so Google Fonts still resolve."""

    kwargs: dict[str, Any] = {"headless": True}
    exe = chromium_executable()
    if exe:
        kwargs["executable_path"] = exe
    proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if proxy:
        kwargs["proxy"] = {"server": proxy, "bypass": "127.0.0.1,localhost"}
    return kwargs


async def _serve(app: Any, port: int) -> tuple[Any, asyncio.Task[None]]:
    """Start an in-process uvicorn server; return it and its serve() task."""

    import uvicorn

    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", log_config=None)
    server = uvicorn.Server(config)
    task = asyncio.create_task(server.serve())
    # Wait for startup (lifespan connects the stores) before seeding.
    for _ in range(200):
        if server.started:
            return server, task
        await asyncio.sleep(0.05)
    raise RuntimeError("uvicorn did not start in time")


@contextlib.asynccontextmanager
async def demo_dashboard() -> AsyncIterator[Dashboard]:
    """Build, serve and seed the demo dashboard for the duration of the block.

    The server runs in this process so the state seeded into ``app.state`` is
    the state the browser hits — in-memory state (the screenshot store,
    registry online flags) would not survive a "write SQLite, then start" split.
    """

    tmp = tempfile.TemporaryDirectory(prefix="vesta-demo-")
    db_path = str(Path(tmp.name) / "demo.sqlite")
    configure_env(db_path)

    from vesta_server.main import build_app

    app = build_app(db_path=db_path)
    port = free_port()
    server, serve_task = await _serve(app, port)
    seeded = await seed.seed_app(app)
    try:
        yield Dashboard(
            base_url=f"http://127.0.0.1:{port}",
            session_id=seeded.session_id,
            agent_ids=list(seeded.agent_ids),
        )
    finally:
        server.should_exit = True
        with contextlib.suppress(Exception):
            await serve_task
        tmp.cleanup()


async def assert_fonts(page: Any) -> None:
    """Fail loudly unless the real Sora + Hanken Grotesk + IBM Plex Mono webfonts loaded.

    Deep Field's font stack: Sora for display, Hanken Grotesk for body text, IBM
    Plex Mono for labels and mono values. The files ship inside the dashboard
    build (``@t11z/deepfield``), so nothing is fetched from another host. Layout
    measured in a fallback font is not the layout an operator sees, so both
    tools check this before trusting anything on the page.
    """

    await page.evaluate("document.fonts.ready")
    ok = await page.evaluate(
        "Promise.all([document.fonts.load(\"300 16px 'Sora'\"),"
        " document.fonts.load(\"16px 'Hanken Grotesk'\"),"
        " document.fonts.load(\"16px 'IBM Plex Mono'\")])"
        ".then((f) => ({sora: f[0].length > 0, hanken: f[1].length > 0, mono: f[2].length > 0}))"
    )
    if not (ok.get("sora") and ok.get("hanken") and ok.get("mono")):
        raise SystemExit(
            "FONT CHECK FAILED — refusing to trust fallback-font layout. "
            f"Sora loaded={ok.get('sora')}, Hanken Grotesk loaded={ok.get('hanken')}, "
            f"IBM Plex Mono loaded={ok.get('mono')}. "
            "The dashboard build ships these files; rebuild vesta-web."
        )
