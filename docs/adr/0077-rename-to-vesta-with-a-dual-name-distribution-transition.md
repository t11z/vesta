# 0077. Rename to vesta, with a dual-name transition for distribution

- Status: proposed
- Boundary moved: **the deployment/distribution shape** — the repository, the server image and
  the agent release assets take the name vesta, and the release workflow publishes every agent
  binary under the old and the new asset name until the old one is retired.
- Amends: [ADR-0010](0010-containerization-and-ghcr.md), [ADR-0015](0015-agent-binary-auto-fetch.md)
- Date: 2026-12-06

## Context and Problem Statement

The project is renamed from kenny to vesta, and the repository moved from `nullthrone/kenny` to
`t11z/vesta`. GitHub redirects the repository's git and API URLs, so a server that reads releases
from `nullthrone/kenny` anonymously (ADR-0057) still reaches them. Three bindings do not follow
the move:

- **The server image.** GHCR packages belong to an owner, not a repository. The release workflow
  pushes to `ghcr.io/<repository_owner>/kenny-server`, which after the move resolves to
  `ghcr.io/t11z/kenny-server`, an older package that no repository is linked to. Servers poll
  `ghcr.io/nullthrone/kenny-server` (ADR-0040), which receives nothing further.
- **The agent asset names.** Servers find the agent binary in a release by the pattern
  `kenny-agent-*` (ADR-0015). Renaming the assets alone would leave every installed server
  without new agents.
- **Names that live on the hosts.** The Windows service, `%ProgramData%\kenny`, the named pipes,
  the tray's Run value, the systemd unit, the cached binary names and every `KENNY_*` variable
  are state on machines and in operators' compose files. The transcript labels
  `kenny-mutual-auth-v1/-v2` are part of the wire contract (ADR-0022, ADR-0076).

The question is which names change now and how installed servers and agents get through it.

## Considered Options

- **A. Rename the product and its distribution now; keep host-side identifiers.** Repository,
  docs, UI, server image and agent assets are named vesta; the asset rename runs through a
  dual-name transition; identifiers stored on hosts and in operator configuration stay.
- **B. Rename everything in one step**, including `VESTA_*` variables with a `KENNY_*` fallback
  and a self-update migration of service, paths and pipes on every host.
- **C. Keep all artifact names**, rename only the prose.

## Decision Outcome

Chosen option: **A**, because it fixes the bindings that break silently (image and assets)
without touching state on any host. B couples the brand change to a migration that, if it fails
on one machine, leaves that machine unreachable; C keeps publishing under a name the project no
longer carries and leaves the image problem unsolved.

- **Repository and docs:** `https://github.com/t11z/vesta`, documentation at
  `https://t11z.github.io/vesta/`.
- **Server image:** `ghcr.io/t11z/vesta-server`, named `<repository>-server` and linked to
  `t11z/vesta` through the `org.opencontainers.image.source` label that the workflow's metadata
  step sets. The maintainer makes the package public once after its first push. The packages
  `ghcr.io/nullthrone/kenny-server` and `ghcr.io/t11z/kenny-server` receive no further pushes;
  existing tags stay pullable.
- **Agent assets:** `vesta-agent-<tag>-<target>`. Until the transition ends, the release
  workflow attaches the same bytes a second time as `kenny-agent-<tag>-<target>`, each name with
  its own `.sha256`. The server accepts both prefixes and prefers `vesta-agent-`.
- **End of the transition:** release 3.0.0 stops publishing the `kenny-agent-` names and removes
  the legacy prefix from the server in the same change. Servers older than the rename then stop
  receiving new agents; until then they keep working without intervention.
- **Migration of an installed server:** the operator switches the compose `image:` to
  `ghcr.io/t11z/vesta-server` (and drops an explicit `KENNY_SERVER_IMAGE_REF` or
  `KENNY_GITHUB_REPO` that names the old location). Without that step the server keeps running
  and serving agents but never reports a newer server version. The first release after the
  rename states this in its notes.
- **Unchanged:** the wire contract, `KENNY_*` variables, host-side identifiers (service, unit,
  paths, pipes, registry values, binary and cache file names), the data file names, the source
  directories and package names (`kenny_server`, crate `kenny-agent`).

### Consequences

- Good, because no installed agent or server needs a coordinated step to keep working.
- Good, because the image and asset names the server looks for are tested against what the
  workflow publishes, so a later rename cannot drift silently.
- Bad, because the product is called vesta while operators configure `KENNY_*` variables and see
  `kenny-agent` in the service list. Renaming those is a host migration and needs its own record.
- Bad, because every release until 3.0.0 carries each agent binary twice.

## More Information

ADR-0040 (update detection), ADR-0048 (dev channel, which publishes through the same workflow
and therefore creates the new package on its first run), ADR-0057 (anonymous reads, which is
why the repository redirect is enough for agent distribution).
