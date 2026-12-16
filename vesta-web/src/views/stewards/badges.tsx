import { stateWord } from '../../components/format'
import type { StewardMode, StewardRunStatus, AuthorizationStatus, Steward, ToolTier } from '../admin/types'
import styles from './stewards.module.css'

/** The first characters of a hash: enough to compare two by eye, never the whole fingerprint. */
export function shortHash(hash: string | null | undefined): string {
  return hash ? hash.slice(0, 8) : '—'
}

/**
 * Stand-ins for the server's `NEVER_AUTHORIZED` and `MAX_EXPIRY_DAYS`, used only when
 * `GET /api/stewards/builder/catalog` cannot be read (`useAuthorizationLimits`). The server
 * enforces its own values at grant and at match; the view never prefers these to its answer.
 */
export const FALLBACK_NEVER_AUTHORIZED: readonly string[] = ['shell_exec', 'powershell_exec', 'agent_update']
export const FALLBACK_MAX_EXPIRY_DAYS = 180

const MODE_CLASS: Record<StewardMode, string> = {
  off: styles.toneNeutral,
  shadow: styles.toneNeutral,
  act: styles.toneOk,
}

const MODE_HELP: Record<StewardMode, string> = {
  off: 'Never runs.',
  shadow: 'Runs fully; every change is only reported as a recommendation.',
  act: 'Makes the changes its limits allow, without asking each time.',
}

/** The mode in the switches' words. */
export const MODE_LABEL: Record<StewardMode, string> = {
  off: 'Off',
  shadow: 'Reports only',
  act: 'Makes changes',
}

/**
 * The mode as text first, colour second ("status is never colour-only"), in the
 * switches' words. `act` whose binding no longer matches the effective hash reads
 * "Reports only" plus a note: the choice was made for something the steward no
 * longer is, so it is not acting.
 */
export function ModeBadge({ steward }: { steward: Pick<Steward, 'mode' | 'act_bound'> }) {
  const unbound = steward.mode === 'act' && steward.act_bound === false
  return (
    <span className={styles.badgeRow}>
      <span className={`${styles.tag} ${MODE_CLASS[steward.mode]}`} title={MODE_HELP[steward.mode]}>
        {unbound ? MODE_LABEL.shadow : MODE_LABEL[steward.mode]}
      </span>
      {unbound && (
        <span
          className={`${styles.tag} ${styles.toneNeutral}`}
          title="It was allowed to make changes for an earlier version of itself. Switch “May make changes” on again to allow what you see now."
        >
          Allowed for an earlier version
        </span>
      )}
    </span>
  )
}

const TIER_LABEL: Record<ToolTier, string> = {
  read_only: 'Read-only',
  standard_change: 'Standard change',
  normal_change: 'Normal change',
}

const TIER_CLASS: Record<ToolTier, string> = {
  read_only: styles.toneNeutral,
  standard_change: styles.toneNeutral,
  normal_change: styles.toneNeutral,
}

export function TierBadge({ tier }: { tier: ToolTier }) {
  return <span className={`${styles.tag} ${TIER_CLASS[tier] ?? styles.toneNeutral}`}>{TIER_LABEL[tier] ?? stateWord(String(tier))}</span>
}

const RUN_CLASS: Record<StewardRunStatus, string> = {
  running: styles.toneNeutral,
  completed: styles.toneOk,
  failed: styles.toneDanger,
  skipped: styles.toneNeutral,
}

export function RunStatusTag({ status }: { status: StewardRunStatus }) {
  return <span className={`${styles.tag} ${RUN_CLASS[status] ?? styles.toneNeutral}`}>{stateWord(status)}</span>
}

const AUTH_CLASS: Record<AuthorizationStatus, string> = {
  live: styles.toneOk,
  revoked: styles.toneDanger,
  voided: styles.toneNeutral,
  expired: styles.toneNeutral,
}

export function AuthorizationStateTag({ status }: { status: AuthorizationStatus }) {
  return <span className={`${styles.tag} ${AUTH_CLASS[status] ?? styles.toneNeutral}`}>{stateWord(status)}</span>
}

export function triggerLabel(steward: Pick<Steward, 'trigger'>): string {
  const { kind, event } = steward.trigger
  if (kind === 'event') return event === 'ticket_created' ? 'a new ticket' : `event ${event ?? ''}`.trim()
  return kind === 'schedule' ? 'on a schedule' : kind
}
