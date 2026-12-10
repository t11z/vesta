"""The console's favicon and the agent's icons are drawn from one source.

The small-form app icon exists twice: as the console's SVG favicon (served from
``webui/assets``) and as the source ``vesta-agent/assets/gen_icons.py`` renders the
tray icon's small sizes and ``/favicon.ico`` from. An edit to one copy only would
leave the tab and the tray showing different marks.
"""

from __future__ import annotations

from pathlib import Path

REPO = Path(__file__).resolve().parents[2]


def test_favicon_svg_is_the_agent_icon_source() -> None:
    favicon = REPO / "vesta-server" / "vesta_server" / "webui" / "assets" / "vesta-favicon.svg"
    source = REPO / "vesta-agent" / "assets" / "vesta-app-icon-small.svg"
    assert favicon.read_bytes() == source.read_bytes()


def test_favicon_ico_ships_with_the_console() -> None:
    ico = REPO / "vesta-web" / "public" / "favicon.ico"
    # ICO header: reserved 0, type 1 (icon).
    assert ico.read_bytes()[:4] == b"\x00\x00\x01\x00"
