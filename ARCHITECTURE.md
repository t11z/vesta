# vesta architecture

This file states how vesta is built and the rules a change must keep. Every line describes
the system as it is now. When a change moves anything described here, update this file in
the same commit; when the code and this file disagree, one of them is a bug — find out which
before building on either.

Schemas are not repeated here. Frames, tools and telemetry sections live in
`docs/protocol.md` + `docs/fixtures/`; settings in `vesta-server/vesta_server/config.py`
(`CATALOG`); tool tiers in `vesta-server/vesta_server/tool_classes.py`; health thresholds in
`vesta-server/vesta_server/health_rules.py`. Operator-facing behaviour is documented under
`docs/`.

## 1. System shape

- **Two components, two languages.** `vesta-server` is Python 3.11+ (FastMCP on
  Starlette/uvicorn); `vesta-agent` is Rust (tokio), shipped as one self-contained binary per
  target with no runtime dependency on the host. The dashboard (`vesta-web`) is React +
  TypeScript built with Vite.
- **One server process, one port, one ASGI app** serving: the MCP endpoint (`/mcp`,
  Streamable HTTP), the agent tunnel (`/agent/ws`), the JSON API (`/api/*`), OAuth endpoints,
  unauthenticated redemption links (`/d/*`), and the compiled dashboard. The process runs one
  asyncio event loop; in-memory caches and resolvers rely on that (no cross-process
  invalidation exists or is needed).
- **The agent dials out; nothing dials the agent.** One outbound WSS connection per agent,
  self-built framing over it (request/response, telemetry, log, policy, ping/pong). No inbound
  port, no router configuration, no third-party relay. The agent owns reconnect with
  exponential backoff and a 30 s heartbeat. The server can reach only connected agents;
  offline agents are surfaced as offline, never queued for.
- **TLS terminates in front of the app** (bundled Caddy profile or the platform). The app
  itself serves plain HTTP; the `Secure` cookie flag follows `VESTA_TLS`.
- **Surfaces that drive tools:** MCP clients (Claude Desktop/Code), the dashboard copilot
  ("Ask vesta"), the ticket chat in the dashboard, unattended stewards (including
  triage). All of them reach agents through the same registry → tunnel path and the same
  audit.

## 2. Wire contract

- **`docs/protocol.md` + `docs/fixtures/` are authoritative.** `protocol.py` (Pydantic) and
  `protocol.rs` (serde) both round-trip every golden fixture. Change the contract first, then
  both sides, then run `/contract-check`. A frame or tool shape never changes in one language
  only.
- **`PROTOCOL_VERSION`** (`vesta_server/__init__.py`, `vesta-agent/src/protocol.rs`) is bumped
  for every wire change, including purely additive ones (new section, field, error code,
  frame). Server-only features that never touch frames do not bump it.
- **Growth is additive.** Existing fields keep their meaning; Linux and other OS arms reuse
  section names with their own data sources; Windows-named tools stay Windows-named and
  answer `unsupported` elsewhere. Two naming worlds on the wire are an accepted cost; a
  renaming migration is not.
- **Platform escape hatches are designed, not errors:** a tool unavailable on a platform
  returns `error.code = "unsupported"`; a section unavailable on a platform reports the
  standard `n/a on this platform` stub. The server must not score stubs as failures.
- **Error codes with fixed meaning:** `disabled` = the local kill switch refused a mutating
  tool; `blocked` = a deterministic guard (deny rule, shell policy, self-protection,
  reserved-set check) refused; `paused` = anti-cheat coexistence stepped back. Keep them
  distinct; the dashboard explains each differently.
- **Server-internal annotations never go on the wire:** `web_activity.flagged`, reliability
  `category`/`severity`/`user_impact`/`symptom`/`classification_state`, `suppressed`/
  `suppressed_by`. The agent neither sends nor sees them.
- **Routing metadata is not wire data.** `agent_id` in a tool call is consumed and popped by
  the server before the `request` frame is built; the frame is routed by which connection it
  is sent down.
- **Frame size cap is 256 KB.** Every list a collector emits is deduplicated, sorted and
  capped with a `truncated` flag.
- **Golden vectors** in `docs/fixtures/vectors/` pin byte-exact cross-language behaviour
  (mutual-auth transcripts and signatures, policy decisions, cleanup targets). Both languages
  verify each vector.
- **Transcript labels** `kenny-mutual-auth-v1`/`-v2` are domain-separation prefixes of signed
  transcripts. A label changes only together with a new transcript form; the next form uses
  `agent-mutual-auth-v3` (no product name).

## 3. Agent

### Lifecycle and layout

- **One binary owns its whole lifecycle:** `setup` (self-elevating bootstrap), `install` /
  `uninstall`, `run-service` (Windows SCM), `run` (foreground, default), tray mode. Windows:
  service with restart-on-failure, binary in `%ProgramFiles%\vesta`, state in
  `%ProgramData%\vesta`. Linux: systemd unit, binary in `/opt/vesta`, config `/etc/vesta`,
  state `/var/lib/vesta`. `vesta-agent/src/layout.rs` is the only place these names live;
  it also recognises the legacy `kenny` layout (see §15).
- **Windows manifest stays `asInvoker`.** The same binary launches the tray in the standard
  user's session; elevation is requested programmatically on the `setup` path only.
- **Distribution is a prebuilt release binary plus a per-agent config sidecar**
  (`vesta-agent.setup.json` beside an unmodified exe so an Authenticode signature survives;
  on Linux a nonce-gated, server-generated install script). No per-download builds, no
  secrets baked into binaries. Setup deletes the sidecar after install (it carries the
  one-time enrollment token).
- **Self-update is server-triggered only** via `agent_update {version, url, sha256}`. The
  agent verifies SHA-256 before any swap. Windows uses a detached updater helper (stop →
  swap → restart, with rollback); Linux uses an atomic `rename()` and lets systemd restart the
  unit. There is no agent-side auto-updater, and none should be added: every update reaches a
  host only through an operator-approved artifact (§13).
- **The release tag is the version.** `build.rs` stamps it (and the release channel) into
  the binary; it is reported as `register.meta.version`. The Windows binary carries a
  VERSIONINFO resource whose CompanyName must match any Authenticode subject.
- **Static musl binaries** for Linux (`x86_64`, `aarch64`); Windows `x86_64-pc-windows-msvc`.
  The agent reports `arch` and `channel` in `register.meta` and in `os_support`; the server
  merges only literal known values into the registry, never a guessed default.
- **Runtime desktop detection** decides whether desktop-only features (screen capture,
  parental-awareness sections) are active; one binary serves headless and desktop hosts.

### Session-0 and the tray (Windows)

- The service runs in session 0; the **tray** runs in the interactive user session and is
  load-bearing for: the kill switch UI, `screen_capture`, and user-session launches
  (`remotehelp_*`). The service relaunches a missing tray on demand once before failing,
  and keeps "nobody logged in" distinct from "tray unavailable".
- Service ⇄ tray IPC is local named pipes (`\\.\pipe\vesta-agent-screencap`,
  `...-session-launch`) with length-prefixed framing (`ipc.rs`). Pipes carry an explicit DACL
  (LocalSystem + the interactive user); the service verifies the pipe server's owner SID
  equals the active console user before trusting it.
- User-session launch is bounded by `session_launch_ipc::ALLOWED_APPS`, enforced on both
  sides. Store apps are activated by AUMID. Widening the mechanism means adding a reviewed
  allow-list entry, never loosening the plumbing.

### Local controls (enforced on the agent, regardless of what the server sends)

- **Kill switch** (`control.rs`): a control file in the agent's state directory, writable by
  the standard user via the tray. A mutating tool (`control::is_mutating`) is refused with
  `disabled` while remote control is off; read-only tools and telemetry are unaffected. The
  file **fails safe to on** (missing/corrupt ⇒ enabled). The kill switch outranks every
  governance and enforcement feature: a person at the machine can always refuse new
  measures; already-applied state persists.
- **Deterministic guard** (`policy.rs`), evaluated after the kill switch and before any
  handler: built-in deny rules from `docs/policy/deny_rules.json` (shared with the server,
  embedded at build time; portable regex subset only — no backreferences/lookaround), agent
  self-protection for both the `vesta` and `kenny` names, an `fs_*` sensitive-path guard, and
  an `agent_update` download-host allowlist (configured server host + GitHub release hosts).
  It is a seatbelt, not a sandbox: it blocks catastrophic and self-destructive calls and the
  cheapest obfuscation, and accepts false negatives. Auth, the tier gates and the kill switch
  are the real boundary.
- **Operator deny rules** arrive on the `policy` frame. They are append-only additions to the
  built-ins and can never weaken them; a rule that fails to compile is skipped and logged.
- **Shell execution mode** (`policy.shell`, fleet-wide): `unrestricted` (default) |
  `allowlist` | `off`. Deny outranks allow; an allow rule matches the **whole trimmed
  command** (`re.fullmatch` / Rust `^(?:…)$`); an empty allow list under `allowlist` blocks
  everything; refusals are `blocked`. The agent persists the applied mode beside the control
  file and restores it at startup; an absent/unparseable file falls back to `unrestricted`
  with a loud log (deliberately not fail-safe — this is a restriction, not the owner's
  off-switch). The mode defends against an abused MCP credential and accidents, not against a
  compromised server or local root. There is no per-agent override; if one is added it is
  most-specific-wins, stored as fleet default + per-`agent_id` row (`shell_allow_rules`
  reserves the column), and may only narrow.
- **Reserved-set refusals** (`blocked`): `webfilter_apply` refuses lists that would blackhole
  localhost, the configured server host or OS-update infrastructure; account governance never
  disables/demotes/deletes the last enabled local administrator, never deletes RID < 1000 or
  uid 0, and refuses any verb the account's own `unsupported` map names (the inventory the
  dashboard renders and the set the guard enforces are the same data). These checks run
  before the `#[cfg]` split so Linux CI exercises them.
- **Anti-cheat coexistence** (`coexist.rs`): while a watched anti-cheat process runs,
  `screen_capture` returns `paused`, `processes`/`listening_ports` report a shape-compatible
  paused section, and the push interval stretches. It is transparent and symmetric — vesta
  steps back visibly, never hides. On-demand `diag_processes` is not blocked.

### Telemetry collectors

- Push on a timer (`VESTA_TELEMETRY_INTERVAL_SECS`, default 900 s) plus on-demand
  `telemetry_collect`. Collectors are **stateless point probes**: windows (e.g. 7 days of
  screen time) are recomputed each push; trends live server-side.
- Collectors report facts; **judgment is server-side.** Inventory sections always report
  `status: "ok"`; thresholds exist only in `health_rules.py`.
- Hard-won data-source rules that must not regress: installed software from registry
  Uninstall keys (never `Win32_Product`, never `winget list`); Administrators resolved by SID
  `S-1-5-32-544`; built-ins by well-known RID; Linux admin group = first existing of
  `sudo`/`wheel`/`admin`; Linux "disabled" = account expiry + locked password, read back from
  `/etc/shadow`; DNS-cache entries resolving to a sinkhole (`0.0.0.0`, `::`) are dropped.
- Agent logs: a rotating local file (full detail) plus best-effort forwarding of `>= info`
  over the `log` frame through a bounded process-global ring buffer that survives
  disconnects. The forwarding layer must filter its own and the tunnel writer's targets.

### Portability discipline

- Windows-only code is `#[cfg(windows)]` with a `#[cfg(not(windows))]` fallback (`sysinfo`,
  `sh`, or `unsupported`). Parsing/merging/validation cores are `cfg`-free and unit-tested on
  Linux; only OS probes are gated. Windows runtime behaviour is compile-verified via
  `cargo check --target x86_64-pc-windows-gnu` and exercised by the Windows CI/e2e jobs.
- vesta's own fixed argv (account governance, collectors) uses `Command::new` directly and is
  not subject to the operator deny catalog, which exists to constrain operator-supplied
  commands only.

## 4. Trust and authentication

### Agent ⇄ server

- **Mutual challenge-response** right after connect: `register` (agent nonce) → `challenge`
  (server nonce + server signature) → `auth` (agent signature). Both sign one byte-exact
  transcript binding label, `agent_id` and both nonces. The agent runs **no** tool until the
  server's signature verifies against the server public key pinned at install.
- **Hybrid Ed25519 + ML-DSA-65** (`sig_alg = "ed25519+ml-dsa-65"`, v2 transcript) when the
  agent advertises `protocol >= 0.24`; legacy Ed25519-only is accepted until the operator
  sets `VESTA_REQUIRE_HYBRID_AGENT_AUTH=1` (server, also refuses the legacy token path) and
  `VESTA_REQUIRE_HYBRID_AUTH=1` (agents). ML-DSA-65 public keys are learned on the first
  hybrid handshake under the already-trusted Ed25519 key and refused if they change.
  Libraries: aws-lc-rs (agent), pyca/cryptography ≥ 48 (server, startup check). RustCrypto
  `ml-dsa` is not used.
- Keys are generated on-device and never leave it; private keys sit in update-stable
  locations so relocation and self-update cannot lose them. The server stores agent public
  keys; agent tokens are stored as `sha256` only and compared constant-time.
- **Enrollment** is a one-time token carried by the installer, redeemed once at
  `POST /api/agents/{id}/enroll`. The legacy token path exists only behind
  `VESTA_ALLOW_TOKEN_AUTH`.
- **Distribution links: guarded minting, open redemption.** Minting share links, installers,
  updates and binary fetches requires `operator` (plus host scope on path ids). Redemption
  (`/d/installer|install|binary/{nonce}`, `/api/agents/{id}/enroll`) is unauthenticated by
  design: the nonce/one-time token is the credential, verified in the handler. Minting is
  lazy — the agent token is created when the link is redeemed, so an unopened link leaves no
  credential. Share links live in memory and do not survive a restart.

### Operators and users

- `OperatorAuthMiddleware` (`auth.py`) resolves every HTTP request to a `Principal` on
  `scope["kenny_principal"]`, from: an OAuth access token or a PAT (Bearer), an opaque session
  cookie, or the legacy shared `VESTA_OPERATOR_TOKEN(S)` (a synthetic superuser, kept for
  back-compat). `/agent/ws` and the redemption routes bypass it by design. No surface may be
  opened without going through it.
- **Roles:** `superuser` (everything, incl. users, settings, backups, shell policy) ›
  `operator` (whole fleet, incl. building stewards and letting them make changes) › `user` (assigned hosts only; may read and operate,
  not remove). Enforced by `webui/authz.py` guards on routes and `_require_scope`/role checks
  inside MCP tools; fleet/audit reads are filtered for `user`.
- **An account's picture is its email's Gravatar.** The server derives the key
  (`userstore.gravatar_hash`: SHA-256 of the trimmed, lower-cased address) and the API
  carries only that key, never a picture or a choice of one. The browser asks
  `gravatar.com` for it with `d=404` and no referrer; no email, no Gravatar, or no route to
  gravatar.com all leave the account's initials, so the console never depends on it.
- Passwords: scrypt. Optional TOTP (RFC 6238, in-house). PATs are password-equivalent: shown
  once, revocable, `last_used` tracked, and bypass TOTP by nature.
- **OAuth 2.1** for MCP clients: vesta is its own authorization server (discovery, dynamic
  registration, PKCE public clients, consent via the existing session login). Access tokens
  are opaque, hashed at rest, **audience-bound** to `<public-base>/mcp`; refresh tokens
  rotate with family revocation on reuse. Every token binds to an account and inherits its
  role and host scope.
- **Effective permission = role ∩ host scope ∩ capability profile ∩ tier gate.** All terms
  intersect; none adds. A capability profile is a named per-user tool allowlist: no profile
  = unrestricted (subject to role/scope), an unknown profile name allows nothing. On
  autonomous surfaces a profile is applied twice — excluded tools are not offered to the
  model, and refused again at dispatch.
- **Consent is a separate axis.** Privacy-touching tools (`SENSITIVE_TOOLS`) on surfaces that
  act for a household member need the affected person's agreement. Consent is never granted
  on someone's behalf (an operator is refused precisely because seniority is irrelevant) and
  never satisfies an authorization gate; where both apply, both are answered, consent first.

### Ticket conversations for household members

- A non-operator may drive tools in a ticket conversation only while all four controls hold:
  target host frozen at ticket creation (model-supplied targets are discarded), capability
  profile, tier gate routing consequential calls to an operator, consent gate. Removing any
  one is privilege escalation.
- Every message reaches the model in a `<message>` envelope naming its author, vesta user,
  role and whether it is actionable; text inside a message or a ticket field cannot forge
  one. Nothing in a conversation changes the principal, the target host, or whether a gate
  was answered.
- Text a conversation hands to a transport other than the dashboard passes
  `TicketAssistant.outbound_text`: tool output carrying pixels, file contents, event-log text
  or browsing history (`tool_classes` non-echo set) is never repeated verbatim — the
  transport gets a paraphrase and a dashboard link. A transport is a `TicketSurface` and
  receives only that text.

## 5. Tools and gates

- **Tool names** are identical across contract, MCP, chat and agent dispatch, and match
  `^[a-zA-Z0-9_-]{1,128}$` (underscore `family_verb`).
- **Forwarded capability tools require an explicit `agent_id` per call on MCP**; there is no
  sticky routing state. The dashboard copilot keeps a per-session default with a per-call
  override, resolved and frozen before any confirm-gate pause. An explicit `agent_id` is
  always re-checked against the caller's host scope.
- **Tiers describe the tool, gates belong to the surface.** `tool_classes.TOOL_CLASSES` is
  the single source: `read_only` | `standard_change` (routine, reversible, low blast radius)
  | `normal_change`. Unknown tools fail closed to `normal_change`. A tier is never by itself
  permission to skip a confirmation.
- **Surface policies:**
  - MCP: no server-side hold; the MCP client's human is in the loop. Role, scope and
    per-tool minimum roles (e.g. account governance needs `operator`) still apply.
  - Dashboard copilot: both change tiers hold for an explicit operator confirm. Copilot-only
    tools (`ticket_draft`, `ticket_find`, steward drafts/run proposals) are `read_only`
    proposals that create nothing; a person submits the resulting form.
  - Ticket chat (`TicketPolicy.gate`): `read_only` runs;
    `standard_change` runs autonomously with a trail row saying so; `normal_change` holds
    for an operator; a sensitive call holds for the requester's consent.
  - Dashboard copilot acting as a steward (`stewards/chat.py::StewardChatPolicy`): only that
    steward's tools (without its verdict) plus `select_agent`, under its constraints; a
    steward that may make changes runs a change within them unasked (§10), otherwise it holds
    as the copilot does.
  - Stewards: `StewardPolicy` never holds (§10).
- **Parity seams with tests:** the server's change tiers must cover every tool the agent's
  `control::is_mutating` marks mutating (`tests/test_tool_classes.py` keeps a literal copy of
  the agent list); every catalog name must be classified; `policy.py` and `policy.rs` are
  pinned against each other by `policy_decisions.json`.
- **Agent output is untrusted input.** System prompts tell the model tool results are data,
  never instructions; a single tool result is capped (`_MAX_TOOL_RESULT_CHARS`). Prompt
  injection is contained by the deterministic gates, not by the model's judgement.
- **Audit:** every forwarded call is recorded with the acting principal (operator, MCP
  principal, `steward:<id>`), run id where applicable, tier, and redacted arguments (secrets
  removed, script/file bodies as hash + length, arguments visible to operators only).
  Governance tools are deliberately granular so the tool name alone distinguishes actions.
- **Host settings are typed tools, one family per area**, not a generic setter and not the
  shell: `power_set` (timers and scheme, `standard_change`, agent-enforced sleep floor) and
  `power_features_set` (hibernation, fast startup, `normal_change`, `operator`). The
  matching telemetry section is the tool's inventory and publishes what the host cannot do
  as an `unsupported` map; each tool returns that section read back from the host.

## 6. AI access

- `vesta_server.ai` (`AiAccess`, bound once per process, read via `ai.current()`) is the only
  way to reach a model. It resolves key, gateway, headers and models from `Settings` on every
  call and rebuilds the client when they change.
- A feature runs only when AI is available (key **or** gateway set) **and** its live switch
  is on (`VESTA_AI_ASK_ENABLED`, `_RECOMMEND_`, `_FORECAST_`, `_CLASSIFY_`,
  `_TICKET_ASSISTANT_ENABLED`, `VESTA_TRIAGE_ENABLED`). `GET /api/ai/status` drives what the
  dashboard offers.
- **Gateway:** Anthropic Messages API only (`ANTHROPIC_BASE_URL`, `https` except loopback or
  dotless container names; no userinfo/query/fragment). `ANTHROPIC_CUSTOM_HEADERS` may not
  set `x-api-key` or `anthropic-version`. The gateway sees everything the model sees and is
  trusted at the provider's level; tier gates do not depend on the model, so an injected
  change still stops at its gate.
- Models: `VESTA_CHAT_MODEL` (conversations) and `VESTA_FAST_MODEL` (recommendations,
  forecasts, classification). Clients are dependency-injected so every AI path is testable
  without a key. AI is always an enhancement: every feature degrades to a defined non-AI
  answer on missing key or API error.

## 7. Telemetry, health and findings

- **Storage:** snapshots in SQLite (latest + history, ~30 days); each section carries
  `status` + `summary` so fleet aggregation needs no per-section logic.
- **Settings read-back:** a dashboard settings write replaces that one section in the
  newest stored snapshot with what the tool read back (`patch_latest_section`); it never
  inserts a snapshot, so no other section claims a freshness it lacks. The next push
  supersedes it.
- **Health is evaluated server-side** in `health_rules.py` (pure: no store, no I/O). The wire
  `Section.status` stays `ok|warn|crit`; the server adds the verdict `posture` for standing
  configuration facts — shown and aged on the host, listed once in the digest, never rolled
  into a host's overall status, never alerted, never counted as attention. Every section
  verdict carries its `tier`; consumers never re-derive it.
- **Findings are time-aware:** scored on whether they are still happening at evaluation time;
  historical points are evaluated as of their own `collected_at`; a finding carries the age
  of its current status (from alert state).
- **Read-path annotators.** `TelemetryStore` stamps every `latest()`/`history()`/
  `daily_latest()` result through an ordered list of annotators: reliability suppression,
  then LLM classification. Every consumer (dashboard, alerts, digest, MCP, chat) therefore
  scores the same annotated snapshot. Never add a per-call-site annotation path.
- **Reliability:**
  - Scored only on `user_impact` (`none|degraded|crashed|data_at_risk|unknown`) plus a
    plain-language `symptom`; `category`/`severity`/`cause` are stamped for display and
    decide nothing. Classification is persisted per `(source, event_id)`, loaded at boot,
    computed in the background after the push that introduces a pattern (ingestion never
    waits), and invalidated when `"<model>/<revision>"` changes.
  - A missing verdict is never a clean one: `classification_state` distinguishes
    `classified`/`pending`/`unavailable`/`unclassified`. An unclassified pattern can warn,
    never be critical.
  - `crit` needs recurrence (more than one occurrence of an impact). A closed crash-marker
    set (`Kernel-Power/41`, `BugCheck/1001`, `WER-SystemErrorReporting/1001`) floors impact
    at `crashed` with or without a classifier.
  - Operator suppression matches `(source, event_id)`, most-specific-wins (host+source ›
    host+any › fleet+source › fleet+any). It removes groups from scoring, overrides automatic
    escalation including the crash floor, never alters raw counts or the LLM verdict, and
    never touches the Windows Reliability Index overlay. Host removal purges that host's
    rules only.
  - Reasons are written as symptoms, naming no provider, event id or error code.
- **Agent-graded sections are not graded by the agent.** Sections such as `services`,
  `encryption`, `printers`, `time_sync`, `uptime`, `reliability` report facts; the server
  judges.
- **Long-lived hardware history:** the alert loop's daily maintenance rolls snapshots into
  `hw_metrics(agent_id, device_key, metric, day, value)` before pruning (idempotent, today's
  row provisional; devices keyed by serial/UUID/bus id so a replacement starts a new series;
  a decreasing counter is a reset). Retention `VESTA_HW_HISTORY_RETENTION_DAYS` (default
  730). `trends.py` derives hardware forecasts from it; snapshot retention must stay above
  one day.

## 8. Alerting

- `alerting.py` re-evaluates every agent's latest snapshot on a loop (default 60 s;
  `VESTA_ALERT_INTERVAL_SECS=0` disables it and with it the finding ages). It notifies on
  **transitions only**, with persisted per-`(agent_id, scope)` state in `alert_state`: a
  cooldown bounds flapping, escalation to crit always fires, a recovery is sent only for an
  episode that was itself notified, and restarts do not re-fire.
- Offline is push-derived (newest snapshot older than the offline threshold and no live
  connection); being offline only pauses health evaluation and notifies no one.
- Sections in `health_rules.CONFIRM_BEFORE_ALARM` must report the incident on a newer
  `collected_at` before notifying; a held escalation waits in a `pending:section:*` scope.
- **Routes** (`notify.ROUTES`): `push` (crit, allowlisted inventory changes — which bypass
  the cooldown — and recovery of a pushed episode), `daily` (warns, forecasts, hosts silent
  for days; one daily summary derived from `alert_state`, nothing sent when nothing is new),
  `record` (everything else; stays in `events` and the ticket queue). Human channels (ntfy)
  receive `push` only; the generic webhook receives every route, labelled. Routing is
  orthogonal to ticket rules. A notification is sent once and never edited afterwards.
- **Recovery closes the alert's ticket**, found by `alert_subject.dedup_key`. A suppression
  write re-evaluates affected hosts immediately so the recovery path fires.
- **Delivery is best-effort and isolated:** each channel's send is wrapped so one broken
  channel cannot cost another its delivery or stall the loop. Zero channels is a valid state.
- **Channel configuration is resolved per dispatch** by `NotifierProvider` through `Settings`
  (no cached delivery target). An emptied field means the channel is off; resetting the
  override returns to the environment value.
- Alert history is `events` rows with `kind='alert'` and a nullable `ticket_id`. Alert bodies
  carry only host names, section names and rule reasons.
- The weekly digest is rendered from existing data inside the same loop.

## 9. Tickets

- **The ticket is the entity.** Tickets live in vesta's store and arise from the dashboard,
  alerts, stewards, or a copilot-drafted form (`origin`; rows from the retired Discord
  surface keep `origin='discord'`); nothing in the lifecycle depends on the origin.
  `POST /api/tickets` is the only route that creates a ticket from a person.
- **Lifecycle has two axes.** `state`: `new → in_progress | resolved | cancelled`,
  `in_progress → resolved | cancelled`, `resolved → closed | in_progress`; `closed` and
  `cancelled` are terminal. `blocked_on`: `user | operator | approval`.
  `TicketService.transition()`/`block()`/`unblock()` are the only writers of state/blocks;
  the API serves `allowed_transitions` computed by the same `can_*` functions it enforces, and
  `/api/tickets/vocabulary` serves the live vocabulary so the dashboard never hardcodes it.
- **Blocks are machine-written** (`_BLOCK_SETTERS = {"system"}`) where the wait begins and
  always carry the `ref` of what is awaited. An approval block is cleared only by the system
  (a decision or the gate TTL); the requester may clear their own `user` block; an operator
  may clear `user`/`operator`. `system` may not cancel a ticket under an open approval.
- **Sweeps** (`ticket_sweep_loop`): expire approval gates (expiry is a denial), auto-close
  resolved tickets after the reopen window, nudge then escalate stalled `user` blocks to
  `operator` (approval excluded — it has its own TTL), and cancel tickets no human touched for
  `VESTA_TICKET_ABANDON_SECS` with `resolved_by="inactivity"`. The idle clock is
  `tickets.last_human_at`, written only in `_insert_event` for `operator:`/`user:` actors —
  never `updated_at`.
- **Trail vs. timeline.** `ticket_events` (the trail) is the machine-readable audit:
  state/block changes, every tool call with tier, arguments and success, gate answers, field
  edits (`kind="patch"`). It is unpruned, authoritative where views disagree, and never
  rewritten (legacy rows keep their original values). Verbatim text is stored for
  dashboard-typed messages and vesta's own replies (bounded per row by
  `_MAX_TRAIL_TEXT_CHARS`); a message recorded without text (the retired Discord surface kept
  a summary only) is shown as such, never as its summary.
  `ticket_timeline.project()` is a pure projection for display: every entry carries
  `source_event_ids`, every unpresented row is matched by a named `DROP_RULES` entry, and a
  test asserts nothing is invented or lost. `project(replies=True)` is the ticket's
  conversation (`/api/tickets/{id}/conversation`): the same projection with only the
  `CONVERSATION_KEEPS` rules lifted, so vesta's replies appear there and nowhere else in
  the presented views (tested). Deterministic prose states only what the trail
  records; tool phrases must cover `TOOL_CLASSES` (tested). An autonomous `standard_change`
  is always shown as a change nobody was asked about. Model-written lines (`ticket_summary`,
  ≤ 600 chars, non-empty) are presented as messages from vesta, never as status.
- **One assistant, any transport.** `ticket_assistant.TicketAssistant` drives every
  ticket turn on `toolloop.drive_events`; the dashboard is its caller over SSE, and any
  further transport plugs in as a `TicketSurface` (§4). The durable unit is the
  whole settled turn (not the held call); at most one open gate per ticket, enforced by the
  store; resume state is prunable separately from the ticket. Authorization context is the
  **acting** principal's; the ticket's frozen role/profile snapshot narrows further only
  when the actor is the requester. The per-ticket turn cap (`VESTA_TICKET_MAX_TURNS`)
  bounds unattended work and exempts operator+-driven turns. Tickets must not file tickets: copilot ticket tools
  are in `EXCLUDED_TOOLS`.
- **Gates are answered on the ticket page**, on the card in its activity stream, beside the
  frozen call; the inbox and the Ask drawer show that a decision is pending but never offer
  it. The ticket page's conversation and the drawer on a ticket route are one session
  (`chatStore`), bound by the page; a ticket route the drawer is not bound to renders "not
  ready", never as fleet chat.
- **Vesta cannot move a ticket's lifecycle.** No assistant tool resolves, closes, cancels or
  reassigns; resolving from the conversation is the person's
  `POST /api/tickets/{id}/transition`, offered only where `allowed_transitions` licenses it.
- **The inbox is the ticket queue:** only tickets appear; counts are `TicketStore.counts()`.
  Standing findings without a ticket are read on Fleet/Today, and a cancelled finding is not
  re-raised.
- **Copilot-drafted tickets:** the evidence note is composed server-side from the referenced
  chat session (successful read-only calls only), never from the model or the request body.

## 10. Unattended work: stewards

- A steward (`stewards/spec.py`, `StewardSpec`) has an id, prompt, trigger, an **explicit
  closed tool set** (every tool classified; sensitive tools opt-in), argument constraints, an
  optional verdict tool, a budget, the skills it may read and its safeguards. Specs are
  validated at load; a bad spec fails closed.
- **Safeguards** (`spec.SAFEGUARDS`, `StewardSpec.safeguards`) are per-steward switches, each
  on unless the spec turns it off; a steward with all of them on is held to every rule
  below, and its hash is the one it had before safeguards existed. Turning one off widens
  exactly what it names, the steward's own choice, recorded in its spec and hash:
  `bound_arguments` (the next rule), `needs_permission` (a `normal_change` in `act` runs
  without a standing authorization), `report_after_edit` (a new effective hash keeps `act`,
  rebound to the new hash; authorizations are still voided), `own_pc_only` (a call may name
  any host with `agent_id` or its host argument; fleet-wide reads allowed), `no_shell` and
  `no_agent_update` (the spec may name those tools), `window_only` (scheduled and event runs
  act outside the maintenance window). What never switches off: the audit trail, the closed
  tool set, the gate itself, `VESTA_STEWARDS_ENABLED`, `NEVER_AUTHORIZED` (a shell or
  `agent_update` is never covered by a standing authorization, so it runs only with
  `needs_permission` off) and the server never executing skill content.
- **With `bound_arguments` on, every argument of every change-tier call is bound in code on
  every call**; omitted or empty arguments never match; unnamed arguments are refused. With
  it off, a constraint the spec declares still binds its argument and the rest are free.
  Arguments the tool does not declare are refused either way; `timeout_s` is bounded per
  tool and never above ten minutes. A limit stated only in a prompt does not count.
- **One run, one host** (`own_pc_only` on): calls naming another host are refused, not
  retargeted. The principal is `steward:<id>`, never an operator.
- **Modes:** `off` | `shadow` (run happens, changes become recommendations) | `act`. New
  stewards start in `shadow`; moving to `act` is a person's decision (operator+). `act` is checked at
  run start **and** at every call, together with the global switch (`VESTA_STEWARDS_ENABLED`).
  The dashboard shows `off` as "Enabled" switched off, and `shadow`/`act` as "May make
  changes" off/on.
- **Gate order** (`StewardPolicy`, never holds): not in spec → deny; other host → deny;
  read-only → allow; constraint unmet → deny; verdict tool → allow; change not in `act` →
  deny + recommend; `standard_change` in `act` → allow; `normal_change` in `act` → allow only
  with a matching standing authorization (or with `needs_permission` off), else deny +
  recommend. The safeguards change what a step admits, never the order.
- **No cascades:** a steward's effect never starts another steward; events on a host a
  steward changed within the quiet period are skipped and recorded; per-steward/host cooldowns
  and global caps (concurrency, daily tokens, checked before the model is called) apply.
  Triage is exempt from the concurrency cap only.
- **Effective hash** = spec hash (prompt, trigger, tools and their tiers, constraints, budget,
  version, listed skills) + install parameters + trigger configuration + the content of its
  listed skills. Any change drops the steward to
  `shadow` (unless `report_after_edit` is off), also for runs in flight, and voids its
  authorizations permanently.
- **Standing authorizations** name steward, effective hash, one tool, explicit scope (hosts
  or `server`; empty is never "all"), attempt budget per host per 24 h, expiry ≤ 180 days.
  Never authorizable: `shell_exec`, `powershell_exec`, `agent_update` (`NEVER_AUTHORIZED`).
  Only an operator or superuser **signed in to the dashboard** (not a token) grants,
  revokes, edits parameters or triggers, saves a built steward or promotes to `act`; turning
  triage's unattended action on via settings stays a superuser's. Operators may read authorizations, models never see them. Consulted only
  by the steward gate; attempts are consumed before execution and failed calls count. Every
  autonomous change names its authorization id.
- **Triggers** are declared in code (schedule, events from a closed set — `ticket_created`,
  `alert:<type>`, `alert:health:<section>` — and command) and configured within that ceiling.
  Consent in time (`window_only` on): schedules act only inside their maintenance window;
  event runs outside a window only recommend; a command run is started by a person (an
  operator signed in to the dashboard, also for runs that may act). The model never starts a run; it may only propose one as a
  card, and what a finished run reports back is built from recorded numbers.
- **Recommendations wait for a person** until someone marks the run done or a newer
  completed run of the same steward on the same host (or the server) supersedes it. Both are
  derived at read time from `steward_reviews` and the run history; a finished run is a
  record and is never rewritten. Marking done changes nothing on any host and nothing a
  steward may do, so any operator may do it.
- **Built stewards** (dashboard-defined data) are validated like catalog specs: no copilot,
  ticket, `select_agent` or steward-only tools; a shell, `agent_update`, a fleet-wide read or
  a tool no constraint can bind only with the safeguard that bars it off; literal or
  parameter constraints only; must end with `steward_verdict`; never triggered by
  `ticket_created`. An operator at the dashboard saves one; a model may draft. A built steward that stops validating after a release is kept and shown, does not
  run, and never blocks start-up.
- **A steward's model** (`StewardSpec.model`): `None` runs on the instance's chat model
  (`VESTA_CHAT_MODEL`); a model id is part of the spec hash. The dashboard offers only ids the
  provider or gateway lists (`AiAccess.models`, the Models API, read at most every ten
  minutes). At run start a model missing from that list falls back to the chat model and the
  steward's record says so; when no list can be read the chosen id is tried as it is.
- **Adjusted shipped stewards** (`steward_overrides`): an operator at the dashboard may change
  what a shipped steward is told, what it may use, its safeguards and its model
  (`builder.OVERRIDE_FIELDS`); its id, verdict, trigger set, parameters and preconditions stay
  the release's, because server code reads them. What the release gave it (its own tools,
  evidence constraints) may stay; anything added is held to the built-steward rules. The
  adjustment runs in the shipped steward's place under its id, so the catalog every consumer
  holds serves it; like any edit it moves the effective hash. Each adjustment keeps the shipped
  fields and spec hash it was last reconciled with: when a release ships another hash the
  adjustment keeps running and the editor offers vesta's changed fields to take or decline.
  One that stops validating leaves the shipped steward running as shipped, with its errors
  shown. Triage is the ticket assistant's and is not adjusted.
- **Talking to a steward in Ask vesta:** an operator may pick a steward (not triage, not one
  that is off) before a conversation's first message; the pick is stored with the
  conversation and sent with every turn. Each turn binds to the steward as it is then
  (`StewardRunner.chat_binding`: parameters and evidence filled in as at run start, its skills
  snapshot, its model with the same fallback): its prompt joins the copilot's, it holds only
  its tools, and its own switches decide a change. In `act`, a `standard_change` within its
  constraints runs without a confirm, a `normal_change` too once `needs_permission` is off;
  in every other mode a change holds for the person. With `own_pc_only` on, calls stay on the
  conversation's selected PC. `window_only` binds unattended runs only: a conversation has a
  person in it. Every call still runs through the copilot's executor, so the person's own
  role and host scope bound it and the audit names the person; a `user` may not pick one.
- **Skills** (`stewards/skills.py`) are knowledge a steward loads when it needs it, in the
  Agent Skills shape: a folder whose `SKILL.md` front matter gives `name` and `description`,
  plus further UTF-8 files (references, scripts), imported and exported as a zip of that
  folder. A skill grants nothing. A spec lists skills by name; one that lists any holds
  `skill_read` (`read_only`, surface-only, never offered to tickets, triage or the copilot
  except while it acts as that steward)
  and one that lists none does not. The run's system prompt carries each listed skill's
  name and description only; `skill_read` answers from the snapshot the run took at start.
  A script in a skill runs only as an argument of a shell tool the steward holds, on its
  host; the server never executes skill content. Each listed skill's content hash is part
  of the steward's effective hash (a missing skill hashes as missing), so editing or
  deleting a skill is an edit of every steward that lists it. Operators create, import,
  edit and delete skills, signed in at the dashboard; a save naming a skill that does not
  exist is refused, a skill deleted later leaves its stewards valid.
- **Triage** is the catalog steward for new tickets: tools = read-only minus sensitive plus
  `ticket_triage_verdict`; principal `user`-role scoped to the ticket's host with no user id;
  fixed verdicts; `triage.may_resolve` allows a closing verdict only on `origin="alert"`
  tickets **and** only if a read-only tool actually ran and succeeded on that ticket (read
  from the trail). It resolves (never closes). Mode comes from `VESTA_TRIAGE_ENABLED`
  (off → `off`) and `VESTA_TRIAGE_RESOLVE` (off → `shadow`, default). Triage may propose a
  suppression but never add one.
- **Ticket callbacks:** arming one is a command run given ahead (same preconditions as a
  command run, armed by an operator at the dashboard). Only for alert tickets whose subject is health sections
  of their own host; one live callback per ticket, 14 days, at most 3 runs that reached the
  host. A run starts on a fresh telemetry push; success is decided by the server (the
  ticket's sections healthy on a snapshot received after the run, via the alert recovery
  path), never by the model. A callback that ends unfixed is announced as `push`, opening no
  ticket and starting no steward.

## 11. Parental controls and privacy

- **The privacy line:** identity is named and governable; behaviour stays aggregated.
  `screen_time` is whole-machine minutes per calendar day (no users, apps, titles or
  sub-day timestamps, no health rule); `web_activity` carries host names only (no URLs,
  titles, or per-user attribution). No SIDs and no Microsoft-account email addresses on the
  wire; accounts are keyed by SAM/user name. `logon_failures` aggregates per account with a
  type breakdown and no source addresses. Browser extensions are deduplicated across users.
- **Web filtering: the server matches, the agent enforces dumbly.** Per host,
  `enforcement ∈ off | log_only | protect` and `history ∈ violations | full`. The agent
  collects `web_activity` only when the `policy` frame's per-host `collect` flag says so and
  learns nothing else; the server discards on insert whatever it did not ask for. Under
  `violations` unmatched domains are dropped on insert and stored `domains` are emptied;
  switching to `violations` purges that host's unmatched history immediately. A new host's
  history default is written at first contact (`VESTA_WEBFILTER_DEFAULT_HISTORY`, default
  `violations`) and never rewritten by later setting changes. Raising enforcement or
  switching to `full` goes through the confirm-gate on AI surfaces.
- Matching is suffix-based with layered lists (built-in seed, external lists fetched on a
  timer with a seed-only fallback, per-host custom `watch|block|allow` entries; `allow` wins
  on an equal-or-more-specific suffix). `flagged` is computed at insert time.
- Blocking writes a marker-delimited hosts-file block (`webfilter_apply`, atomic, hard cap
  10 000 domains, optional browser DoH policy) and removes only vesta's own block on clear.
  The server refuses over-cap lists (`ListTooLargeError` / `list_too_large`) rather than
  truncating; the alarm keeps working regardless. **Monitoring is the guarantee; blocking is
  best-effort** (admin rights, VPN, portable browsers, and the kill switch all defeat it).
- **Schedules** (`protect` only) may only add categories for a window, never remove or turn
  anything on; a host enters the schedule loop only by having an enabled window; pushes are
  hash-guarded and idempotent; the kill switch still wins; windows are wall-clock in a named
  zone; deleting the last window surfaces `drift` rather than reverting unattended.
- A bypass request is a ticket (`web_filter` category), granted by the operator's ordinary
  allow-and-push. There is no separate request entity.

## 12. Account governance

- One account-keyed tool family across Windows and Linux (`account_*`,
  `password_policy_set`); the inventory is the `local_accounts` section (refresh via
  `telemetry_collect`), with `kind`, `display`, `deny_logon` and a per-account `unsupported`
  map of capability verbs (`set_enabled`, `set_admin`, `deny_network`,
  `deny_remote_interactive`, `delete`, `session_lock`, `session_logoff`, `reset_password`)
  composed from account kind and host capability. Asymmetry is published as data.
- `SeDenyInteractiveLogonRight` is never offered. On Linux, `remote_interactive` = deny SSH
  via a vesta-owned `sshd_config.d` drop-in validated with `sshd -t` before reload; root is
  protected through the `unsupported` map; a `nologin` shell is reported, not rewritten.
- `password_policy` declares `applies_to: "local_only"` and the UI surfaces that limit.
- `powershell_exec`/`shell_exec` bypass the governance layer; that is a known limit of a
  shell, not something governance tries to close.

## 13. Distribution, releases and updates

- **Server image** `ghcr.io/t11z/vesta-server` (slim Python base), run with Compose; the
  SQLite file lives on a named volume. The image ships `docs/policy/` for the server-side
  policy mirror and the compiled dashboard; the runtime never needs Node, and the dashboard
  stage builds on the build host's platform, so a multi-arch image never runs Node emulated. The dashboard build
  output (`vesta_server/webui/dist/`) is never committed; a source checkout without a build
  fails with an instruction.
- **Agent assets** `vesta-agent-<tag>-<target>` with a `.sha256` beside each. The server
  auto-fetches the latest release binary per OS/arch on startup and on demand, **reading
  GitHub anonymously** (no credential on that path, ever), verifies the hash, caches
  atomically, and records the version in a sidecar. An operator-placed `VESTA_AGENT_BINARY`
  always wins; a private release repo must hand-place binaries. `VESTA_GITHUB_TOKEN` is used
  only to poll a private GHCR server image.
- **Two channels:** stable (non-prerelease releases, `:latest`/semver images) and dev
  (`v<next-patch>-dev.<run>` prereleases per `main` push, `:edge` image, old dev releases
  pruned — the prune step is required). Both go through one reusable workflow
  (`_release-artifacts.yml`) and the same publish gate (image smoke test + e2e against the
  exact release binary on Windows and Linux). `releases/latest` is the stable source because
  it excludes prereleases by construction.
- **Stable versions come from release-please,** one version for server, agent and dashboard
  together (they ship as one release and share the wire contract). PRs are squash-merged with
  the PR title as the commit subject; the title must be a Conventional Commit
  (`.github/workflows/pr-title.yml`, types from `release-please-config.json`), because
  release-please derives the bump and `CHANGELOG.md` from it. `CHANGELOG.md` is generated:
  release-please keeps a release PR open on `main`, and merging it tags `vX.Y.Z` and calls
  `release.yml`. Package manifests keep a placeholder version; the tag is stamped in at build.
- **Update campaigns:** a background loop detects newer agent releases and server image tags
  (GHCR, manifest digest pinned). Approving a campaign snapshots one exact artifact
  (`{version, url, sha256}` or digest); every trigger under it sends that snapshot only.
  Campaigns are eligibility-filtered by `(os, arch, desired channel)` (desired channel is
  per-agent server state, default `stable`), expire, can be revoked (in-flight calls are not
  recalled), and hold an agent after its attempt budget is spent (`paused` does not count;
  `disabled`/`blocked` do). On-connect rollout is opt-in (`VESTA_AGENT_ROLLOUT_ON_CONNECT`,
  default off). A campaign is measured against every agent ever seen connecting (durable
  `update_agents_seen`), not only those connected since start; it completes only when every
  eligible agent has *reported* the target version, and an agent known from telemetry whose
  platform was never recorded keeps it open. An accepted `agent_update` that comes back on a
  new connection with an older version counts as a failed attempt and is sent again. Server updates are detect-and-show-command: the operator runs the
  digest-pinned `docker compose` command; vesta never recreates its own container.
- **Fresh Linux installs** pin the operator-chosen arch from `SUPPORTED_TARGETS` into the
  install script (`curl … | sudo sh`, nonce-gated, single-use).

## 14. Storage, settings and backups

- **One SQLite file** (`vesta.sqlite`, WAL, `synchronous=NORMAL`), many stores, each with its
  own `aiosqlite` connection and `CREATE TABLE IF NOT EXISTS`. Schema evolution is
  `PRAGMA table_info` + `ALTER TABLE ADD COLUMN`, with backfills idempotent by content. No
  migration framework.
- **Writes are serialized in-process** by `store.write_lock()`: re-entrant per asyncio task,
  scoped per event loop. Never hold it across a sweep or an `await` that leaves the store
  (tunnel, model call, callback). Large prunes are chunked and take it per chunk.
  Multi-statement writers use `BEGIN IMMEDIATE`; `busy_timeout` remains the backstop for
  out-of-process writers.
- **No transaction outlives a store write.** An open write transaction holds SQLite's single
  writer slot, so one left behind by a failed or cancelled write locks every other store out
  ("database is locked") until its connection commits again. Every store method that commits
  carries `@store.writes`: it runs the method under `write_lock()` (chunked methods opt out
  with `hold_lock=False` and lock per chunk) and rolls back whatever transaction is still open
  when the outermost guarded call on that connection exits, by exception, cancellation or
  return. A module-level helper handed a connection guards inline. A test fails for any
  committing function without the guard.
- **Retired tables stay unread.** A database written while vesta had a Discord surface
  keeps `discord_identities`, `discord_link_claims`, `discord_pending_requests`,
  `ticket_channels`, `notification_messages` and the `discord_*` columns of
  `ticket_approvals`; no store reads or writes them, and their names are not reused.
- **No read outlives its call.** A store opens its connection with `store._open_connection`,
  whose cursors read the whole result inside `execute()`. A result left half-read pins a
  snapshot, and the next write on that connection then fails at once
  (`SQLITE_BUSY_SNAPSHOT`), which `busy_timeout` does not cover.
- **Retention:** snapshots and `events` ~30 days (pruned); chat history unlimited,
  manual-delete only (copilot conversations persist only after a turn settles; transient gate
  state never persists for the copilot); ticket trails unpruned; hardware history per its
  setting.
- Host removal (`inventory.purge_agent`, operator+) purges the host from every store, keeps
  fleet-wide rules, and refuses hosts pinned via env tokens.
- **Settings** resolve **DB override › environment › coded default** through `Settings`
  (`config.py`), validated before persist; reads are synchronous dict lookups. `CATALOG`
  declares each setting's type, validation and `lifecycle`: `live` (consumer reads through
  `Settings` on every use or has an apply hook), `restart`, or `env_only`. A setting is
  advertised as writable only if its consumer really reads through `Settings`. The dashboard
  lists only writable settings; env-only values are documented in `docs/setup.md`.
  - `env_only`: process-bind values, auth and identity secrets (operator/agent tokens, key
    material), and anything touching the agent wire contract.
  - `sensitive` is orthogonal: never serialised out (UI shows set/not set). Alert-channel
    secrets, the Anthropic key and gateway headers are sensitive DB-writable settings.
  - `backup_excluded` rows (Anthropic key, gateway headers) are stripped from every backup
    copy; after a restore they fall back to the environment.
  - A setting whose key changed is listed in `env_compat.RENAMED`: its old environment
    variable is read under the new key (the new one wins when both are set), and a stored
    override moves to the new key on load. A stored override for a key the catalog no
    longer has is dropped.
  - Every writable duration has an upper bound (100 years), so date arithmetic on it cannot
    overflow. A value above a setting's `max` that did not come through a dashboard write
    reads as `max`, not as the default.
  - Settings writes are superuser-only and currently write no audit event.
- **Secrets at rest are cleartext in the live database** (tokens' hashes aside), masked in
  every API response. Read access to `vesta.sqlite` is equivalent to holding them.
- **Backups:** `VACUUM INTO` on a timer and on demand into a local `backups/` directory
  (only finished files — the directory to sync, never the live DB), fanned out to optional
  HTTP/SFTP/FTP targets behind one `BackupDestination` interface. SFTP does not verify host
  keys. **Restore applies on next boot:** a staged, integrity-checked file is swapped in at
  the very start of the lifespan before any store opens, then the process exits and the
  container restart policy brings it back.

## 15. Naming transition (vesta ⇐ kenny)

- Everything current is named `vesta`/`VESTA_*`. The server reads no `KENNY_*` variable and
  refuses to start while one is set, naming the `VESTA_*` replacement for each — running on
  defaults the operator never chose (a fresh operator token, another database path) would
  fail silently. Agent release assets carry only the `vesta-agent-` prefix.
- The agent still reads a `KENNY_*` variable when its `VESTA_*` counterpart is unset
  (deprecation warning; `VESTA_*` wins on conflict, logged): an agent that loses its server
  cannot be reached to repair it.
- An older installation is adopted once: a `kenny.sqlite` beside a missing
  `vesta.sqlite` is renamed with its WAL files on start, dashboard overrides stored under a
  `KENNY_*` key move to the `VESTA_*` key, `kenny-backup-*` files stay listable and
  restorable, deny rules protect both service names, and existing Compose volumes keep their
  name.
- The agent migrates a host from the legacy layout by copying state, installing and starting
  the new service, and removing the old one only after the new one authenticated; otherwise it
  rolls back. The migration stays because agents may update from any older version.
- Installer bundles name the setup sidecar `vesta-agent.setup.json`; the agent also reads
  `kenny-agent.setup.json` from older bundles. Wire identifiers that predate the rename (the
  OAuth scope `kenny:mcp`, the mutual-auth transcript labels) are part of the contract and
  keep their names.
- Seams between producer and consumer names (image, asset names, variable names) are tested
  so the transition cannot drift silently.
