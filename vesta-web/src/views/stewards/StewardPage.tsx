import { useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import Page from '../../components/Page/Page'
import Panel from '../../components/Panel/Panel'
import { formatRelativeTime } from '../host/format'
import type { Steward, StewardRun } from '../admin/types'
import AuthorizationsPanel from './AuthorizationsPanel'
import { AdjustEditor, BuilderActions, CloneEditor, DeleteBuiltModal, EditEditor, ResetAdjustmentModal } from './BuilderEntry'
import ModePanel from './ModePanel'
import ParamsPanel from './ParamsPanel'
import RunsPanel from './RunsPanel'
import SendDialog from './SendDialog'
import SpecPanel from './SpecPanel'
import { SafeguardList } from './safeguards'
import TriggersPanel from './TriggersPanel'
import { ModeBadge } from './badges'
import { useMarkReviewed, useOpenRecommendations, useStewardRuns } from './queries'
import { nextWindowLabel, outcomeLabel, sendable, whenLabel, whereLabel } from './summary'
import shared from '../admin/shared.module.css'
import tags from './stewards.module.css'
import styles from './StewardsView.module.css'

/** The query parameter that names the open area: `#/stewards/patch?area=setup`. */
export const AREA_PARAM = 'area'

export const AREAS = [
  { key: 'overview', label: 'Overview' },
  { key: 'setup', label: 'Setup' },
  { key: 'permissions', label: 'Permissions' },
  { key: 'runs', label: 'Runs' },
] as const

export type AreaKey = (typeof AREAS)[number]['key']

export function areaOf(raw: string | null): AreaKey {
  return AREAS.find((a) => a.key === raw)?.key ?? 'overview'
}

export interface StewardPageProps {
  steward: Steward
  canManage: boolean
  banner: ReactNode
}

function Call({ call }: { call: StewardRun['recommendations'][number] }) {
  const args = Object.entries(call.args)
    .filter(([k]) => k !== 'agent_id' && k !== 'timeout_s')
    .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(' ')
  return (
    <li>
      {call.tool}
      {args ? ` ${args}` : ''}
    </li>
  )
}

/** The runs of this steward whose recommendations still wait, each with what it would have done. */
function Waiting({ runs, onOpenRun }: { runs: StewardRun[]; onOpenRun: (runId: string) => void }) {
  const mark = useMarkReviewed()
  if (runs.length === 0) {
    return <p className={shared.help}>Nothing waits for you. A run that recommends a change it was not allowed to make shows up here.</p>
  }
  return (
    <ul className={styles.recList} aria-label="Recommendations waiting">
      {runs.map((run) => (
        <li key={run.id} className={styles.recItem}>
          <div>
            <div className={styles.recTitle}>
              {run.host_id ?? 'server'} · {formatRelativeTime(run.started_at)} · {run.mode}
            </div>
            {run.summary && <p className={shared.help}>{run.summary}</p>}
            <ul className={styles.recCalls} aria-label="What it recommends">
              {run.recommendations.map((c, i) => (
                <Call key={i} call={c} />
              ))}
            </ul>
          </div>
          <div className={shared.actions}>
            <button type="button" className={shared.btnGhost} onClick={() => onOpenRun(run.id)}>
              Open run
            </button>
            <button
              type="button"
              className={shared.btn}
              disabled={mark.isPending}
              onClick={() => mark.mutate(run.id)}
              title="Changes nothing on any PC; it only leaves this list."
            >
              Mark done
            </button>
          </div>
        </li>
      ))}
      {mark.isError && (
        <li className={shared.errorBox} role="alert">
          Could not mark it done. Reload and try again.
        </li>
      )}
    </ul>
  )
}

/**
 * `#/stewards/{id}`: one steward. A head that says what it is and sends it, then four
 * areas beside a sub-navigation, the way a machine's areas sit on its page:
 *
 * - **Overview** — what waits for you, the last run, when it may next start.
 * - **Setup** — its mode, its parameters (window, PCs, allowlists), its triggers.
 * - **Permissions** — the tools it may call and what binds them; standing authorizations.
 * - **Runs** — every run, newest first, each with its record.
 */
export default function StewardPage({ steward, canManage, banner }: StewardPageProps) {
  const [params, setParams] = useSearchParams()
  const area = areaOf(params.get(AREA_PARAM))
  const [openRun, setOpenRun] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [editing, setEditing] = useState<'clone' | 'edit' | 'adjust' | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const recs = useOpenRecommendations()
  const runs = useStewardRuns(steward.id)
  const waiting = (recs.data ?? []).filter((r) => r.steward_id === steward.id)
  const builtin = steward.builtin === true
  const adjustment = steward.adjustment ?? null
  const canSend = sendable(steward) && steward.mode !== 'off'

  const selectArea = (key: AreaKey) => setParams(key === 'overview' ? {} : { [AREA_PARAM]: key })
  const openRunInRuns = (runId: string) => {
    setOpenRun(runId)
    selectArea('runs')
  }

  if (editing === 'clone') {
    return (
      <Page>
        <CloneEditor steward={steward} onCancel={() => setEditing(null)} />
      </Page>
    )
  }
  if (editing === 'edit') {
    return (
      <Page>
        <EditEditor
          stewardId={steward.id}
          title={steward.title}
          onCancel={() => setEditing(null)}
          onSaved={(message) => {
            setNotice(message)
            setEditing(null)
          }}
        />
      </Page>
    )
  }

  if (editing === 'adjust') {
    return (
      <Page>
        <AdjustEditor
          stewardId={steward.id}
          title={steward.title}
          onCancel={() => setEditing(null)}
          onSaved={(message) => {
            setNotice(message)
            setEditing(null)
          }}
        />
      </Page>
    )
  }

  const header = (
    <>
      <div className="ts-label">
        Steward · {builtin ? 'built in the dashboard' : adjustment ? 'shipped, adjusted' : 'shipped'} · {steward.mode}
      </div>
      <div className={styles.headRow}>
        <h1 className={`${styles.name} kc-h1`}>
          <span className={styles.nameText}>{steward.title}</span>
          <ModeBadge steward={steward} />
        </h1>
        <div className={styles.headActions}>
          {canManage && (
            <BuilderActions
              builtin={builtin}
              adjustable={steward.adjustable === true}
              adjusted={adjustment !== null}
              onAdjust={() => {
                setNotice(null)
                setEditing('adjust')
              }}
              onReset={() => setResetting(true)}
              onClone={() => setEditing('clone')}
              onEdit={() => {
                setNotice(null)
                setEditing('edit')
              }}
              onDelete={() => setDeleting(true)}
            />
          )}
          <button
            type="button"
            className="ts-btn ts-btn--primary"
            onClick={() => setSending(true)}
            disabled={!canSend}
            title={
              !sendable(steward)
                ? 'It starts from a new ticket; there is nothing to send by hand.'
                : steward.mode === 'off'
                  ? 'It is switched off. Switch “Enabled” on under Setup first.'
                  : undefined
            }
          >
            Send…
          </button>
        </div>
      </div>
      <p className={styles.verdict}>{steward.description}</p>
    </>
  )

  const runCount = runs.data?.length

  return (
    <Page header={header} headerClassName={styles.head}>
      {banner}
      {notice && (
        <div className={shared.okBox} role="status">
          {notice}
        </div>
      )}
      {adjustment && adjustment.errors.length > 0 && (
        <div className={shared.warnBox} role="status">
          Your adjustment no longer fits this version of vesta, so this steward runs as vesta ships it.{' '}
          {canManage && (
            <button type="button" className={tags.linkButton} onClick={() => setEditing('adjust')}>
              Fix the adjustment
            </button>
          )}
        </div>
      )}
      {adjustment && adjustment.errors.length === 0 && adjustment.update_available && (
        <div className={shared.warnBox} role="status">
          vesta ships a newer version of this steward. It keeps running as you adjusted it until you decide.{' '}
          {canManage && (
            <button type="button" className={tags.linkButton} onClick={() => setEditing('adjust')}>
              Compare and decide
            </button>
          )}
        </div>
      )}
      {steward.model_missing && (
        <div className={shared.warnBox} role="status">
          The model this steward was set to ({steward.model}) is no longer offered, so its runs use the standard model.
          Pick another model in its editor to change that.
        </div>
      )}
      {deleting && <DeleteBuiltModal steward={steward} onClose={() => setDeleting(false)} />}
      {resetting && (
        <ResetAdjustmentModal
          steward={steward}
          onClose={() => setResetting(false)}
          onDone={(message) => {
            setNotice(message)
            setResetting(false)
          }}
        />
      )}
      <div className={styles.split}>
        <nav aria-label="Steward">
          <ul className={styles.nav}>
            {AREAS.map((a) => (
              <li key={a.key}>
                <button
                  type="button"
                  className={`${styles.navItem}${a.key === area ? ` ${styles.navItemOn}` : ''}`}
                  aria-current={a.key === area ? 'page' : undefined}
                  onClick={() => selectArea(a.key)}
                >
                  <span>{a.label}</span>
                  {a.key === 'overview' && waiting.length > 0 && <span className={styles.pill}>{waiting.length}</span>}
                  {a.key === 'runs' && runCount !== undefined && runCount > 0 && (
                    <span className={styles.navCount}>{runCount >= 25 ? '25+' : runCount}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div key={area} className={`${styles.area} kc-swap`}>
          {area === 'overview' && (
            <>
              <Panel title="Waiting for you">
                <Waiting runs={waiting} onOpenRun={openRunInRuns} />
              </Panel>
              <Panel title="At a glance">
                <dl className={`${styles.kv} ${styles.kvWide}`}>
                  <dt>When</dt>
                  <dd>{whenLabel(steward)}</dd>
                  <dt>Next window</dt>
                  <dd>{steward.next_window ? nextWindowLabel(steward.next_window) : 'none scheduled'}</dd>
                  <dt>Where</dt>
                  <dd>{whereLabel(steward, null)}</dd>
                  <dt>Model</dt>
                  <dd>
                    {steward.model ?? 'Standard'}
                    {steward.model_missing ? ' (no longer offered; runs use the standard model)' : ''}
                  </dd>
                  <dt>Last run</dt>
                  <dd>
                    {steward.latest_run ? (
                      <>
                        {formatRelativeTime(steward.latest_run.started_at)}
                        {steward.latest_run.host_id ? ` on ${steward.latest_run.host_id}` : ''} ·{' '}
                        {outcomeLabel(steward.latest_run)}{' '}
                        <button
                          type="button"
                          className={tags.linkButton}
                          onClick={() => openRunInRuns(steward.latest_run!.id)}
                        >
                          Details
                        </button>
                      </>
                    ) : (
                      'no runs yet'
                    )}
                  </dd>
                </dl>
              </Panel>
            </>
          )}
          {area === 'setup' && (
            <Panel title="Setup">
              <ModePanel steward={steward} canManage={canManage} />
              <ParamsPanel steward={steward} canManage={canManage} />
              <TriggersPanel steward={steward} canManage={canManage} />
            </Panel>
          )}
          {area === 'permissions' && (
            <Panel title="Permissions">
              <section className={shared.card} aria-label="Safeguards">
                <h3 className={tags.heading}>SAFEGUARDS</h3>
                <SafeguardList state={steward.safeguards} />
                <p className={shared.help}>
                  {steward.builtin
                    ? 'Switch them in the steward’s editor (Edit).'
                    : steward.adjustable
                      ? 'Switch them under Adjust; the rest of the steward stays as vesta ships it.'
                      : 'This steward keeps every safeguard: it is the ticket assistant’s own.'}
                </p>
              </section>
              <SpecPanel steward={steward} />
              <AuthorizationsPanel steward={steward} canManage={canManage} />
            </Panel>
          )}
          {area === 'runs' && (
            <Panel title="Runs">
              <RunsPanel steward={steward} selected={openRun} onSelect={setOpenRun} hideHeading />
            </Panel>
          )}
        </div>
      </div>
      {sending && <SendDialog steward={steward} canManage={canManage} onClose={() => setSending(false)} />}
    </Page>
  )
}

