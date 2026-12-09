import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import type { InboxResponse } from '../api/types'
import EmptyState from '../components/EmptyState/EmptyState'
import Loading from '../components/Loading/Loading'
import Page from '../components/Page/Page'
import Panel from '../components/Panel/Panel'
import { formatAge } from './inbox/age'
import InboxRow from './inbox/InboxRow'
import NewTicketModal from './inbox/NewTicketModal'
import { DEFAULT_INBOX_GROUP, INBOX_GROUPS, isInboxGroup } from './inbox/groups'
import type { Ticket, TicketVocabulary } from './ticket/types'
import styles from './inbox/Inbox.module.css'

/**
 * `#/inbox`, `#/inbox/:group` — the ticket queue, grouped by who the ball is
 * with. Every row is a ticket (ADR-0059), and every row opens its ticket: no
 * row in this list leads anywhere else. Each row's shape is entirely
 * server-computed (`GET /api/inbox`) — this view renders it, it does not
 * re-derive it.
 */
export default function Inbox() {
  const { group: groupParam } = useParams<{ group?: string }>()
  const group = isInboxGroup(groupParam) ? groupParam : DEFAULT_INBOX_GROUP
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const [newTicketOpen, setNewTicketOpen] = useState(false)

  const inbox = useQuery({
    queryKey: ['inbox', group],
    queryFn: () => api.get<InboxResponse>(`/api/inbox?group=${encodeURIComponent(group)}`),
  })

  // Server-authoritative lifecycle vocabulary — no client-side legality
  // logic reads it here, but priming the cache now (long staleTime, shared
  // query key) means the ticket detail view opened from a row below never
  // waits on it separately, matching "cached for the session".
  useQuery({
    queryKey: ['tickets', 'vocabulary'],
    queryFn: () => api.get<TicketVocabulary>('/api/tickets/vocabulary'),
    staleTime: Infinity,
  })

  function handleCreated(ticket: Ticket) {
    setNewTicketOpen(false)
    void queryClient.invalidateQueries({ queryKey: ['inbox'] })
    navigate(`/inbox/ticket/${ticket.id}`)
  }

  const counts = inbox.data?.counts
  const items = inbox.data?.items ?? []
  const label = INBOX_GROUPS.find((g) => g.key === group)?.label ?? 'Inbox'
  const oldest = items.length > 0 ? Math.max(...items.map((i) => i.age_seconds)) : null

  const header = (
    <div className={styles.head}>
      <h1 className="ts-sr">Inbox</h1>
      <div className={`ts-statgroup ${styles.stats}`}>
        <div className="ts-stat">
          <div className="ts-label">Needs you</div>
          <div className="ts-stat__value">{counts ? counts.needs_you : '—'}</div>
          {/* Always laid out, so switching group never moves the band. */}
          <div
            className={`ts-stat__delta ts-stat__delta--alert ${styles.delta}`}
            aria-hidden={group === 'needs_you' && oldest !== null ? undefined : true}
            data-hidden={group === 'needs_you' && oldest !== null ? undefined : ''}
          >
            {group === 'needs_you' && oldest !== null ? `oldest ${formatAge(oldest)}` : '\u00a0'}
          </div>
        </div>
        <HeadStat label="Waiting on a user" value={counts?.waiting} />
        <HeadStat label="In progress" value={counts?.working} />
        <HeadStat label="New" value={counts?.new} />
      </div>
      <button type="button" className={`ts-btn ${styles.headEnd}`} onClick={() => setNewTicketOpen(true)}>
        New ticket
      </button>
    </div>
  )

  return (
    <Page header={header} headerClassName={styles.wash}>
      <Panel
        title={label}
        flush
        actions={
          <div className={styles.groups} role="group" aria-label="Group">
            {INBOX_GROUPS.map((g) => (
              <button
                key={g.key}
                type="button"
                className={`ts-chip${g.key === group ? ' ts-chip--selected' : ''}`}
                aria-pressed={g.key === group}
                onClick={() => navigate(g.key === DEFAULT_INBOX_GROUP ? '/inbox' : `/inbox/${g.key}`)}
              >
                {g.label}
                <span className="ts-chip__count">{counts ? counts[g.key] : '—'}</span>
              </button>
            ))}
          </div>
        }
      >
        {inbox.isPending && <Loading>Loading the inbox…</Loading>}

        {inbox.isError && (
          <EmptyState
            title="Could not load the inbox"
            message={(inbox.error as Error).message}
            action={{ label: 'Retry', onClick: () => void inbox.refetch() }}
          />
        )}

        {inbox.data && items.length === 0 && <EmptyState title="Nothing waits here" />}

        {items.length > 0 && (
          <div key={group} className={`${styles.list} kc-swap`}>
            {items.map((item) => (
              <InboxRow key={item.id} item={item} />
            ))}
          </div>
        )}
      </Panel>

      <NewTicketModal open={newTicketOpen} onClose={() => setNewTicketOpen(false)} onCreated={handleCreated} />
    </Page>
  )
}

function HeadStat({ label, value }: { label: string; value: number | undefined }) {
  return (
    <div className="ts-stat">
      <div className="ts-label">{label}</div>
      <div className="ts-stat__value">{value ?? '—'}</div>
    </div>
  )
}
