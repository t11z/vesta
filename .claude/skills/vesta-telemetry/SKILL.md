---
name: vesta-telemetry
description: How kenny telemetry works end-to-end — agent collectors, the push scheduler, server storage, health rules, and the fleet dashboard. Use when adding or changing a telemetry section or the dashboard.
---

# kenny telemetry

Telemetry is a **pushed** snapshot: the agent collects sections on a timer and sends one
`telemetry` frame; the server stores it and evaluates fleet health. On-demand refresh is
the `telemetry_collect` tool. See `ARCHITECTURE.md` §3 (collectors) and §7 (health).

## The pieces

- **Agent collector** (`vesta-agent/src/telemetry/collectors/<section>.rs`): produces one
  section payload — required `status` + `summary`, plus raw fields defined in the contract.
  Gate Windows-only data behind `#[cfg(windows)]`; provide a portable fallback (often
  `sysinfo`) or a `status:"ok", summary:"n/a on this platform"` stub.
- **Scheduler** (`vesta-agent/src/telemetry/scheduler.rs`): runs all collectors every
  interval (default 900 s) and pushes the snapshot.
- **Store** (`vesta-server/vesta_server/store.py`): SQLite, latest snapshot + ~30 days of
  history per agent, with a retention job.
- **Health rules** (`vesta-server/vesta_server/health_rules.py`): the authoritative
  thresholds (e.g. disk ≥ 95% ⇒ crit, Defender scan > 14 days ⇒ warn). Aggregates section
  statuses into an overall per-agent health.
- **Dashboard** (`vesta-web/`, a Vite + React + TypeScript app built into
  `vesta-server/vesta_server/webui/dist/` and shipped in the server; `webui/__init__.py` serves its
  `/api/*` routes): Today, a fleet grid of agent tiles (overall traffic-light), a host page
  whose Areas tab shows each section's body + history trends, "refresh now". A new section
  needs its body under `vesta-web/src/views/host/sections/`, an entry in `sections.ts`, its
  area in `views/host/areas.ts`, and the type in `views/host/types.ts`.

## Sections

Mandatory + four bundles (hardware health, security & crypto, update & stability,
operations & daily) — the authoritative list is in `docs/protocol.md` § Telemetry sections.
Use `/add-collector <section>` to add one across all layers.

## Done when

The section round-trips as a fixture, a collector emits it, a health-rule test covers its
thresholds, and it renders in the drill-down view.
