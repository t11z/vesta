# Vendored browser assets

Everything the dashboard loads from the server rather than from its own bundle is
committed here and served by the whitelisted `/assets/{name}` route: third-party
libraries that must not come from a CDN, and the brand/profile images the page and the
login screen reference by URL.

## `echarts.min.js` — Apache ECharts 5.6.0, Apache-2.0

**Never load this from a CDN.** A kenny deployment may sit on a box with no outbound
internet; the console has to render from the machine it runs on.

It earns its ~1 MB because the Overview needs pie/donut, stacked bar, Sankey and an
interactive stacked time series, each with click-through drill-down — inline SVG is the
right call for a sparkline and the wrong one for a Sankey with layout. Chart.js needs a
third-party plugin for Sankey; D3 would mean re-implementing most of this.

Charts read their colours from the active theme's CSS custom properties, so dark/light
needs no second theme definition.

Upgrading is manual: replace the file, update the version above, check the Overview in
both themes.

## `three.min.js` — three.js r158, MIT; `deepfield-scene.js` — Deep Field 1.1.0, MIT

The animated core behind the sign-in form. `deepfield-scene.js` is the design
system's `standalone/scene.js` (t11z/deepfield, release 1.1.0) and needs three.js
r158 loaded first, the build that ships with Deep Field's reference runtime. Only
the login page loads them; the console itself does not. Same rule as ECharts: never
from a CDN. Without WebGL the page keeps the scene's static glow.

Upgrading means taking both files from the same Deep Field release.
