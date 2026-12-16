import { useState } from 'react'
import { hostFromHash, ticketFromHash } from '../../chat/scope'
import { useChatSession } from '../../chat/useChatSession'
import { Plus, ScrollText, ICON_STROKE_WIDTH } from '../icons'
import Composer from './Composer'
import HistoryPanel from './HistoryPanel'
import PendingGateModal from './PendingGateModal'
import StewardPicker, { useChatStewards } from './StewardPicker'
import StewardQuickActions from './StewardQuickActions'
import Transcript from './Transcript'
import styles from './AskVestaDrawer.module.css'

/**
 * Mounted by Shell inside the drawer chrome's placeholder region (the
 * header — title, ⌘K hint on the trigger button, close ✕ — and the
 * backdrop are Shell's, out of this component's reach; see
 * PendingGateModal's doc comment for why that's fine for the gate).
 *
 * Captured ONCE per mount, not tracked live: the drawer fully unmounts on
 * close (Shell's `{chatOpen && (...)}`), so a fresh mount is exactly "the
 * drawer was just opened" — the right moment to read the current page out of
 * the URL and scope the conversation to it. Session state itself lives
 * outside this component (`chatStore`), so closing and reopening the drawer
 * does not lose the transcript or an unresolved gate.
 *
 * **Two contexts, one surface.** On a host page this is the fleet copilot.
 * On a ticket it is that ticket's own chat: the same transcript
 * and the same composer, posting to the ticket's endpoint, under the
 * ticket's gate, against the ticket's frozen host. Two things change with it,
 * and each is visible rather than inferred — the scope chip names the ticket,
 * and there is no conversation history to browse because the ticket's timeline
 * *is* its history.
 *
 * **Each gate has exactly one place it is decided.** The copilot's transient
 * gate is a modal here (its only exits are Confirm & run and Cancel). A
 * ticket's gate is durable and belongs to the ticket, so it is decided on the
 * ticket page, on the card in its activity stream; the drawer says what vesta
 * is waiting for and offers no buttons. Either way the frozen call and its
 * arguments are on the card being decided.
 */
export default function AskVestaDrawer() {
  const [route] = useState(() => ({
    agentId: hostFromHash(window.location.hash),
    ticketId: ticketFromHash(window.location.hash),
  }))
  const chat = useChatSession(route.agentId, route.ticketId)
  const [view, setView] = useState<'transcript' | 'history'>('transcript')

  const {
    state,
    createFromDraft,
    dismissDraft,
    startStewardRun,
    runStewardNow,
    reportStewardRun,
    proposeStewardRun,
    dismissStewardRun,
  } = chat
  const gateOpen = state.pendingGate !== null
  const ticket = state.ticket
  // A ticket talks to its own assistant; only the copilot offers stewards.
  const stewards = useChatStewards(!route.ticketId)
  const talkingTo = ticket ? null : stewards.find((s) => s.id === state.stewardId) ?? null
  // A ticket route whose target the ticket page has not bound yet. Never
  // rendered as fleet chat: sending a ticket's question down the copilot's
  // endpoint would run it under the wrong gate against no ticket at all.
  const notReady = !!route.ticketId && ticket?.id !== route.ticketId

  const ticketGate = ticket?.gate ?? null
  const unavailable = ticket
    ? !ticket.assistantAvailable
      ? 'The AI assistant is not available on this server.'
      : !ticket.agentId
        ? 'This ticket has no target machine.'
        : ticketGate
          ? 'Vesta is waiting on a decision on this ticket.'
          : undefined
    : undefined

  if (notReady) {
    return (
      <div className={styles.root}>
        <div className={styles.scopeRow}>
          <span className={styles.scopeChip}>opening this ticket…</span>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.root}>
      <div className={styles.scopeRow}>
        <span className={styles.scopeChip}>
          {ticket ? `ticket #${ticket.number} · ${ticket.agentId || 'no host'}` : `scope: ${state.agentId || 'fleet'}`}
        </span>
        <div className={styles.scopeActions}>
          {/* A ticket's history is its timeline, on the page behind this
              drawer — there is no separate conversation to list or to start
              a new one of. */}
          {!ticket && (
            <>
              <button
                type="button"
                className={`${styles.iconButton}${view === 'history' ? ` ${styles.iconButtonActive}` : ''}`}
                onClick={() => setView((v) => (v === 'history' ? 'transcript' : 'history'))}
                disabled={gateOpen}
                aria-pressed={view === 'history'}
                title="History"
              >
                <ScrollText width={15} height={15} strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={styles.iconButton}
                onClick={() => {
                  chat.startNew()
                  setView('transcript')
                }}
                disabled={gateOpen}
                title="New conversation"
              >
                <Plus width={15} height={15} strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>

      {!ticket && (stewards.length > 0 || state.stewardId) && view === 'transcript' && (
        <StewardPicker
          stewards={stewards}
          value={state.stewardId}
          editable={state.items.length === 0 && !gateOpen && !state.streaming}
          onPick={chat.pickSteward}
        />
      )}

      {view === 'history' && !ticket ? (
        <HistoryPanel
          listHistory={chat.listHistory}
          deleteConversation={chat.deleteConversation}
          onSelect={(id) => {
            void chat.loadConversation(id)
            setView('transcript')
          }}
        />
      ) : (
        <>
          <Transcript
            items={state.items}
            openThinkingId={state.openThinkingId}
            pendingGateItemId={ticketGate ? state.pendingGate?.itemId ?? null : null}
            openToolItemId={state.openToolItemId}
            onCreateDraft={createFromDraft}
            onDismissDraft={dismissDraft}
            onStartStewardRun={startStewardRun}
            onRunStewardNow={runStewardNow}
            onStewardRunFinished={reportStewardRun}
            onDismissStewardRun={dismissStewardRun}
            // On a host page the empty conversation offers that PC's stewards.
            // The drawer's host is the conversation's committed scope, not
            // the URL read again: it is what the chip says.
            hostId={state.agentId || null}
            working={state.streaming && state.items[state.items.length - 1]?.kind === 'user'}
            emptyExtra={
              !ticket && state.agentId ? (
                <StewardQuickActions hostId={state.agentId} onPick={proposeStewardRun} />
              ) : undefined
            }
          />
          {ticketGate && (
            // Said, not offered: a ticket's gate is decided on the ticket page,
            // on the card in its conversation, so there is one place in the
            // console where it is answered. The drawer only says what vesta
            // is waiting for.
            <p className={`ts-callout ${styles.ticketGate}`} data-testid="ticket-gate-pointer">
              Waiting on a decision: <code>{ticketGate.tool}</code>
              {ticketGate.agentId ? ` on ${ticketGate.agentId}` : ''}. Answer it in the ticket's conversation.
            </p>
          )}
          <Composer
            gateLocked={gateOpen || !!ticketGate}
            streaming={state.streaming}
            unavailable={unavailable}
            addressee={talkingTo?.title ?? (state.stewardId && !ticket ? state.stewardId : 'vesta')}
            onSend={(message) => void chat.sendMessage(message)}
            onStop={chat.stop}
          />
        </>
      )}

      {!ticket && state.pendingGate && (
        <PendingGateModal
          gate={state.pendingGate}
          onApprove={() => void chat.resolveGate(true)}
          onDeny={() => void chat.resolveGate(false)}
          busy={state.deciding}
        />
      )}
    </div>
  )
}
