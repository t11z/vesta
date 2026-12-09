import Status, { type StatusTone } from '../../../components/Status/Status'
import { stateWord } from '../../../components/format'
import { useMemo, useState, type FormEvent } from 'react'
import type { WebfilterDomainAction, WebfilterEnforcement, WebfilterHistory, WebfilterOverview } from '../types'
import { describeActionError } from '../errors'
import { formatRelativeTime } from '../format'
import { useAddWebfilterDomain, useApplyWebfilter, useRemoveWebfilterDomain, useSetWebfilterConfig } from '../api'
import WebFilterStateBanner, { type OversizeCandidate } from './WebFilterStateBanner'
import WebFilterCategories from './WebFilterCategories'
import WebFilterSchedule from './WebFilterSchedule'
import WebFilterRequests from './WebFilterRequests'
import styles from './WebFilterBody.module.css'

export interface WebFilterBodyProps {
  agentId: string
  overview: WebfilterOverview
}

const ACTION_TONE: Record<WebfilterDomainAction, StatusTone> = {
  block: 'alert',
  allow: 'ok',
  watch: 'neutral',
}

const ENFORCEMENT_OPTIONS: { value: WebfilterEnforcement; label: string; help: string }[] = [
  { value: 'off', label: 'Off', help: 'the filter does nothing' },
  { value: 'log_only', label: 'Log only', help: 'matches are recorded and alarmed, nothing is blocked' },
  { value: 'protect', label: 'Protect', help: 'matches are blocked; what still gets through is recorded and alarmed' },
]

/** The largest currently-enabled external category, by cached list size —
 * the concrete "turn this off" answer the over-cap banner and the category
 * list both point at. `null` when nothing is over the cap or nothing
 * external is enabled (an all-custom-entries list can still be oversize). */
function findOversizeCandidate(overview: WebfilterOverview): OversizeCandidate | null {
  if (!overview.oversize) return null
  const enabled = new Set(overview.config.categories)
  let best: OversizeCandidate | null = null
  for (const cat of overview.categories) {
    if (!cat.external || !enabled.has(cat.key)) continue
    const count = overview.external[cat.key]?.count ?? 0
    if (!best || count > best.count) best = { key: cat.key, label: cat.label, count }
  }
  return best
}

/** Full-edit web filter section modal body — the state banner, the
 * enforcement level and history setting, category toggles, schedule, bypass
 * requests, the custom domain list, and Apply.
 * `GET/PUT/POST/DELETE /api/agent/{id}/webfilter*` (ADR-0024, ADR-0055, ADR-0069).
 * Every mutation invalidates and re-pulls this overview rather than
 * patching it optimistically. */
export default function WebFilterBody({ agentId, overview }: WebFilterBodyProps) {
  const [domain, setDomain] = useState('')
  const [action, setAction] = useState<WebfilterDomainAction>('block')
  const [category, setCategory] = useState('')
  const [applyResult, setApplyResult] = useState<{ ok: boolean; text: string } | null>(null)

  const setConfig = useSetWebfilterConfig(agentId)
  const addDomain = useAddWebfilterDomain(agentId)
  const removeDomain = useRemoveWebfilterDomain(agentId)
  const apply = useApplyWebfilter(agentId)

  const { config, custom, schedule, oversize, categories, external } = overview
  const oversizeCandidate = useMemo(() => findOversizeCandidate(overview), [overview])

  function onAddDomain(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const trimmed = domain.trim()
    if (!trimmed) return
    addDomain.mutate(
      { domain: trimmed, action, category: category || null },
      { onSuccess: () => setDomain('') },
    )
  }

  function onRequestDomain(requested: string) {
    setDomain(requested)
    setAction('allow')
  }

  function onHistoryChange(full: boolean) {
    const history: WebfilterHistory = full ? 'full' : 'violations'
    if (
      !full &&
      !window.confirm(
        'Delete the browsing history stored for this host? Only matches against the filter are kept from now on. This cannot be undone.',
      )
    )
      return
    setConfig.mutate({ history })
  }

  function onApply() {
    setApplyResult(null)
    apply.mutate(undefined, {
      onSuccess: (r) => {
        if (r.ok) setApplyResult({ ok: true, text: 'Rules applied.' })
        else setApplyResult({ ok: false, text: describeActionError(String(r.error), r.message, r.count, r.cap) })
      },
      onError: (e) =>
        setApplyResult({ ok: false, text: e instanceof Error ? describeActionError(e.message) : 'Could not apply.' }),
    })
  }

  return (
    <div>
      <WebFilterStateBanner
        enforcement={config.enforcement}
        schedule={schedule}
        oversize={oversize}
        oversizeCandidate={oversizeCandidate}
      />

      <div className={styles.section}>
        <div className={styles.eyebrow}>Configuration</div>
        <fieldset className={styles.levelGroup} disabled={setConfig.isPending}>
          <legend className={styles.levelLegend}>Enforcement</legend>
          {ENFORCEMENT_OPTIONS.map((opt) => (
            <label key={opt.value} className={styles.toggleRow}>
              <input
                type="radio"
                name={`webfilter-enforcement-${agentId}`}
                value={opt.value}
                checked={config.enforcement === opt.value}
                onChange={() => setConfig.mutate({ enforcement: opt.value })}
              />
              {opt.label} <span className={styles.help}>— {opt.help}</span>
            </label>
          ))}
        </fieldset>
        <label className={styles.toggleRow}>
          <input
            type="checkbox"
            checked={config.history === 'full'}
            onChange={(e) => onHistoryChange(e.target.checked)}
            disabled={setConfig.isPending}
          />
          Keep full browsing history{' '}
          <span className={styles.help}>— stores every domain this host reaches, not only matches</span>
        </label>
        {!config.collecting && (
          <p className={styles.status}>This host does not collect web activity.</p>
        )}
        <label className={styles.dohRow}>
          <span>DNS-over-HTTPS</span>
          <select
            className={`ts-input ${styles.select}`}
            value={config.doh_policy}
            onChange={(e) => setConfig.mutate({ doh_policy: e.target.value as 'disable' | 'leave' })}
            disabled={setConfig.isPending}
          >
            <option value="disable">Disable (recommended — DoH bypasses filtering)</option>
            <option value="leave">Leave as-is</option>
          </select>
        </label>
        {setConfig.isError && (
          <p className={`${styles.status} ${styles.statusError}`}>
            {setConfig.error instanceof Error ? setConfig.error.message : 'Could not save that setting.'}
          </p>
        )}
      </div>

      <div className={styles.section}>
        <div className={styles.eyebrow}>Categories</div>
        <WebFilterCategories
          agentId={agentId}
          config={config}
          categories={categories}
          external={external}
          oversizeCandidate={oversizeCandidate}
        />
      </div>

      <div className={styles.section}>
        <div className={styles.eyebrow}>Schedule</div>
        <WebFilterSchedule agentId={agentId} schedule={schedule} categories={categories} />
      </div>

      <div className={styles.section}>
        <div className={styles.eyebrow}>Bypass requests</div>
        <WebFilterRequests agentId={agentId} onRequestDomain={onRequestDomain} />
      </div>

      <div className={styles.section}>
        <div className={styles.eyebrow}>Custom domains · {custom.length}</div>
        <form className={styles.domainForm} onSubmit={onAddDomain}>
          <input
            className={`ts-input ${styles.domainInput}`}
            aria-label="Domain"
            placeholder="example.com"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
          />
          <select
            className={`ts-input ${styles.select}`}
            aria-label="Action"
            value={action}
            onChange={(e) => setAction(e.target.value as WebfilterDomainAction)}
          >
            <option value="block">Block</option>
            <option value="allow">Allow</option>
            <option value="watch">Watch</option>
          </select>
          <select className={`ts-input ${styles.select}`} aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">No category (always applies)</option>
            {categories.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
          <button type="submit" className={styles.addButton} disabled={addDomain.isPending || !domain.trim()}>
            Add domain
          </button>
        </form>
        {addDomain.isError && (
          <p className={`${styles.status} ${styles.statusError}`}>
            {addDomain.error instanceof Error ? addDomain.error.message : 'Could not add that domain.'}
          </p>
        )}

        {custom.length === 0 ? (
          <p className={styles.empty}>No custom domain rules yet — the shipped block list still applies.</p>
        ) : (
          <div className={styles.domainList}>
            {custom.map((d) => (
              <div key={d.domain} className={styles.domainRow}>
                <span className={styles.domainName}>{d.domain}</span>
                <Status tone={ACTION_TONE[d.action]} className={styles.actionChip}>
                  {stateWord(d.action)}
                </Status>
                {d.category && <span className={styles.categoryChip}>{d.category}</span>}
                <span className={styles.added}>{formatRelativeTime(d.added_at)}</span>
                <button
                  type="button"
                  className={styles.removeButton}
                  onClick={() => removeDomain.mutate(d.domain)}
                  disabled={removeDomain.isPending}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className={styles.section}>
        <div className={styles.applyRow}>
          <button type="button" className={styles.applyButton} onClick={onApply} disabled={apply.isPending}>
            {apply.isPending ? 'Applying…' : 'Apply rules'}
          </button>
          <span className={`${styles.status}${applyResult && !applyResult.ok ? ` ${styles.statusError}` : ''}`}>
            {applyResult
              ? applyResult.text
              : overview.applied.at
                ? `Last applied ${formatRelativeTime(overview.applied.at)}${overview.applied.ok === false ? ' (failed)' : ''}`
                : 'Never applied.'}
          </span>
          {overview.drift && !applyResult && <span className={styles.status}>Rules changed since the last apply.</span>}
        </div>
      </div>
    </div>
  )
}
