# Contributing to vesta

Thanks for your interest in vesta! 🐕 This guide covers how to build, test, and propose
changes. By participating you agree to our [Code of Conduct](CODE_OF_CONDUCT.md).

For questions and ideas, use [GitHub Discussions](https://github.com/t11z/vesta/discussions).
For **security issues, do not open a public issue** — see [SECURITY.md](SECURITY.md).

## Project layout

- `docs/protocol.md` + `docs/fixtures/` — the agent⇄server **wire contract** (single source of
  truth). Frame and tool schemas live here, nowhere else.
- `vesta-server/` — Python / FastMCP server (MCP endpoint, agent tunnel, telemetry store, web
  dashboard).
- `vesta-agent/` — Rust single-binary agent for each managed host (Windows, Linux).
- `ARCHITECTURE.md` — how vesta is built and the rules a change must keep.

## Build & test

```bash
# Dashboard (Node.js; contributors only — end users get a prebuilt UI)
npm --prefix vesta-web install && npm --prefix vesta-web run build
npm --prefix vesta-web run typecheck && npm --prefix vesta-web test

# Server (Python 3.11+)
cd vesta-server && pip install -e ".[dev]" && pytest -q && ruff check .

# Agent (Rust; builds on Linux too via cfg fallbacks)
cd vesta-agent && cargo test && cargo build
cargo fmt --check && cargo clippy --all-targets -- -D warnings
```

CI runs exactly these, plus a Windows job for `#[cfg(windows)]` code and a real
agent↔server end-to-end test. Please make sure the suites are green before opening a PR.

The dashboard builds from `vesta-web/` (Vite + React + TypeScript) to `vesta-server/vesta_server/webui/dist/`,
which the server serves and which ships inside the Python package; the build output is never
committed (see `ARCHITECTURE.md` §13).

## The contract is authoritative

**Never change a frame or tool shape in only one language.** The Python server and the Rust
agent both round-trip the golden fixtures in `docs/fixtures/`, so they cannot drift.

When you touch the protocol:

1. Change `docs/protocol.md` + `docs/fixtures/` first (and bump `PROTOCOL_VERSION`).
2. Update **both** the server and the agent.
3. Run `/contract-check` (or both fixture round-trip tests) — it must be clean.

Recipes (also available as Claude Code commands): adding a capability tool
(`/add-tool`) and adding a telemetry collector (`/add-collector`).

## Architecture

`ARCHITECTURE.md` describes the current architecture and the constraints that bind it. If
your change moves something it describes — a structural boundary, an invariant, a
component's responsibility — update it in the same PR. It states what holds now; the
reasoning behind a change goes in the commit message and PR description.

## Pull requests

- Keep PRs focused; describe the change and link any related issue.
- Update docs and add tests for new behavior.
- Use the PR checklist in the template (tests pass, `/contract-check` if the contract
  changed, `ARCHITECTURE.md` updated if the change moves what it describes).
- PR titles are **Conventional Commits** (`feat(web): …`, `fix(agent): …`, `feat!: …` for a
  breaking change); a check enforces it. PRs are squash-merged with the title as the commit
  subject, and release-please builds the version and `CHANGELOG.md` from it, so never edit
  `CHANGELOG.md` by hand.
- Everything committed to the repo is **English** — code, comments, docs, commit messages,
  PR titles and bodies, identifiers.

### Sign your commits (DCO)

We use the [Developer Certificate of Origin](https://developercertificate.org/). Sign off
each commit (certifying you wrote it / may submit it under the project license):

```bash
git commit -s -m "Your message"
```

This adds a `Signed-off-by: Your Name <you@example.com>` trailer.

## Labels

Issues and PRs are triaged (partly by an automated assistant) with: `bug`, `feature`,
`question`, `docs`, `area:server|agent|protocol|dashboard`, `needs-info`, `confirmed`,
`security`, `good first issue`.

## License

vesta is **AGPL-3.0-only**. Contributions are accepted under the same license; the DCO
sign-off is how you certify that.
