import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import { useAgentBinary, useRetryAgentBinaryFetch } from '../../api/agentBinary'
import type { Me } from '../../api/types'
import styles from './BinaryBanner.module.css'

/**
 * Fleet's "there is nothing to install" notice.
 *
 * The server stages the agent binary itself, from GitHub when a token is
 * configured (ADR-0015) or from an operator-placed file. When it has none, every
 * onboarding path fails at the last step — and the installer download is a plain
 * browser navigation, so the failure arrives as a raw JSON 503 replacing the
 * page. Saying so up front, next to "Add a PC", is the difference between a
 * known state and a broken one.
 *
 * `retry GitHub fetch` is offered to any operator: the fetch reads GitHub
 * anonymously (ADR-0057), so there is no configuration that could make the
 * button useless in advance. Retrying is operator+ server-side, so a scoped
 * `user` gets the explanation without a button they cannot press.
 */
export default function BinaryBanner() {
  const binary = useAgentBinary()
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/api/me') })
  const retry = useRetryAgentBinaryFetch()

  const status = binary.data
  if (!status) return null

  // `by_os` is the authority when present; `available` is the older Windows-only
  // field and stands in for servers that predate it.
  const anyAvailable = status.by_os
    ? Object.values(status.by_os).some(Boolean)
    : status.available
  if (anyAvailable) return null

  const isOperator = me.data ? me.data.role !== 'user' : false
  const canRetry = isOperator
  const attempt = status.last_check?.message ?? status.last_fetch?.message ?? ''

  return (
    <div className={`ts-callout ${styles.banner}`} role="status">
      {/* Deep Field's callout mark: a hollow ring, in neutral ink — a missing
          installer is a warning, and a warning has no colour of its own. */}
      <span className={`ts-callout__icon ${styles.icon}`}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="7" stroke="currentColor" />
        </svg>
      </span>
      <div className={styles.text}>
        <b className="ts-callout__title">No agent installer is staged.</b>
        {`vesta fetches it from ${status.repo ?? 'GitHub'} releases. `}
        {/*
          The durable row (`last_check`) leads: `last_fetch` lives on the server
          process, so after a restart it is null while a refresh has in fact
          been failing for weeks — and "no fetch has been attempted yet" then
          describes the wrong problem. Say that only when neither record exists.
        */}
        {attempt && <span className={styles.reason}>Last attempt: {attempt}</span>}
        {!attempt && <span className={styles.reason}>No fetch has been attempted yet.</span>}
        <div className={styles.consequence}>
          Adding a PC still mints a token and a link, but there is no binary to hand over yet.
        </div>
      </div>
      {canRetry && (
        <button type="button" className="ts-btn" onClick={() => retry.mutate()} disabled={retry.isPending}>
          {retry.isPending ? 'Fetching…' : 'Retry GitHub fetch'}
        </button>
      )}
    </div>
  )
}
