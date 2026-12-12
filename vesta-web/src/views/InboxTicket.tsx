import { useEffect, useState, useSyncExternalStore } from "react";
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
import StewardCallback from "./ticket/StewardCallback";
import TicketActions from "./ticket/TicketActions";
import Timeline from "./ticket/Timeline";
import TicketConversation from "./ticket/TicketConversation";
import { formatAge } from "./inbox/age";
import { actorLabel } from "./ticket/eventFormat";
import { chatStore } from "../chat/chatStore";
import { TICKET_TURN_EVENT } from "../chat/ticketTurn";
import {
  ticketAlertsKey,
  ticketApprovalKey,
  ticketConversationKey,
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

type ActivityTab = "conversation" | "analysis" | "audit";

const ACTIVITY_TABS: { key: ActivityTab; label: string }[] = [
  { key: "conversation", label: "Conversation" },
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
 * whether they still hold, what happened on it, the conversation with vesta,
 * the gate, and every lifecycle action.
 *
 * What happened is shown three ways, and the difference is the point.
 * *Conversation* is where the work happens: the ticket read with vesta's
 * replies kept, the live turn under it, the gate, and one composer that asks
 * vesta or writes a note (`TicketConversation`). *Analysis* is the ticket read
 * as a story: findings, what people said, what vesta changed — each already a
 * sentence, composed by the server (`ticket_timeline.py`). *Audit* is the trail
 * itself, every row with the arguments a call ran with. None is a permission
 * boundary; the server applies the same ownership check to all three.
 *
 * The conversation is the ticket's own chat (`chatStore.openForTicket`), the
 * same one the Ask vesta drawer shows while this page is open, and it runs
 * under the ticket's gate. That gate is decided on this page, on the card in
 * the conversation tab, beside the frozen call it would run — never beside a
 * title in a list.
 */
export default function InboxTicket() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<ActivityTab>("conversation");

  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api.get<Me>("/api/me"),
  });
  const isOperator = me.data ? me.data.role !== "user" : false;
  // The same answer the shell gates the drawer on: with the assistant switched
  // off there is nobody to talk to and no gate to decide.
  const assistantOn = useAiFeature("ticket_assistant");
  const chat = useSyncExternalStore(chatStore.subscribe, chatStore.getState);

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

  const conversation = useQuery({
    queryKey: id ? ticketConversationKey(id) : ["ticket", "missing", "conversation"],
    queryFn: () =>
      api.get<{ entries: TimelineEntry[] }>(`/api/tickets/${id}/conversation`),
    enabled: !!id && tab === "conversation",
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
    void queryClient.invalidateQueries({ queryKey: ticketConversationKey(id) });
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

  // A turn writes to this ticket's trail as it goes. The chat store cannot
  // reach this page's query client, so it says which ticket moved and the page
  // reads the durable record back — the live transcript is the view, the
  // conversation and timeline read from the trail are the record.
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
        <TicketActions
          ticket={t}
          // Resolving while vesta is mid-turn or mid-decision would cut it off.
          turnInFlight={chat.ticket?.id === t.id && (chat.streaming || chat.deciding)}
          onMutated={refetchTicket}
        />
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
      <Panel
        title={
          tab === "conversation"
            ? "Conversation"
            : tab === "analysis"
              ? "What happened"
              : "Every stored row"
        }
        flush
      >
        <div
          key={tab}
          // The conversation lays out its own insets: its live turn, gate and
          // composer run edge to edge under the stream.
          className={`${tab === "conversation" ? "" : styles.stream} kc-swap`}
          {...tabPanelProps("ticket", tab)}
        >
          {tab === "conversation" ? (
            <TicketConversation
              key={t.id}
              ticket={t}
              entries={conversation.data?.entries}
              entriesUpdatedAt={conversation.dataUpdatedAt}
              directory={directory.data?.users}
              isOperator={isOperator}
              assistantOn={assistantOn}
              requesterLabel={requesterDisplayName}
              onMutated={refetchTicket}
            />
          ) : tab === "analysis" ? (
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
