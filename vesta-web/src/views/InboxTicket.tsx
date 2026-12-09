import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { useAiFeature } from "../api/aiStatus";
import type { Me } from "../api/types";
import EmptyState from "../components/EmptyState/EmptyState";
import Loading from "../components/Loading/Loading";
import Page from "../components/Page/Page";
import Panel from "../components/Panel/Panel";
import Status from "../components/Status/Status";
import Tabs, { tabPanelProps } from "../components/Tabs/Tabs";
import AuditTrail from "./ticket/AuditTrail";
import InlineEditField from "./ticket/InlineEditField";
import LinkedAlerts, { type TicketAlertsResponse } from "./ticket/LinkedAlerts";
import NoteComposer from "./ticket/NoteComposer";
import StewardCallback from "./ticket/StewardCallback";
import TicketActions from "./ticket/TicketActions";
import Timeline from "./ticket/Timeline";
import { formatAge } from "./inbox/age";
import { actorLabel } from "./ticket/eventFormat";
import { chatStore } from "../chat/chatStore";
import { ASK_VESTA_OPEN_EVENT } from "./host/askVesta";
import { TICKET_TURN_EVENT } from "../chat/ticketTurn";
import {
  ticketAlertsKey,
  ticketApprovalKey,
  ticketEventsKey,
  ticketKey,
  ticketTimelineKey,
} from "./ticket/queries";
import { ticketStatusChip } from "./ticket/statusChip";
import type {
  DirectoryUser,
  Ticket,
  TicketEvent,
  TicketVocabulary,
  TicketApproval,
  TimelineEntry,
} from "./ticket/types";
import styles from "./ticket/InboxTicket.module.css";

type ActivityTab = "analysis" | "audit";

const ACTIVITY_TABS: { key: ActivityTab; label: string }[] = [
  { key: "analysis", label: "Analysis" },
  { key: "audit", label: "Audit" },
];

interface ApprovalsListResponse {
  approvals: TicketApproval[];
}
interface DirectoryResponse {
  users: DirectoryUser[];
}

/**
 * `#/inbox/ticket/:id` — status, origin, the alerts this ticket is about and
 * whether they still hold, what happened on it, the gate, every lifecycle
 * action, and a note field.
 *
 * What happened is shown twice over, and the difference is the point.
 * *Analysis* is the ticket read as a story: findings, what people said, what
 * vesta changed — each already a sentence, composed by the server
 * (`ticket_timeline.py`). *Audit* is the trail itself, every row with the
 * arguments a call ran with (ADR-0046). Neither is a permission boundary; the
 * server applies the same ownership check to both.
 *
 * Talking to vesta about the ticket happens in the Ask vesta drawer, which
 * binds to this ticket while the page is open (`chatStore.openForTicket`) and
 * runs under the ticket's own gate (ADR-0050). The only composer here is the
 * note, because a note is a thing you write *onto* a ticket rather than a
 * conversation you have about it.
 *
 * Nothing on this page talks back to vesta — not the gate either. A ticket
 * waiting on an approval says so, and the decision is made in the drawer,
 * beside the frozen call and in the conversation the gate interrupted. What
 * ADR-0059 requires of that decision is unchanged and is still met: it is made
 * next to the call it would run, never beside a title in a list.
 */
export default function InboxTicket() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<ActivityTab>("analysis");

  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api.get<Me>("/api/me"),
  });
  const isOperator = me.data ? me.data.role !== "user" : false;
  // The same answer the shell gates the drawer on: the decision is made there,
  // so with the assistant switched off there is nowhere to make it.
  const assistantOn = useAiFeature("ticket_assistant");

  const directory = useQuery({
    queryKey: ["users", "directory"],
    queryFn: () => api.get<DirectoryResponse>("/api/users/directory"),
    enabled: isOperator,
  });

  const vocabulary = useQuery({
    queryKey: ["tickets", "vocabulary"],
    queryFn: () => api.get<TicketVocabulary>("/api/tickets/vocabulary"),
    staleTime: Infinity,
  });

  const ticket = useQuery({
    queryKey: id ? ticketKey(id) : ["ticket", "missing"],
    queryFn: () => api.get<Ticket>(`/api/tickets/${id}`),
    enabled: !!id,
  });

  const alerts = useQuery({
    queryKey: id ? ticketAlertsKey(id) : ["ticket", "missing", "alerts"],
    queryFn: () => api.get<TicketAlertsResponse>(`/api/tickets/${id}/alerts`),
    enabled: !!id,
  });

  const timeline = useQuery({
    queryKey: id ? ticketTimelineKey(id) : ["ticket", "missing", "timeline"],
    queryFn: () =>
      api.get<{ entries: TimelineEntry[] }>(`/api/tickets/${id}/timeline`),
    enabled: !!id,
  });

  // The raw trail is fetched only when somebody asks for it: it is the larger
  // of the two and the one nobody reads by default.
  const events = useQuery({
    queryKey: id ? ticketEventsKey(id) : ["ticket", "missing", "events"],
    queryFn: () =>
      api.get<{ events: TicketEvent[] }>(`/api/tickets/${id}/events`),
    enabled: !!id && tab === "audit",
  });

  const isBlockedOnApproval = ticket.data?.blocked_on === "approval";

  const approvals = useQuery({
    queryKey: id ? ticketApprovalKey(id) : ["approvals", "missing"],
    queryFn: () =>
      api.get<ApprovalsListResponse>(`/api/approvals?ticket_id=${id}`),
    enabled: !!id && isBlockedOnApproval,
  });
  const openApproval = approvals.data?.approvals.find(
    (a) => a.status === "pending",
  );

  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api.patch<Ticket>(`/api/tickets/${id}`, body),
    onSuccess: () => refetchTicket(),
  });

  function refetchTicket() {
    if (!id) return;
    void queryClient.invalidateQueries({ queryKey: ticketKey(id) });
    void queryClient.invalidateQueries({ queryKey: ticketTimelineKey(id) });
    void queryClient.invalidateQueries({ queryKey: ticketEventsKey(id) });
  }

  function refetchApproval() {
    if (!id) return;
    void queryClient.invalidateQueries({ queryKey: ticketApprovalKey(id) });
  }

  const loaded = ticket.data;

  // Hand the drawer everything it needs to be *this ticket's* chat: which
  // endpoint, which host the turn is frozen to, whether there is a thread to
  // mirror into, and whether a decision is outstanding. Re-bound on every
  // change so the drawer is never working from a stale answer to the last
  // question; binding the same ticket again keeps a live transcript.
  useEffect(() => {
    if (!loaded) return;
    chatStore.openForTicket({
      id: loaded.id,
      number: loaded.number,
      agentId: loaded.agent_id ?? "",
      discordThread: !!loaded.discord_thread,
      assistantAvailable: loaded.assistant_available,
      gate: openApproval
        ? {
            id: openApproval.id,
            tool: openApproval.tool,
            args: openApproval.args,
            agentId: openApproval.agent_id,
            toolClass: openApproval.tool_class,
          }
        : null,
    });
  }, [loaded, openApproval]);

  // A turn run from the drawer writes to this ticket's trail as it goes. The
  // drawer cannot reach this page's query client, so it says which ticket
  // moved and the page reads the durable record back — the transcript in the
  // drawer is the live view, the timeline below is the record.
  useEffect(() => {
    function onTurn(event: Event) {
      const detail = (event as CustomEvent<{ ticketId: string }>).detail;
      if (!id || detail?.ticketId !== id) return;
      refetchTicket();
      refetchApproval();
    }
    window.addEventListener(TICKET_TURN_EVENT, onTurn);
    return () => window.removeEventListener(TICKET_TURN_EVENT, onTurn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!id) return null;

  if (ticket.isError) {
    return (
      <Page>
        <EmptyState
          title="Could not load this ticket"
          message={(ticket.error as Error).message}
        />
      </Page>
    );
  }

  if (!ticket.data) {
    return (
      <Page>
        <Loading>Loading the ticket…</Loading>
      </Page>
    );
  }

  const t = ticket.data;
  const status = ticketStatusChip(t);
  const createdAgeSeconds = (Date.now() - Date.parse(t.created_at)) / 1000;
  const requesterLabel =
    t.requester_user_id === null
      ? "an alert"
      : actorLabel(`user:${t.requester_user_id}`, directory.data?.users);
  const requesterDisplayName =
    t.requester_user_id === null ? undefined : requesterLabel.toLowerCase();

  const header = (
    <>
      <div className={styles.head}>
        <div className={styles.headText}>
          <div className={styles.headLine}>
            <span className={`ts-label ${styles.number}`}>
              Ticket #{t.number}
            </span>
            <Status tone={status.tone}>{status.label}</Status>
            {t.resolved_by === "triage" && (
              // Said in the header, not only on the timeline where it scrolls: a
              // ticket nobody looked at was still decided by something, and the
              // reader has to know which before they read anything else. The
              // reopen button below is the ordinary `resolved -> in_progress`
              // affordance — no special case needed to disagree with it.
              <Status tone="neutral" className={styles.auto}>
                Resolved by vesta
              </Status>
            )}
          </div>
          <h1 className={styles.title}>{t.title}</h1>
          <div className={styles.meta}>
            opened {formatAge(createdAgeSeconds)} ago by {requesterLabel} via{" "}
            {t.origin}
            {t.agent_id ? ` · ${t.agent_id}` : ""}
          </div>
        </div>
        <TicketActions ticket={t} onMutated={refetchTicket} />
      </div>
      <Tabs
        tabs={ACTIVITY_TABS}
        value={tab}
        onChange={setTab}
        label="What happened on this ticket"
        idBase="ticket"
      />
    </>
  );

  const aside = (
    <>
      <Panel title="Details" flush>
        <div className={styles.fields}>
          <InlineEditField
            label="Title"
            value={t.title}
            saving={patch.isPending}
            onSave={(value) => patch.mutate({ title: value })}
          />
          <InlineEditField
            label="Priority"
            value={t.priority}
            displayValue={
              t.priority.charAt(0).toUpperCase() + t.priority.slice(1)
            }
            options={vocabulary.data?.priorities}
            saving={patch.isPending}
            onSave={(value) => patch.mutate({ priority: value })}
          />
          <InlineEditField
            label="Host"
            value={t.agent_id ?? ""}
            displayValue={t.agent_id ?? "no host yet"}
            saving={false}
            readOnly
          />
          <InlineEditField
            label="Category"
            value={t.category ?? ""}
            displayValue={t.category ?? "uncategorised"}
            options={
              vocabulary.data ? ["", ...vocabulary.data.categories] : undefined
            }
            saving={patch.isPending}
            onSave={(value) => patch.mutate({ category: value || null })}
          />
        </div>
      </Panel>
      {alerts.data && <LinkedAlerts data={alerts.data} />}
      {isOperator && id && (
        <StewardCallback ticketId={id} onMutated={refetchTicket} />
      )}
    </>
  );

  return (
    <Page header={header} headerClassName={styles.wash} aside={aside}>
      {openApproval && assistantOn && (
        // Said, not offered. The card that can answer this is in the drawer,
        // bound to this ticket by the effect above; this button only opens it,
        // which is why it is the one thing on the page that still points there.
        <div className={`ts-callout ${styles.waiting}`}>
          <span>
            Waiting on a decision: <code>{openApproval.tool}</code>
            {openApproval.agent_id ? ` on ${openApproval.agent_id}` : ""}
          </span>
          <button
            type="button"
            className="ts-btn"
            onClick={() =>
              window.dispatchEvent(new CustomEvent(ASK_VESTA_OPEN_EVENT))
            }
          >
            Answer in Ask vesta
          </button>
        </div>
      )}

      <Panel
        title={tab === "analysis" ? "What happened" : "Every stored row"}
        flush
        foot={
          isOperator ? (
            <NoteComposer
              ticketId={id}
              requesterLabel={requesterDisplayName}
              onPosted={refetchTicket}
            />
          ) : undefined
        }
      >
        <div
          key={tab}
          className={`${styles.stream} kc-swap`}
          {...tabPanelProps("ticket", tab)}
        >
          {tab === "analysis" ? (
            timeline.data ? (
              <Timeline
                entries={timeline.data.entries}
                directory={directory.data?.users}
                agentId={t.agent_id}
              />
            ) : (
              timeline.isPending && <Loading>Reading the ticket…</Loading>
            )
          ) : events.data ? (
            <AuditTrail
              events={events.data.events}
              directory={directory.data?.users}
            />
          ) : (
            events.isPending && <Loading>Loading the trail…</Loading>
          )}
        </div>
      </Panel>
    </Page>
  );
}
