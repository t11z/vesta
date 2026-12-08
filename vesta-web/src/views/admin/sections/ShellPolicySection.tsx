import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../../../api/client'
import EmptyState from '../../../components/EmptyState/EmptyState'
import GenericSettingsSection from './GenericSettingsSection'
import type { AdminRow, PolicyRule, PolicyRulesResponse, ShellAllowResponse } from '../types'
import shared from '../shared.module.css'
import styles from './ShellPolicySection.module.css'
import ConfirmModal from '../ConfirmModal'
import Loading from '../../../components/Loading/Loading'

export interface ShellPolicySectionProps {
  rows: AdminRow[]
}

const MODE_KEY = 'VESTA_SHELL_POLICY_MODE'

/** Patterns longer than this are folded behind a toggle so the list stays scannable. */
const LONG_PATTERN = 120

type Provenance = 'default' | 'changed' | 'custom'

/**
 * Where each allow rule stands against the shipped defaults, matched by id: identical
 * (`default`), same id but a different surface, pattern or reason (`changed`), or not a
 * shipped id at all (`custom`). `removed` counts shipped ids missing from the list.
 */
function compareToDefaults(allow: PolicyRule[], defaults: PolicyRule[]) {
  const shipped = new Map(defaults.map((d) => [d.id, d]))
  const provenance = new Map<string, Provenance>()
  for (const r of allow) {
    const d = shipped.get(r.id)
    if (!d) provenance.set(r.id, 'custom')
    else if (d.applies_to === r.applies_to && d.pattern === r.pattern && d.reason === r.reason)
      provenance.set(r.id, 'default')
    else provenance.set(r.id, 'changed')
  }
  const count = (p: Provenance) => [...provenance.values()].filter((v) => v === p).length
  const present = new Set(allow.map((r) => r.id))
  return {
    provenance,
    custom: count('custom'),
    changed: count('changed'),
    removed: defaults.filter((d) => !present.has(d.id)).length,
  }
}

/** The two surfaces an allow rule can be matched against — the only ones with a command. */
const ALLOW_TARGETS: { value: string; label: string }[] = [
  { value: 'posix', label: 'shell_exec (Linux/macOS)' },
  { value: 'powershell', label: 'powershell_exec (Windows)' },
]

/** Deny rules cover two more surfaces, because they also guard paths and the agent itself. */
const DENY_TARGETS: { value: string; label: string }[] = [
  ...ALLOW_TARGETS,
  { value: 'path', label: 'file paths (fs_read / fs_list / fs_search)' },
  { value: 'self_protection', label: 'the agent itself' },
]

/**
 * Admin → Shell policy. What `powershell_exec` and `shell_exec` may run, fleet-wide.
 *
 * Two lists with different jobs, which is why they are not merged: **deny** rules say
 * what must never run and are evaluated first and always; the **allow** list only
 * matters under `allowlist` mode and can never lift a deny rule. The built-in catalog
 * is shown read-only because the agent compiles it in — it is a floor no operator can
 * lower. See ADR-0064.
 */
export default function ShellPolicySection({ rows }: ShellPolicySectionProps) {
  const queryClient = useQueryClient()
  const modeRow = rows.find((r) => r.key === MODE_KEY)
  const mode = modeRow?.value === null || modeRow?.value === undefined ? 'unrestricted' : String(modeRow.value)

  const allow = useQuery({
    queryKey: ['admin', 'shell-allow'],
    queryFn: () => api.get<ShellAllowResponse>('/api/policy/shell-allow'),
  })
  const deny = useQuery({
    queryKey: ['admin', 'policy-rules'],
    queryFn: () => api.get<PolicyRulesResponse>('/api/policy/rules'),
  })

  const [allowDraft, setAllowDraft] = useState({ id: '', applies_to: 'posix', pattern: '', reason: '' })
  const [denyDraft, setDenyDraft] = useState({ id: '', applies_to: 'posix', pattern: '', reason: '' })

  const addAllow = useMutation({
    mutationFn: () => api.post<ShellAllowResponse>('/api/policy/shell-allow', allowDraft),
    onSuccess: () => {
      setAllowDraft({ id: '', applies_to: allowDraft.applies_to, pattern: '', reason: '' })
      queryClient.invalidateQueries({ queryKey: ['admin', 'shell-allow'] })
    },
  })
  const resetAllow = useMutation({
    mutationFn: () => api.post<ShellAllowResponse>('/api/policy/shell-allow/reset', {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'shell-allow'] }),
  })
  const removeAllow = useMutation({
    mutationFn: (id: string) => api.delete(`/api/policy/shell-allow/${encodeURIComponent(id)}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'shell-allow'] }),
  })
  const addDeny = useMutation({
    mutationFn: () => api.post<PolicyRulesResponse>('/api/policy/rules', denyDraft),
    onSuccess: () => {
      setDenyDraft({ id: '', applies_to: denyDraft.applies_to, pattern: '', reason: '' })
      queryClient.invalidateQueries({ queryKey: ['admin', 'policy-rules'] })
    },
  })
  const removeDeny = useMutation({
    mutationFn: (id: string) => api.delete(`/api/policy/rules/${encodeURIComponent(id)}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin', 'policy-rules'] }),
  })

  const [confirmReset, setConfirmReset] = useState(false)
  // Kept apart from `open` so the dialog's text stays put while it fades out.
  const [confirmRemove, setConfirmRemove] = useState<{ open: boolean; kind: 'allow' | 'deny'; id: string }>({
    open: false,
    kind: 'allow',
    id: '',
  })
  const removing = removeAllow.isPending || removeDeny.isPending

  if (allow.isLoading || deny.isLoading) return <Loading className={shared.loading}>Loading…</Loading>
  if (allow.isError || deny.isError) {
    return <EmptyState title="Could not load the shell policy" message="Something went wrong. Reload to try again." />
  }

  const allowRules = allow.data?.allow ?? []
  const defaultRules = allow.data?.defaults ?? []
  const operatorRules = deny.data?.operator ?? []
  const builtinRules = deny.data?.builtin ?? []
  const drift = compareToDefaults(allowRules, defaultRules)
  const inSync = drift.custom === 0 && drift.changed === 0 && drift.removed === 0
  const driftParts = [
    drift.custom ? `${drift.custom} custom` : '',
    drift.changed ? `${drift.changed} changed` : '',
    drift.removed ? `${drift.removed} removed` : '',
  ].filter(Boolean)


  // Nothing to lose on an empty list; otherwise say exactly what goes first.
  const resetToDefaults = () => {
    if (allowRules.length > 0) setConfirmReset(true)
    else resetAllow.mutate()
  }

  return (
    <div>
      <p className={`${shared.help} ${styles.intro}`}>
        What <code className={shared.mono}>powershell_exec</code> and <code className={shared.mono}>shell_exec</code> may
        run on every managed host. Deny rules are checked first and always, so an allow rule can never lift one.
      </p>

      {rows.length > 0 ? (
        <GenericSettingsSection rows={rows} />
      ) : null}

      {mode === 'allowlist' && allowRules.length === 0 ? (
        <div className={`${shared.warnBox} ${shared.block}`}>
          Allowlist mode with an empty list blocks every shell call on every host. Load the shipped defaults, add a
          rule below, or set the mode back to unrestricted.
        </div>
      ) : null}
      {mode === 'off' ? (
        <div className={`${shared.warnBox} ${shared.block}`}>
          Shell execution is off fleet-wide. Every <code className={shared.mono}>powershell_exec</code> and{' '}
          <code className={shared.mono}>shell_exec</code> call is refused.
        </div>
      ) : null}

      <h3 className={shared.cardTitle}>Allow rules</h3>
      <p className={`${shared.help} ${styles.lead}`}>
        Used only in allowlist mode. A command must match a rule <strong>in full</strong> — a rule of{' '}
        <code className={shared.mono}>uname -a</code> does not admit <code className={shared.mono}>uname -a; rm -rf /</code>.
        Separate tokens with a literal space, not <code className={shared.mono}>\s</code>: it also matches a newline,
        and both shells run the next line as a command of its own.
      </p>
      {defaultRules.length > 0 ? (
        <div className={`${shared.actions} ${styles.syncRow}`}>
          <span className={shared.help}>
            {inSync
              ? `Matches the shipped defaults (${defaultRules.length} rules): read-only diagnostics plus restarting a named service.`
              : `Differs from the shipped defaults: ${driftParts.join(', ')}.`}
          </span>
          {inSync ? null : (
            <button
              type="button"
              className={shared.btnSmall}
              onClick={resetToDefaults}
              disabled={resetAllow.isPending}
            >
              {resetAllow.isPending ? 'Resetting…' : 'Reset to defaults'}
            </button>
          )}
        </div>
      ) : null}
      {resetAllow.isError && (
        <div className={shared.errorBox}>
          {resetAllow.error instanceof ApiError ? resetAllow.error.message : 'Could not reset the allow rules.'}
        </div>
      )}
      {allowRules.length === 0 ? (
        <EmptyState
          title="No allow rules"
          message="Nothing is permitted while the mode is allowlist."
          action={defaultRules.length > 0 ? { label: 'Load shipped defaults', onClick: resetToDefaults } : undefined}
        />
      ) : (
        <div className={`${shared.table} ${shared.block}`}>
          {allowRules.map((r) => (
            <div key={r.id} className={shared.tableRow}>
              <div className={shared.tableMeta}>
                <div className={shared.tableLabel}>
                  {r.id}
                  <ProvenanceTag provenance={drift.provenance.get(r.id)} />
                </div>
                <div className={shared.tableSub}>
                  {r.applies_to} · {r.reason}
                </div>
                <PatternView pattern={r.pattern} />
              </div>
              <button
                type="button"
                className={shared.btnDanger}
                onClick={() => setConfirmRemove({ open: true, kind: 'allow', id: r.id })}
                disabled={removing}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
      {addAllow.isError && (
        <div className={shared.errorBox}>
          {addAllow.error instanceof ApiError ? addAllow.error.message : 'Could not add the rule.'}
        </div>
      )}
      <RuleForm
        draft={allowDraft}
        onChange={setAllowDraft}
        targets={ALLOW_TARGETS}
        pending={addAllow.isPending}
        submitLabel="Add allow rule"
        onSubmit={() => addAllow.mutate()}
      />

      <h3 className={`${shared.cardTitle} ${styles.groupHead}`}>Deny rules</h3>
      <p className={`${shared.help} ${styles.lead}`}>
        Checked in every mode. These match anywhere in the command, not just the whole of it.
      </p>
      {operatorRules.length === 0 ? (
        <EmptyState title="No operator deny rules" message="The built-in catalog below still applies." />
      ) : (
        <div className={`${shared.table} ${shared.block}`}>
          {operatorRules.map((r) => (
            <div key={r.id} className={shared.tableRow}>
              <div className={shared.tableMeta}>
                <div className={shared.tableLabel}>{r.id}</div>
                <div className={shared.tableSub}>
                  {r.applies_to} · <span className={shared.mono}>{r.pattern}</span> · {r.reason}
                </div>
              </div>
              <button
                type="button"
                className={shared.btnDanger}
                onClick={() => setConfirmRemove({ open: true, kind: 'deny', id: r.id })}
                disabled={removing}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
      {addDeny.isError && (
        <div className={shared.errorBox}>
          {addDeny.error instanceof ApiError ? addDeny.error.message : 'Could not add the rule.'}
        </div>
      )}
      <RuleForm
        draft={denyDraft}
        onChange={setDenyDraft}
        targets={DENY_TARGETS}
        pending={addDeny.isPending}
        submitLabel="Add deny rule"
        onSubmit={() => addDeny.mutate()}
      />

      <details className={`ts-disc ${styles.builtin}`}>
        <summary className={styles.summary}>Built-in deny rules ({builtinRules.length})</summary>
        <p className={`${shared.help} ${styles.builtinLead} kc-reveal`}>
          Compiled into every agent and shipped with it. They cannot be edited or removed from here — they are the floor
          the rules above build on.
        </p>
        <div className={`${shared.table} kc-reveal`}>
          {builtinRules.map((r) => (
            <div key={r.id} className={shared.tableRow}>
              <div className={shared.tableMeta}>
                <div className={shared.tableLabel}>{r.id}</div>
                <div className={shared.tableSub}>
                  {r.applies_to} · <span className={shared.mono}>{r.pattern}</span> · {r.reason}
                </div>
              </div>
            </div>
          ))}
        </div>
      </details>

      <ConfirmModal
        open={confirmReset}
        title="Reset to shipped defaults"
        confirmLabel={resetAllow.isPending ? 'Resetting…' : 'Replace allow rules'}
        onConfirm={() => resetAllow.mutate(undefined, { onSettled: () => setConfirmReset(false) })}
        onClose={() => setConfirmReset(false)}
        busy={resetAllow.isPending}
      >
        <p className={styles.confirmText}>
          Replace all {allowRules.length} allow rules with the {defaultRules.length} shipped defaults? Custom and changed
          rules are removed. This applies to every host.
        </p>
      </ConfirmModal>
      <ConfirmModal
        open={confirmRemove.open}
        title={confirmRemove.kind === 'allow' ? 'Remove allow rule' : 'Remove deny rule'}
        confirmLabel={removing ? 'Removing…' : 'Remove rule'}
        onConfirm={() => {
          const done = { onSettled: () => setConfirmRemove((c) => ({ ...c, open: false })) }
          if (confirmRemove.kind === 'allow') removeAllow.mutate(confirmRemove.id, done)
          else removeDeny.mutate(confirmRemove.id, done)
        }}
        onClose={() => setConfirmRemove((c) => ({ ...c, open: false }))}
        busy={removing}
      >
        <p className={styles.confirmText}>
          <span className={shared.mono}>{confirmRemove.id}</span> is removed from the shell policy of every host.
        </p>
      </ConfirmModal>
    </div>
  )
}

/** "Default" or "Changed" beside a rule's id; a custom rule carries no tag. */
function ProvenanceTag({ provenance }: { provenance: Provenance | undefined }) {
  if (provenance !== 'default' && provenance !== 'changed') return null
  return (
    <span className={styles.provenance} data-provenance={provenance}>{provenance === 'default' ? 'Default' : 'Changed'}</span>
  )
}

/** The pattern itself: inline when short, folded when long (the shipped rules run to ~2 kB). */
function PatternView({ pattern }: { pattern: string }) {
  const code = (
    <code className={`${shared.mono} ${styles.pattern}`}>
      {pattern}
    </code>
  )
  if (pattern.length <= LONG_PATTERN) return <div className={shared.tableSub}>{code}</div>
  return (
    <details className={shared.tableSub}>
      <summary className={styles.summary}>pattern · {pattern.length} characters</summary>
      {code}
    </details>
  )
}

interface RuleFormProps {
  draft: PolicyRule
  onChange: (next: PolicyRule) => void
  targets: { value: string; label: string }[]
  pending: boolean
  submitLabel: string
  onSubmit: () => void
}

/** The add-a-rule form. Identical shape for allow and deny, so it is written once. */
function RuleForm({ draft, onChange, targets, pending, submitLabel, onSubmit }: RuleFormProps) {
  return (
    <form
      className={`${shared.actions} ${styles.ruleForm}`}
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
    >
      <label className={shared.field}>
        <span className={shared.fieldLabel}>ID</span>
        <input
          type="text"
          className={shared.input}
          value={draft.id}
          onChange={(e) => onChange({ ...draft, id: e.target.value })}
          required
        />
      </label>
      <label className={shared.field}>
        <span className={shared.fieldLabel}>Applies to</span>
        <select
          className={shared.input}
          value={draft.applies_to}
          onChange={(e) => onChange({ ...draft, applies_to: e.target.value })}
        >
          {targets.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <label className={`${shared.field} ${styles.wPattern}`}>
        <span className={shared.fieldLabel}>Pattern (regex)</span>
        <input
          type="text"
          className={`${shared.input} ${shared.mono}`}
          value={draft.pattern}
          onChange={(e) => onChange({ ...draft, pattern: e.target.value })}
          required
        />
      </label>
      <label className={`${shared.field} ${styles.wReason}`}>
        <span className={shared.fieldLabel}>Reason</span>
        <input
          type="text"
          className={shared.input}
          value={draft.reason}
          onChange={(e) => onChange({ ...draft, reason: e.target.value })}
          required
        />
      </label>
      <button
        type="submit"
        className={shared.btnPrimary}
        disabled={pending || !draft.id || !draft.pattern || !draft.reason}
      >
        {pending ? 'Adding…' : submitLabel}
      </button>
    </form>
  )
}
