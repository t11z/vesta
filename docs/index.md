# vesta

**Self-hosted remote administration _and fleet monitoring_ for Windows and Linux, driven by
Claude (MCP) and a web dashboard.**

vesta administers a small fleet of Windows and Linux machines from one place: pushed telemetry
with server-side health rules and alerting, capability tools that act on a host, account
governance, a web filter and screen time, and a ticket queue the people who use those machines
can open themselves. Operate it through Claude over MCP, through the built-in chat, or by hand
in the console. It is for the machines **you** administer, with the consent of the people who
use them — family PCs, a home lab, a small office.

<figure markdown>
  ![The Today page](assets/screenshots/today.png)
  <figcaption>The Today page — the fleet in one sentence, with the items that need attention ranked by consequence. See the <a href="dashboard/">dashboard reference</a> for the full tour.</figcaption>
</figure>

```mermaid
flowchart LR
  Operator(("Operator"))
  Claude["Claude<br/>(local client, optional)"]
  subgraph Server["vesta-server (cloud)"]
    UI["Dashboard + Chat"]
    MCP["MCP endpoint /mcp"]
    Tunnel["Agent tunnel /agent/ws"]
    Store[("Telemetry store<br/>SQLite")]
  end
  Agent["vesta-agent (Windows / Linux host)<br/>PowerShell / shell · winget · systemd<br/>filesystem · screenshot · collectors"]

  Operator -->|https dashboard + chat| UI
  Operator --> Claude -->|MCP, OAuth| MCP
  UI --> Tunnel
  MCP --> Tunnel
  Tunnel <-->|WSS, agent dials out| Agent
  Agent -->|telemetry push| Store
  Store --> UI
```

- **vesta-server** (Python / FastMCP) — MCP endpoint for Claude, the agent tunnel, the
  telemetry store (SQLite), and the operator dashboard. One ASGI app, one port.
- **vesta-agent** (Rust, single binary) — runs on each managed host, Windows or Linux, dials
  **out** to the server (NAT/firewall friendly), executes tool calls in the user's session,
  and pushes health snapshots.

## Where to next

<div class="grid cards" markdown>

- :material-rocket-launch: **[Setup & operations](setup.md)** — host the server, configure TLS
  and environment, build & distribute the agent.
- :material-book-open-variant: **[User guide](user-guide.md)** — operator workflows: dashboard,
  chat, running tools, onboarding and updating agents.
- :material-view-dashboard-outline: **[Dashboard reference](dashboard.md)** — every tab, widget,
  menu, and popup in the fleet console, with screenshots.
- :material-chart-box-outline: **[Telemetry reference](telemetry.md)** — every section the agent
  reports and the server-side health rule that grades it.
- :material-tools: **[Tool reference](tools.md)** — the capability and orchestration tools Claude
  can call, and the confirm-gate.
- :material-shield-account-outline: **[Parental controls](parental-controls.md)** — web activity,
  the web filter, and screen time.
- :material-bell-alert-outline: **[Alerting & digests](alerting.md)** — push alerts, the weekly
  digest, and disk/battery forecasts.
- :material-file-document-outline: **[Wire protocol](protocol.md)** — the agent⇄server contract
  (single source of truth, round-tripped by both sides).
- :material-sitemap: **[Architecture](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md)** — how vesta is built and the rules a change must keep.

</div>

## Contributing

vesta is open source under **[AGPL-3.0-only](https://github.com/t11z/vesta/blob/main/LICENSE)**.
See **[CONTRIBUTING](https://github.com/t11z/vesta/blob/main/CONTRIBUTING.md)**,
the **[Code of Conduct](https://github.com/t11z/vesta/blob/main/CODE_OF_CONDUCT.md)**, and the
**[Security policy](https://github.com/t11z/vesta/blob/main/SECURITY.md)** (report
vulnerabilities privately). Questions and ideas go to
**[Discussions](https://github.com/t11z/vesta/discussions)**.
