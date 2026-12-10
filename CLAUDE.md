# vesta

vesta is a self-hosted remote-admin, fleet-monitoring and ticketing system for the Windows
and Linux machines you administer, operated through Claude (MCP), a web dashboard, and an
optional Discord bot.

## Language

Respond to the architect in the language they write in, but keep everything committed to
the repository strictly in English — code, comments, docs, commit messages, PR titles and
bodies, and identifiers.

## Architecture

**`ARCHITECTURE.md`** (repo root) states how vesta is built and the rules a change must
keep. Read the sections your change touches before you start. When a change moves
something it describes — a boundary, an invariant, a component's responsibility — update
it in the same commit so it keeps describing the current system. It records no history and
no rejected alternatives; those belong in commit messages.

## Repo map

- `docs/protocol.md` + `docs/fixtures/` — the agent⇄server wire **contract** (single
  source of truth). Frame and tool schemas live here, nowhere else.
- `vesta-server/` — Python/FastMCP server: MCP endpoint for Claude, agent tunnel,
  telemetry store, web dashboard. See `vesta-server/CLAUDE.md`.
- `vesta-agent/` — Rust single-binary agent on each managed host. See `vesta-agent/CLAUDE.md`.
- `ARCHITECTURE.md` — architecture, binding rules and constraints.
- `.claude/` — subagents, slash commands, skills.

## Invariants (do not violate)

- **The contract is authoritative.** Never change frame/tool shapes in only one
  language. Change `docs/protocol.md` + `docs/fixtures/` first, then both sides.
- **Python and Rust must not drift.** Both round-trip the golden fixtures; run
  `/contract-check` after touching the protocol.
- **Every seam two places must agree on gets a test that fails when they diverge.**
  The contract is the best-known seam, not the only one: the server's tool tiers against
  the agent's `is_mutating`, the runtime extras in `pyproject.toml` against what the
  `Dockerfile` installs, a module against the interface its caller assumed. Test the seam
  **joined** — a test that passes because the other half is not wired up yet is not
  evidence that the two halves fit.
- **Keep `ARCHITECTURE.md` current.** A change that moves what it describes updates it in
  the same commit. Architecture explanations belong there, not in any CLAUDE.md.
- **`#[cfg(windows)]` discipline** in the agent: Windows-only code is gated and has a
  portable fallback so CI/dev on Linux stays green.
- **Every document states what holds now.** Write each line so it reads correctly to
  someone who does not know what it replaced: the rule, the constraint, the trade-off
  that still binds. What changed and why it moved is the commit message's job. A line that
  can go stale when code or architecture changes belongs at its source (`ARCHITECTURE.md`,
  the contract, or the code), not in a CLAUDE.md.

## Build & test

- Dashboard: `npm --prefix vesta-web install && npm --prefix vesta-web run build` (Vite + React + TypeScript);
  `npm --prefix vesta-web run typecheck` and `npm --prefix vesta-web test` for checks.
  Contributors only — end users get the prebuilt UI shipped in the server.
- Server: `cd vesta-server && pytest` — exactly that; `python -m pytest` adds the working
  directory to `sys.path` and hides import errors CI will hit.
- Agent: `cd vesta-agent && cargo test && cargo build`
- End-to-end smoke test: `/e2e`

## Skills & commands

`/add-tool`, `/add-collector`, `/contract-check`, `/e2e`, `/security-review`. Skills:
`vesta-protocol`, `vesta-add-capability`, `vesta-telemetry`.
