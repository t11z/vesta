# 0077. Rename to vesta, with a dual-name transition for distribution, configuration and hosts

- Status: accepted
- Boundary moved: **the deployment/distribution shape** — the repository, the server image, the
  agent release assets, the configuration variables and every identifier on a managed host take
  the name vesta; old names stay readable until the transition ends, and installed agents move
  their own service and state.
- Amends: [ADR-0010](0010-containerization-and-ghcr.md), [ADR-0013](0013-agent-windows-service-and-self-update.md),
  [ADR-0015](0015-agent-binary-auto-fetch.md), [ADR-0031](0031-linux-agent-support.md)
- Date: 2026-12-06

## Context and Problem Statement

The project is renamed from kenny to vesta, and the repository moved from `nullthrone/kenny` to
`t11z/vesta`. GitHub redirects the repository's git and API URLs, so a server that reads releases
from `nullthrone/kenny` anonymously (ADR-0057) still reaches them. Everything else that carries
the name does not follow by itself:

- **The server image.** GHCR packages belong to an owner, not a repository. The workflow pushes
  to `ghcr.io/<repository_owner>/kenny-server`, which after the move resolves to an older,
  unlinked `ghcr.io/t11z/kenny-server`; servers poll `ghcr.io/nullthrone/kenny-server` (ADR-0040).
- **The agent asset names.** Servers find the agent binary by the pattern `kenny-agent-*`
  (ADR-0015).
- **Configuration.** Operators set `KENNY_*` variables in compose files and on agents; the
  dashboard persists live settings under those names (ADR-0032).
- **Hosts.** The Windows service, `%ProgramFiles%\kenny`, `%ProgramData%\kenny` (keys, pins,
  control file, setup and shell policy), the named pipes, the tray's Run value, the systemd unit
  and `/opt|/etc|/var/lib|/var/log/kenny` are state on every managed machine. Agents move only
  through the self-update path (ADR-0013), one at a time, on their own schedule.

The question is how far the rename goes and how installed servers and agents get through it.

## Considered Options

- **A. Rename product and distribution now; keep configuration and host identifiers.**
- **B. Rename everything, each part with a transition that keeps the old name readable.**
- **C. Keep all artifact names**, rename only the prose.

## Decision Outcome

Chosen option: **B**, because a product whose operators configure `KENNY_*` and see
`kenny-agent` in their service list has not been renamed, and every part can move without a
coordinated step on the operator's side if the old name stays readable for a while. A leaves the
split permanent; C leaves the image problem unsolved.

- **Repository and docs:** `https://github.com/t11z/vesta`, documentation at
  `https://t11z.github.io/vesta/`.
- **Server image:** `ghcr.io/t11z/vesta-server`, named `<repository>-server` and linked to the
  repository by the `org.opencontainers.image.source` label the metadata step sets. The
  maintainer makes the package public once after its first push. The old packages receive no
  further pushes; their tags stay pullable.
- **Agent assets:** `vesta-agent-<tag>-<target>`, each binary attached a second time as
  `kenny-agent-<tag>-<target>` with its own `.sha256`. The server accepts both prefixes and
  prefers `vesta-agent-`.
- **Configuration:** every variable is `VESTA_*`. Server and agent read the `KENNY_*` name when
  the `VESTA_*` one is unset and log a deprecation warning naming the replacement; when both are
  set, `VESTA_*` wins and the conflict is logged. Persisted live settings move to their new keys
  in a store migration.
- **Code layout:** directories, the Python package and the crate are `vesta-server`,
  `vesta_server`, `vesta-agent` and `vesta-web`.
- **Server data:** the default database is `vesta.sqlite`. On start, a server that finds no
  `vesta.sqlite` but a `kenny.sqlite` next to it renames it (with its `-wal`/`-shm` files) before
  opening it. The compose template names its volume `vesta-data`; an existing installation keeps
  the volume name it already has.
- **Hosts:** the agent's service, unit, directories, files, pipes, mutex and Run value are named
  `vesta`/`vesta-agent`. The first agent release with these names migrates a host it finds in the
  old layout: it copies state to the new locations, installs and starts the new service, and the
  old service removes itself only after the new one has authenticated to the server; if that does
  not happen within a bounded time, the new service is removed and the old one keeps running. The
  deny rules protect both names. The migration ships in its own release, after the others, and is
  exercised end to end on Windows and Linux in CI before it is published.
- **Kept:** the transcript labels `kenny-mutual-auth-v1/-v2`. They are part of the wire contract
  (ADR-0022, ADR-0076); renaming them would break every handshake between old and new peers and
  buys nothing an operator sees.
- **End of the transition:** release 3.0.0 stops publishing `kenny-agent-` assets, drops the
  legacy asset prefix and the `KENNY_*` fallback. The host migration stays until a later record
  removes it, because an agent may update from any older version.
- **Operator step:** switch the compose `image:` to `ghcr.io/t11z/vesta-server`. Without it the
  server keeps running and serving agents but never reports a newer server version. The first
  release after the rename states this in its notes.

### Consequences

- Good, because no installed agent or server needs a coordinated step to keep working.
- Good, because image, asset names and variable names are tested against the places that consume
  them, so the transition cannot drift silently.
- Bad, because the host migration replaces a running service on every machine; a fault there
  cuts the machine off until someone is at it. The handoff and rollback above, and the e2e gate,
  are the mitigation.
- Bad, because until 3.0.0 every release carries each agent binary twice and both names of every
  variable are read.

## More Information

ADR-0032 (live settings), ADR-0040 (update detection), ADR-0048 (dev channel, which creates the
new package on its first run), ADR-0057 (anonymous reads, why the repository redirect suffices).

## Update (2026-12-08): the transcript labels end with their transcript forms

The labels `kenny-mutual-auth-v1` and `kenny-mutual-auth-v2` are not renamed on their own. Each
label is the domain-separation prefix of one transcript form, signed by both sides in the
handshake (ADR-0022, ADR-0076): changing it is a new transcript, which a peer on the old label
rejects. Such a break is paid for only by a real protocol change.

- **Existing forms keep their label** for as long as the server accepts that form. A form leaves
  with its label, never the label alone.
- **The next transcript form** takes a label that names no product, `agent-mutual-auth-v<n>`
  continuing the existing numbering (the next one is `agent-mutual-auth-v3`), and not
  `vesta-mutual-auth-…`. A later rename of the product then does not touch the wire contract.
- **During the transition** the server accepts the old form and its `kenny-` label next to the
  new one, as it accepts v1 next to v2 today, until a later record retires the old form.
- Until then `kenny-` in the labels is an internal identifier that no operator sees.
