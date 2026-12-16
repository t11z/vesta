# Tickets

A **ticket** is one support case on one PC: a record you can read, search and act on from
the dashboard, with its own conversation with vesta. A family member with a vesta account
can open one for their own PC and talk it through with vesta; vesta diagnoses on that PC,
runs the safe steps itself, and asks you when something needs your say-so. Tickets also
come from alerts and from your own investigations.

This page is the operator's guide to tickets: what a ticket is, what vesta may do without
asking, and what is recorded. **Why it is built this way — the trust model, the four
controls that make handing tool use to a family member's message defensible — is stated in
`ARCHITECTURE.md`**, linked throughout; this page is about running it, not justifying it.

!!! warning "Consent and scope"
    This is for machines **you** administer, in a family setting, with the knowledge and
    consent of the people who use them. A `user` account only ever reaches the PCs *you*
    assign to it — see [Which PC a ticket is about](#which-pc-a-ticket-is-about) below.

## What a ticket is, and where it comes from

A ticket is one support conversation: a title, a state, the one PC it is about, a running
paraphrase of what happened, and a machine-readable trail of every message, tool call,
approval and state change underneath it. Three things can open one:

- **The dashboard.** Any signed-in account — including a scoped `user` — can open a ticket
  with **New ticket** in the [Inbox](dashboard.md#inbox).
- **An alert.** A genuine alert (not a recovery, not the digest) can open its own ticket
  automatically, so a Defender-disabled or a failing-disk notification arrives with
  somewhere to work it, not just a push you have to remember. An alert-origin ticket has no
  requester — it belongs to the fleet, not a person — so only an operator can see or drive it.
  **Which events do this is configurable** — the auto-ticket rules in
  [Rules → Auto-tickets](dashboard.md#auto-tickets) let you narrow it (e.g. stop offline PCs from
  opening tickets) or widen it (e.g. promote an inventory change, like a new local admin
  account, into one). See
  [Alerting → which events open a ticket](alerting.md#which-events-open-a-ticket-is-configurable).
  While a ticket for the same subject is still open, a repeat alert is recorded **on that
  ticket** instead of opening a second one, and is readable there — see
  [one open ticket per subject](alerting.md#one-open-ticket-per-subject).
- **An Ask vesta conversation** (a variant of the dashboard path). While you are investigating in the drawer, ask vesta to
  make a ticket out of it and it fills in the same form the Inbox's **New ticket** uses —
  title, description and host already written from what the conversation established. You
  correct it and press **Open ticket**; nothing is filed until you do, and what gets filed
  is what is in the fields, not what vesta first wrote. The ticket records, separately,
  which read-only checks had already run in that conversation. Vesta can propose a ticket
  and look for one that is already open; it cannot start, block, resolve or reassign one
  — that happens on the ticket itself. See
  [ARCHITECTURE.md §9](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#9-tickets).

The [Inbox](dashboard.md#inbox) is the queue of these tickets, and only of these tickets:
every row there is a ticket, and every row opens its ticket. A standing critical or warning
finding that no rule turned into a ticket is read on
[Fleet](dashboard.md#the-host-page) and [Today](dashboard.md#today) instead.

The dashboard is not just where you read, note and close a ticket — a ticket has its own
**conversation with vesta**, so the requester and an operator working someone else's ticket
can both work it from there. It lives in the ticket's activity stream, and in the Ask
vesta drawer while that ticket is open. See
[Ticket detail](dashboard.md#ticket-detail),
[ARCHITECTURE.md §9](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#9-tickets).

<figure markdown>
  ![The Inbox page, grouped by who a ticket is waiting on.](assets/screenshots/inbox.png)
  <figcaption>The Inbox: every ticket you can see, grouped by who it's waiting on — an operator+ sees the whole queue, a scoped user only ever their own.</figcaption>
</figure>

Every ticket is pinned to **exactly one PC**, decided the moment it is created and never
moved afterward — not by the requester, not by the assistant, and not by an operator
either: there is no route, no button and no tool that retargets a ticket. That is
deliberate: a ticket that could be quietly retargeted mid-conversation would undercut every
other guarantee on this page, and a problem worth a ticket is a problem on one machine. If
the wrong host was picked, cancel the ticket and open the right one. See
[ARCHITECTURE.md §9](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#9-tickets) for why the ticket is the
thing that actually exists.

## The lifecycle, in plain language

A ticket's lifecycle has two parts, shown together as one pill in the list and the detail
view: **where it is** and, while it is being worked, **who the ball is with**.

Where it is — one of five states:

| State | Meaning |
|---|---|
| `new` | Just created, nothing has happened yet. |
| `in_progress` | Being worked — by vesta, by you, or currently blocked on someone (see below). |
| `resolved` | The problem is fixed. Still reopenable. |
| `closed` | Done. **Terminal.** |
| `cancelled` | Withdrawn, by the requester or an operator. **Terminal.** |

Who the ball is with, while `in_progress` — a ticket can be **blocked on**:

| Blocked on | Meaning |
|---|---|
| *(none)* | Actively being worked, nobody is waiting on anyone. |
| `user` | Vesta is waiting on a reply from the person the ticket belongs to. |
| `approval` | A step needs **your** sign-off before it can continue. |
| `operator` | Vesta has done what it can on its own and is waiting on an operator to pick it up (including once it hits its per-ticket turn limit). |

**Nobody sets a block by hand.** Vesta blocks a ticket when it asks the requester
something or opens an approval gate, and the housekeeping sweep blocks one on `operator`
when it escalates. What an operator *can* do is clear a block — when the answer reached you
in the kitchen rather than in the ticket, or when you are picking up an escalated ticket. An
`approval` block is the exception on both sides: it ends with the decision or with the
gate's own timeout, never by someone declaring the wait over.

A ticket blocked on `user` or `operator` for a while gets one reminder
(`VESTA_TICKET_STALL_NUDGE_SECS`, default 2 days), and a `user` block still unanswered after
longer (`VESTA_TICKET_STALL_GIVEUP_SECS`, default 7 days) is re-blocked on `operator` — the
person it was waiting on did not answer, so a human needs to pick it up. `approval` never
gets nudged by this: it has its own clock, the approval TTL below.

**A ticket nobody works is eventually dropped.** If neither an operator nor the requester
touches a `new` or `in_progress` ticket for `VESTA_TICKET_ABANDON_SECS` (default 14 days),
the sweep cancels it and records *why* — the ticket reads "dropped, nobody worked on it"
rather than looking like somebody withdrew it. This is the last rung of the same ladder: remind, escalate, give up. Only people
count — vesta working away on a ticket by itself does not keep it alive — and a ticket
sitting on an approval gate is never dropped this way, because that wait has its own
timeout and ending the ticket would deny a live request as a side effect. Set the value to
`0` to switch it off.

A `resolved` ticket auto-closes after a while if nobody reopens it (`VESTA_TICKET_AUTOCLOSE_SECS`,
default 2 days) — a housekeeping sweep that runs alongside the alert and backup loops, not
anything the requester has to do. `closed` is final: reopening it is not possible, only the
`resolved` window before auto-close is the undo window.

These lifetimes — reminder, escalation, drop, auto-close — like the approval TTL below and
transcript retention, are set in [Admin → Tickets](dashboard.md#tickets) or in the
environment; a value saved in Admin wins.

An operator can call a ticket `resolved` from `new` or `in_progress` — including one
blocked on `approval` (a duplicate, or something that fixed itself before vesta got to it).
Resolving one that is still sitting on a pending approval request denies that request
rather than leaving it open: the sign-off is no longer meaningful once the ticket itself is
done. The requester can cancel their own ticket from `new` or `in_progress` at any time
(withdrawing it), and close it themselves once it is `resolved`.

<figure markdown>
  ![A ticket's detail view: the paraphrase, and what happened on the ticket.](assets/screenshots/ticket-detail.png)
  <figcaption>Ticket detail: the summary/resolution, and what happened — findings, what people wrote, what vesta changed, and the moves somebody decided, in order.</figcaption>
</figure>

## What vesta may do on its own, and what waits for you

Every tool vesta can call is one of three tiers — see [Tool reference](tools.md) for the
full breakdown. On the **ticket's own conversation** the rules below apply, enforced by
the `TicketPolicy` gate. Whoever is typing on a given turn (the ticket's own requester, or an operator working someone else's ticket from
the dashboard) decides which host-scope/capability-profile applies to *that* turn, but never
which host it targets — the target PC stays frozen:

- **Read-only** tools (looking at telemetry, listing processes, checking service status)
  run immediately.
- **Standard changes** — routine, reversible, low-blast-radius steps like flushing DNS or
  opening a remote-help session — run **autonomously**, with a trail row recording that
  they ran and why they were allowed to.
- **Normal changes** — everything else that changes state: running a shell command,
  installing or removing software, touching who may sign in to a PC — **always stop and
  wait for an operator**, no matter who is asking or what PC it is on.

This is a **property of the ticket's chat**, not of the tools themselves. Talking about a
ticket in the dashboard happens in the ticket's **Activity** stream — or in the **Ask
vesta** drawer, which shows the same conversation while the ticket is open and says so in
its scope chip — and that is the surface these rules apply to. A normal change vesta holds
there is decided on a card inline in the conversation. The drawer on any other page is the
global assistant, tied to no ticket, and it still confirms *both* change tiers exactly as it
always has. The chip is how you tell which context is in force.
See [Tool reference § the confirm-gate](tools.md#three-tiers-and-who-enforces-what) for the
surface-by-surface table, [ARCHITECTURE.md §5](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#5-tools-and-gates) for why the
tier and the gate are kept apart on purpose, and
[ARCHITECTURE.md §9](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#9-tickets) for how one assistant drives
every ticket conversation.

When a step needs you, vesta holds it on an **approval card** in the ticket's conversation,
with the exact tool and arguments.
The [Inbox](dashboard.md#inbox) says which ticket is waiting for one and the sidebar's
**Inbox badge** counts it from anywhere in the dashboard. Approvals are **persistent**:
they survive a server restart, and they expire after `VESTA_TICKET_APPROVAL_TTL_SECS`
(default 24 h) — an expiry counts as a denial, and vesta tells the requester so.

A gate is answered on the ticket page, on the card in its activity stream, and answering
it carries the conversation on from where the gate stopped it (see
[Ticket detail](dashboard.md#ticket-detail)). The card being decided carries the exact tool and its frozen arguments: a confirmation shown without the
call it confirms is a decision made without its evidence, and that rule is what fixes
*how* a gate may be presented, not which screen presents it.

## vesta looks first, before you are asked to

A ticket used to be a question put to you. Most of them did not need your judgement —
they needed somebody to go and check. So vesta now does that first, unprompted: the
moment a ticket is created, it runs **one read-only investigation** on that ticket's PC
and writes what it found into the ticket, before you ever open it.

The point is that the raw signal often cannot answer the question it raises. A Windows
event reading *"bad block on device \Device\Harddisk1"* is alarming by every measure —
new, high volume, disk-related — and means nothing at all if that PC has no `Harddisk1`.
Whether it does is not in the event. It is only on the machine.

**What an investigation may do is deliberately small:**

- **Read-only tools only**, and not even all of them: nothing that looks at somebody's
  screen, reads their files, or lists the sites they visited. Those need the person's
  consent, and nobody is present in an investigation to give it. Everything that changes
  a PC is simply not available to it.
- **One PC** — the one the ticket is about, frozen when the ticket was created.
- **A bounded number of steps** (`VESTA_TRIAGE_MAX_ITERATIONS`, default 8). An
  investigation that runs out does not guess: it produces no verdict, and the ticket
  stays open with whatever it did find.

It ends with a **verdict**, shown as what it means rather than as the word the server
files it under: **No problem found** (the report names something that is not on this PC),
**Known and harmless** (real but harmless, confirmed), **Already over**, **Needs action**
(a real problem — this always stays open for you), or **Unclear** (it could not tell, and
says what was missing). On a recurring reliability pattern it may also **suggest a
suppression rule** — a suggestion only; creating one stays yours.

### Letting vesta close what it checked

Off by default. With **Let triage resolve a ticket** (`VESTA_TRIAGE_RESOLVE`, in
**Admin → AI**) on, vesta may set a ticket to `resolved` itself — but only when all three
hold:

1. the verdict is one that can close anything (never *actionable* or *inconclusive*),
2. **a read-only check actually ran and actually succeeded** on that ticket, and
3. the ticket was opened by an alert, not by a person.

The second is the important one, and it is the server's own check, not vesta's word for
it: a conclusion reached by reasoning alone cannot close a ticket, however confident it
sounds. Only having *looked* can. How sure vesta says it is plays no part — a model's
stated confidence is not a measurement, and it is exactly the thing a plausible-but-wrong
answer would get right.

### What you see

<figure markdown>
  ![A ticket vesta investigated and resolved by itself: the RESOLVED BY VESTA chip, the phantom verdict, the finding, what was checked, and a one-click mute.](assets/screenshots/ticket-triage.png)
  <figcaption>An alert vesta looked into before anyone was asked to. The verdict, the
  evidence behind it, and the suppression it proposes — the whole answer without
  scrolling.</figcaption>
</figure>

The verdict lands on the ticket's timeline as a framed row: the verdict word, vesta's
one-sentence finding, and **what it checked** — the evidence sits with the verdict rather
than behind a click, because it is the reason to believe it. A verdict the server declined
to act on says why, which while the resolve switch is off is the most useful line on the
page: it tells you what would have happened with it on.

A ticket vesta resolved itself carries a **Resolved by vesta** chip next to its status, and
says so in the Inbox's DONE list too — so judging the hit rate is reading one list, not
opening every ticket. The chip goes away as soon as anyone moves the ticket: it describes
where the ticket stands now, not where it once did.

Where a verdict proposes muting a recurring event pattern, the row has a one-click button
that creates that suppression rule for that PC. Host-scoped on purpose — the investigation
looked at one machine and can only vouch for that one; widening a rule to the whole fleet
stays a separate decision in the [Reliability section](dashboard.md#reliability).

Nothing is closed outright: `resolved` keeps the full reopen window
(`VESTA_TICKET_AUTOCLOSE_SECS`, default 2 days), and you or the requester can put it back
to in-progress at any point in it. The verdict, its evidence and the fact that vesta
decided are all on the ticket's timeline.

Leave the switch off to keep every verdict as a recommendation — the investigation still
runs and still writes its findings, you just make the call. That is the sensible way to
start: read a few weeks of verdicts, then decide whether they earn the switch.

Turn the whole thing off with **Investigate new tickets automatically**
(`VESTA_TRIAGE_ENABLED`) in **Admin → AI**; tickets then arrive uninvestigated. It also
stays off while the AI master switch there is off, and without an Anthropic API key or an
AI gateway (Admin → AI, or `ANTHROPIC_API_KEY` / `ANTHROPIC_BASE_URL`) — there is nothing
to investigate with.

Triage is vesta's first [steward](dashboard.md#stewards), `triage`:
each investigation is one run, bound by the global steward switch and caps in **Admin → AI**
and recorded with its verdict and token usage in the steward run history
(`GET /api/stewards/runs?steward_id=triage`). Its host calls are audited as `steward:triage`
under that run's id; on the ticket's own timeline it still appears as triage. A ticket an
steward's own action opened is never investigated, and neither is any new ticket on a machine
a steward changed in the last 6 hours — an alert the change raised opens such a ticket — so
one steward's effect cannot start another. That skip is recorded in the run history as a
*skipped* triage run naming the steward and the run that made the change. An investigation
does not read the machine's browsing history: a snapshot handed to it leaves the
`web_activity` section out.

See [ARCHITECTURE.md §10](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#10-unattended-work-stewards) for the reasoning and the three
controls that bound it, and
[ARCHITECTURE.md §10](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#10-unattended-work-stewards) for stewards.

## Operator approval vs. user consent — two different questions

A held step can be waiting on one of two different things, and they are not
interchangeable:

- **Operator approval** asks *"should the fleet change this way?"* — the security
  question. Only **you** (operator or superuser) can grant it, and the requester can never
  approve their own ticket's step, however routine it looks.
- **User consent** asks *"may vesta look at this person's screen, files, or browsing?"* —
  the privacy question, for `screen_capture`, `remotehelp_start`, `fs_read` and
  `web_activity_query`. Only the **ticket's requester** — the person it actually concerns —
  can grant it. **You cannot grant it on their behalf, even as the operator**: consent for
  someone else's privacy is not yours to give, and vesta refuses the attempt the same way
  it refuses a requester approving their own change.

If a single tool call needs both (opening remote help is a `standard_change` *and*
privacy-sensitive), consent is asked first; once it is answered, the call re-enters the
gate and — if it also needs an operator — asks for that next. A ticket only ever has **one**
open ask at a time. See [ARCHITECTURE.md §4](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#4-trust-and-authentication) for consent as an axis
separate from authorization.

## Which PC a ticket is about

A ticket is about exactly one machine, and that machine is fixed before the ticket exists
— nothing said afterwards can move it ([ARCHITECTURE.md §4](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#4-trust-and-authentication),
control 1). vesta never infers it from the wording: **New ticket** asks for the host, and
offers only what the account may reach. A scoped `user` account reaches only the hosts
assigned to it in **Users → (a user) → Host scope**; an operator or superuser reaches the
whole fleet.

## Capability profiles

A **capability profile** is a named, per-account tool allowlist — it only ever *narrows*
what an account's role would otherwise allow, never widens it. Set it per user in
**Users → (a user) → Capability profile**.

| Profile | Roughly |
|---|---|
| `self-service-basic` | Diagnose your own PC, plus the standard changes (flush DNS, open remote help). No shell, no file reads, no browsing history, no account changes. |
| `power-user` | Also files, event log, screen captures, and package install/uninstall/update. Still no shell, no agent updates, no account governance. |
| `operator` | Unrestricted — today's behavior. |
| *(none set)* | Role default — the profile column is nullable on purpose. |

A profile applies everywhere that account acts — ticket conversations and MCP alike — and it is
checked **twice**: the disallowed tool is not even offered to the model, and dispatch
refuses it again if it somehow got called anyway. See
[ARCHITECTURE.md §4](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#4-trust-and-authentication) for why this is a profile column rather than a
fourth role.

## What is recorded, and what is not

Every ticket keeps two things: a **paraphrase** — the running summary and resolution you
read in the dashboard — and a **machine-readable event trail**: every message, tool call
(with its arguments), approval, consent and state change, in order, timestamped and
attributed. It is never pruned.

The trail is the audit, not the page. Ticket detail reads it as one stream of sentences —
findings, what people wrote, what vesta looked at and changed, and vesta's replies unless
**Without replies** hides them — and every line opens onto the trail rows it stands for,
each with the arguments the call ran with; **Full trail** shows every row. What the
stream leaves out is machine bookkeeping (the
`work started` transition, the `waiting for a reply` block, a stall reminder) and the
individual read-only calls, which are condensed into one plain sentence naming what was
checked. Nothing is lost: every line in the stream knows which trail rows it stands
for, and a row it does not show is one the server named as bookkeeping — see
[ARCHITECTURE.md §9](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#9-tickets).

**A `message` row carries the actual wording.** A message typed into the ticket's
conversation, and every reply vesta sends, carries its verbatim text in the trail, so it
survives a restart and a raw-transcript prune and reads back exactly as written. Tickets
from vesta's former Discord surface are the exception: their family members' messages were
stored as a short summary only, and the ticket says so instead of showing the summary as if
someone had typed it. See
[ARCHITECTURE.md §9](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#9-tickets). One
practical consequence: the trail is never pruned, so it grows with how much a ticket's
conversation is used — there is no knob to bound that.

**Stored is not the same as shown.** Vesta's replies live in the trail and show in the
ticket's activity stream; what the record — the stream with replies hidden — *shows* of a turn
is a line vesta writes for it, one or two sentences saying what it found or changed, because
the conversation itself is legible with replies shown and the record is not a second
transcript of it
([ARCHITECTURE.md §9](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#9-tickets)).

The **raw transcript** — the verbatim back-and-forth vesta needs only to resume a ticket
after a restart — is working state, not the record. It is pruned after
`VESTA_TICKET_RETENTION_DAYS` (default 30 days) once a ticket is closed. Nothing about the
ticket, its summary, or its audit trail depends on the transcript still existing; deleting
it loses nothing you would ever need to read back.

Screenshots, file contents, event-log text and browsing history are shown only in the
authenticated dashboard. Anything vesta's ticket conversation hands to a transport other
than the dashboard is the same paraphrase with a link back to the ticket, never the content
itself ([ARCHITECTURE.md §4](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#4-trust-and-authentication)).

## See also

- [`dashboard.md`](dashboard.md) — the Inbox, its inline approval gates, and the Admin →
  Tickets and AI sections, widget by widget.
- [`tools.md`](tools.md) — the three tool tiers and the full confirm-gate table.
- [`alerting.md`](alerting.md) — how an alert opens a ticket and how to configure which ones do.
- [ARCHITECTURE.md §4](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#4-trust-and-authentication) — the four
  controls on a household member's ticket conversation.
- [ARCHITECTURE.md §5](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#5-tools-and-gates) — the tier belongs to the tool, the
  gate to the surface.
- [ARCHITECTURE.md §9](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#9-tickets) — the ticket is the
  entity.
- [ARCHITECTURE.md §4](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#4-trust-and-authentication) — capability profiles as a third
  authorization axis.
- [Alerting → which events open a ticket](alerting.md#which-events-open-a-ticket-is-configurable) — operator-configurable
  auto-ticket rules.
- [ARCHITECTURE.md §9](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#9-tickets) — the ticket conversation and
  verbatim trail wording.
- [ARCHITECTURE.md §9](https://github.com/t11z/vesta/blob/main/ARCHITECTURE.md#9-tickets) — why the
  ticket shows findings while the trail, complete and one tab away, stays the audit.
