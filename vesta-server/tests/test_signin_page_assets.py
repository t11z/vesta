"""Seam: every ``/assets/...`` file a server-rendered page links to is one the
server actually ships.

The sign-in, setup, consent and OAuth-error pages are plain strings in
``auth.py`` / ``oauth.py``; the files they reference live in
``vesta_server/webui/assets/``, served by basename. A renamed or removed asset
(the favicon, a mark) leaves the page with a broken reference and nothing fails
unless the two halves are checked against each other. The console's own
``index.html`` links the same favicon, so it is checked here as well.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from vesta_server import auth, oauth

ASSETS = Path(auth.__file__).parent / "webui" / "assets"
WEB_INDEX = Path(auth.__file__).parents[2] / "vesta-web" / "index.html"

PAGES = {
    "login": auth._LOGIN_HTML,
    "setup": auth._SETUP_HTML,
    "consent": oauth._CONSENT_HTML,
    "oauth error": oauth._error_page("x").body.decode(),
}


def _asset_refs(html: str) -> set[str]:
    return set(re.findall(r'(?:href|src)="/assets/([^"]+)"', html))


def test_every_page_links_a_favicon_that_ships() -> None:
    for name, html in PAGES.items():
        refs = _asset_refs(html)
        assert any(r.endswith("favicon.svg") for r in refs), f"{name}: no favicon"
        for ref in refs:
            assert (ASSETS / Path(ref).name).is_file(), f"{name}: /assets/{ref} is not shipped"


@pytest.mark.skipif(not WEB_INDEX.is_file(), reason="vesta-web sources not present")
def test_console_index_links_a_favicon_that_ships() -> None:
    refs = _asset_refs(WEB_INDEX.read_text(encoding="utf-8"))
    assert refs, "vesta-web/index.html links no /assets/ file"
    for ref in refs:
        assert (ASSETS / Path(ref).name).is_file(), f"index.html: /assets/{ref} is not shipped"


def test_no_page_carries_the_old_name() -> None:
    for name, html in PAGES.items():
        assert "kenny-" not in html, f"{name} still links an old kenny-* asset"
