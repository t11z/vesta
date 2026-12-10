#!/usr/bin/env python3
"""Generate vesta's raster icons from the Deep Field app icon.

This is a **developer tool**, not part of the cargo build. It renders the two SVG
sources next to it — vesta's app icon in its dark-theme colours (a square in the
`k` tint's accent with the pulsar mark in `on-accent`) — into:

* ``vesta-on.ico``  — tray icon, remote control **on**, and the agent's exe icon
* ``vesta-off.ico`` — tray icon, remote control **off**: the same icon greyed, with
  a diagonal slash in the dark theme's ``alert`` colour
* ``../../vesta-web/public/favicon.ico`` — the console's ``/favicon.ico``, for the
  clients that ask for it instead of the SVG favicon ``index.html`` links

Deep Field draws the mark in two forms: the full one (two loop pairs) from 24px up,
and the small one (one loop pair, heavier stroke) below. Each size is rendered from
the form that applies to it:

* ``vesta-app-icon.svg``       — full form
* ``vesta-app-icon-small.svg`` — small form (the same file as the console's
  ``vesta-favicon.svg``)

Run after changing either source::

    python3 vesta-agent/assets/gen_icons.py

Requires Pillow and CairoSVG (``pip install pillow cairosvg``; CairoSVG needs the
system libcairo). Neither is a project dependency.
"""

from __future__ import annotations

import io
from pathlib import Path

import cairosvg
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
FULL = HERE / "vesta-app-icon.svg"
SMALL = HERE / "vesta-app-icon-small.svg"
ICON_ON = HERE / "vesta-on.ico"
ICON_OFF = HERE / "vesta-off.ico"
FAVICON = HERE.parent.parent / "vesta-web" / "public" / "favicon.ico"

# Icon sizes embedded in each tray .ico (Windows picks the best fit per surface).
TRAY_SIZES = [16, 20, 24, 32, 40, 48, 64, 256]
FAVICON_SIZES = [16, 32, 48]
# Deep Field: the full form of the mark applies from 24px up.
FULL_FORM_FROM = 24
# Deep Field dark theme `--alert`.
ALERT = (0xFF, 0x6B, 0x57, 255)


def _render(size: int) -> Image.Image:
    source = FULL if size >= FULL_FORM_FROM else SMALL
    png = cairosvg.svg2png(url=str(source), output_width=size, output_height=size)
    return Image.open(io.BytesIO(png)).convert("RGBA")


def _off(on: Image.Image) -> Image.Image:
    """Greyed icon with the alert slash, drawn at the target size so it stays crisp."""
    size = on.width
    grey = on.convert("LA").convert("RGBA")
    grey.putalpha(on.getchannel("A"))
    # Fade the grey so "off" reads as switched off, not as a different icon.
    faded = Image.new("RGBA", grey.size, (0, 0, 0, 0))
    faded = Image.blend(faded, grey, 0.75)
    draw = ImageDraw.Draw(faded)
    margin = max(1, round(size * 0.12))
    width = max(2, round(size * 0.12))
    draw.line([(margin, size - margin), (size - margin, margin)], fill=ALERT, width=width)
    return faded


def _write_ico(path: Path, images: list[Image.Image]) -> None:
    largest = max(images, key=lambda im: im.width)
    others = [im for im in images if im is not largest]
    largest.save(
        path,
        format="ICO",
        sizes=[(im.width, im.height) for im in images],
        append_images=others,
    )


def main() -> None:
    on = [_render(s) for s in TRAY_SIZES]
    _write_ico(ICON_ON, on)
    _write_ico(ICON_OFF, [_off(im) for im in on])
    FAVICON.parent.mkdir(parents=True, exist_ok=True)
    _write_ico(FAVICON, [_render(s) for s in FAVICON_SIZES])
    print(f"wrote {ICON_ON.name}, {ICON_OFF.name} and {FAVICON.relative_to(HERE.parent.parent)}")


if __name__ == "__main__":
    main()
