import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { chatStore } from '../../chat/chatStore'
import Composer from '../../components/AskVestaDrawer/Composer'
import Transcript from '../../components/AskVestaDrawer/Transcript'
import GateCard from '../../components/GateCard/GateCard'
import Loading from '../../components/Loading/Loading'
import { useFollowBottom } from '../../hooks/useFollowBottom'
import NoteComposer from './NoteComposer'
import Timeline, { type TrailRows } from './Timeline'
import type { DirectoryUser, Ticket, TimelineEntry } from './types'
import styles from './TicketConversation.module.css'

export type ComposeMode = 'chat' | 'note'

export interface TicketConversationProps {
  ticket: Ticket
  /**
   * The ticket read from its trail — `/conversation`, or `/timeline` when the
   * reader has hidden vesta's replies. Undefined while it loads.
   */
  entries: TimelineEntry[] | undefined
  /** When `entries` last arrived (React Query's `dataUpdatedAt`); 0 before the first. */
  entriesUpdatedAt: number
  directory?: DirectoryUser[]
  isOperator: boolean
  /** The `ticket_assistant` feature switch, as the shell reads it. */
  assistantOn: boolean
  requesterLabel?: string
  /** Something this surface did moved the ticket: read it back. */
  onMutated: () => void
  /** The stored rows each entry can be opened onto (see `Timeline`). */
  trail?: TrailRows
}

/**
 * Why vesta cannot be asked anything on this ticket right now, or undefined
 * when it can. Mirrors the checks `POST /api/tickets/{id}/chat/stream` makes
 * before its first byte, so the composer says no before the server has to.
 */
export function chatUnavailableReason(ticket: Ticket, assistantOn: boolean): string | undefined {
  if (!assistantOn || !ticket.assistant_available) return 'The AI assistant is not available on this server.'
  if (!ticket.agent_id) return 'This ticket has no target machine.'
  if (ticket.state === 'closed' || ticket.state === 'cancelled') return 'This ticket is closed.'
  return undefined
}

/**
 * The ticket's activity: the ticket read as a conversation, the turn
 * that is running now, the decision vesta is waiting on, and one composer that
 * either asks vesta or writes a note.
 *
 * **Two layers, one stream.** Above is the durable conversation — the server's
 * reading of the trail with vesta's replies kept (`/conversation`), so a reload
 * brings back everything that was said. Below it, continuing the same rail, is
 * the live turn from `chatStore`: reasoning, calls as they run, the answer as it
 * streams. Once a turn has closed and the durable conversation has been read
 * back, the rows it now holds are dropped from the live layer (`settled`), so
 * nothing is shown twice. Reasoning is never stored, so it goes with them.
 *
 * **The decision is made here.** A held gate is the ticket's, durable, and the
 * card that answers it sits directly above the composer it locks — whoever
 * raised it (this conversation, another operator, an unprompted investigation). Deciding
 * streams what it releases back into this same conversation.
 *
 * **Asking is the default; a note is the alternative.** A note is written
 * *onto* the ticket (operator+); asking vesta is a turn *about* it (anyone who
 * may see the ticket). One toggle chooses which the composer does, so there are
 * never two input boxes under one stream.
 */
export default function TicketConversation({
  ticket,
  entries,
  entriesUpdatedAt,
  directory,
  isOperator,
  assistantOn,
  requesterLabel,
  onMutated,
  trail,
}: TicketConversationProps) {
  const chat = useSyncExternalStore(chatStore.subscribe, chatStore.getState)
  // The store holds one conversation for the whole console; it is this
  // ticket's only once the page has bound it (`chatStore.openForTicket`).
  const bound = chat.ticket?.id === ticket.id
  const items = bound ? chat.items : []
  const gate = bound && assistantOn ? chat.ticket?.gate ?? null : null

  const unavailable = chatUnavailableReason(ticket, assistantOn)
  const canChat = !unavailable
  const [chosen, setChosen] = useState<ComposeMode | null>(null)
  // Asking vesta is the default wherever it is possible; an operator on a
  // ticket vesta cannot work writes a note instead.
  const mode: ComposeMode = !isOperator ? 'chat' : chosen ?? (canChat ? 'chat' : 'note')

  // How many live rows the durable conversation already holds. Advanced only
  // when nothing is in flight, so a turn's rows stay live until the trail
  // read after it has them.
  const [settled, setSettled] = useState(0)
  const latest = useRef(chat)
  latest.current = chat
  useEffect(() => {
    if (!entriesUpdatedAt) return
    const s = latest.current
    if (s.ticket?.id !== ticket.id || s.streaming || s.deciding) return
    setSettled(s.items.length)
  }, [entriesUpdatedAt, ticket.id])
  const live = items.slice(Math.min(settled, items.length))

  const working = bound && chat.streaming && live[live.length - 1]?.kind === 'user'
  const last = live[live.length - 1]
  const lastLength = last && 'text' in last ? last.text.length : 0
  const { endRef, follow } = useFollowBottom(
    `${entries?.length ?? 0}|${live.length}|${lastLength}|${working}|${gate?.id ?? ''}|${mode}`,
  )

  const empty = entries !== undefined && entries.length === 0 && live.length === 0

  return (
    <div className={styles.root}>
      <div className={styles.stream}>
        {entries === undefined ? (
          <Loading>Reading the conversation…</Loading>
        ) : empty ? (
          <p className={styles.empty}>
            {canChat
              ? `Ask vesta about this ticket. Read-only checks on ${ticket.agent_id} run right away; anything that changes it waits for a decision here.`
              : 'Nothing has been said on this ticket yet.'}
          </p>
        ) : (
          entries.length > 0 && <Timeline entries={entries} directory={directory} agentId={ticket.agent_id} trail={trail} />
        )}
      </div>

      {(live.length > 0 || working) && (
        <div className={styles.live} aria-live="polite">
          <Transcript
            inline
            items={live}
            openThinkingId={chat.openThinkingId}
            // The undecided gate is answered on the card below, never twice.
            pendingGateItemId={gate ? chat.pendingGate?.itemId ?? null : null}
            openToolItemId={chat.openToolItemId}
            working={working}
          />
        </div>
      )}

      {gate && (
        <GateCard
          className={`${styles.gate} kc-reveal`}
          eyebrow="Vesta is waiting on your decision"
          tool={gate.tool}
          args={gate.args}
          agentId={gate.agentId}
          toolClass={gate.toolClass}
          approveLabel="Confirm & run"
          denyLabel="Cancel"
          onApprove={() => {
            follow()
            void chatStore.resolveGate(true)
          }}
          onDeny={() => {
            follow()
            void chatStore.resolveGate(false)
          }}
          busy={chat.deciding}
        />
      )}

      <div className={styles.compose}>
        {mode === 'chat' ? (
          <Composer
            gateLocked={!!gate || (bound && chat.pendingGate !== null)}
            streaming={bound && chat.streaming}
            unavailable={unavailable ?? (!bound ? 'Opening this ticket…' : undefined)}
            onSend={(message) => {
              follow()
              void chatStore.sendMessage(message)
            }}
            onStop={chatStore.stop}
          />
        ) : (
          <div className={styles.note}>
            <NoteComposer
              ticketId={ticket.id}
              requesterLabel={requesterLabel}
              onPosted={() => {
                follow()
                onMutated()
              }}
            />
          </div>
        )}
        {isOperator && (
          <div className={styles.bar}>
            <div className="ts-seg" role="group" aria-label="What the composer does">
              <button
                type="button"
                className="ts-seg__opt"
                // The composer's own arrow is "Send" too: the mode says to whom.
                aria-label="Send to vesta"
                aria-pressed={mode === 'chat'}
                disabled={!canChat}
                title={unavailable}
                onClick={() => setChosen('chat')}
              >
                Send
              </button>
              <button
                type="button"
                className="ts-seg__opt"
                aria-pressed={mode === 'note'}
                onClick={() => setChosen('note')}
              >
                Note
              </button>
            </div>
          </div>
        )}
      </div>
      <div ref={endRef} className={styles.end} aria-hidden="true" />
    </div>
  )
}
