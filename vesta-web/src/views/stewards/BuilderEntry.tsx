import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import EmptyState from '../../components/EmptyState/EmptyState'
import Modal from '../../components/Modal/Modal'
import type { BuilderCatalog, InvalidSteward, Steward, StewardAdjustment, StewardAdjustmentChange } from '../admin/types'
import BuilderPanel from './BuilderPanel'
import { emptyData, normalizeData, takeDraft, type DraftResult } from './builderForm'
import {
  STEWARDS_KEY,
  consentErrorMessage,
  useBuilderCatalog,
  useBuiltSteward,
  useCloneDraft,
  useAdjustment,
  useDeleteBuilt,
  useResetAdjustment,
  useSaveAdjustment,
} from './queries'
import shared from '../admin/shared.module.css'
import styles from './stewards.module.css'
import Loading from '../../components/Loading/Loading'

/** Runs `children` once the builder catalog has been read; says so when it cannot be. */
function WithCatalog({ children }: { children: (catalog: BuilderCatalog) => ReactNode }) {
  const catalog = useBuilderCatalog()
  if (catalog.isLoading) return <Loading className={shared.loading}>Loading…</Loading>
  if (catalog.isError || !catalog.data) {
    return (
      <EmptyState
        title="Could not load what a steward may be made of"
        message="The builder needs the server's catalog of tools and limits. Reload to try again."
      />
    )
  }
  return <>{children(catalog.data)}</>
}

/** `#/stewards/new` (and `?draft=1`, a draft Ask vesta left): the empty form. Operator and up. */
export function NewStewardPage({ canManage }: { canManage: boolean }) {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const wantsDraft = params.get('draft') === '1'
  // `undefined`: not looked yet. `'none'`: asked for a draft and there was none.
  const [draft, setDraft] = useState<DraftResult | 'none' | undefined>(undefined)

  useEffect(() => {
    if (!wantsDraft || !canManage) return
    // The draft is taken (read and removed) exactly once. A second run of this effect (React
    // strict mode) finds nothing and must not overwrite what the first one read.
    const taken = takeDraft()
    setDraft((prev) => taken ?? prev ?? 'none')
  }, [wantsDraft, canManage])

  const back = (
    <Link to="/stewards" className={styles.back}>
      ← All stewards
    </Link>
  )

  if (!canManage) {
    return (
      <div>
        {back}
        <EmptyState
          title="Creating a steward needs an operator"
          message="Sign in to the dashboard as an operator to define a steward."
        />
      </div>
    )
  }

  return (
    <div>
      {back}
      <div className={styles.detailHead}>
        <h2 className={styles.detailTitle}>New steward</h2>
      </div>
      <p className={`${shared.help} ${styles.intro}`}>
        A steward you define runs through the same runner and gate as a shipped one. It only chooses among and narrows what
        the server provides.
      </p>
      <WithCatalog>
        {(catalog) => {
          if (wantsDraft && draft === undefined) return <Loading className={shared.loading}>Loading…</Loading>
          const fromDraft = draft !== undefined && draft !== 'none' && 'data' in draft ? draft.data : null
          let banner = null
          if (fromDraft) {
            banner = (
              <div className={shared.warnBox} role="status">
                Draft from Ask vesta — review before saving. Nothing is saved until you press create.
              </div>
            )
          } else if (wantsDraft) {
            banner = (
              <div className={shared.warnBox} role="status">
                {draft === 'none'
                  ? 'There is no draft from Ask vesta to open (it may already have been opened). Starting from an empty form.'
                  : 'The draft from Ask vesta could not be read. Starting from an empty form.'}
              </div>
            )
          }
          return (
            <BuilderPanel
              catalog={catalog}
              mode="create"
              initial={fromDraft ?? emptyData()}
              source={fromDraft ? 'copilot' : 'blank'}
              banner={banner}
              onSaved={(saved) => navigate(`/stewards/${encodeURIComponent(saved.steward_id)}`)}
              onCancel={() => navigate('/stewards')}
            />
          )
        }}
      </WithCatalog>
    </div>
  )
}

/** A shipped steward as a draft built steward: loads the server's copy, with what a built steward may not keep. */
export function CloneEditor({ steward, onCancel }: { steward: Steward; onCancel: () => void }) {
  const navigate = useNavigate()
  const preview = useCloneDraft(steward.id, `custom_${steward.id}`)
  return (
    <div>
      <button type="button" className={styles.backButton} onClick={onCancel}>
        ← Back to {steward.title}
      </button>
      <div className={styles.detailHead}>
        <h2 className={styles.detailTitle}>Copy of {steward.title}</h2>
      </div>
      <WithCatalog>
        {(catalog) => {
          if (preview.isLoading) return <Loading className={shared.loading}>Loading…</Loading>
          const data = normalizeData(preview.data?.data)
          if (preview.isError || !preview.data || !data) {
            return <EmptyState title="Could not copy this steward" message="Something went wrong. Reload to try again." />
          }
          const errors = preview.data.errors ?? []
          return (
            <BuilderPanel
              catalog={catalog}
              mode="create"
              initial={data}
              initialErrors={errors}
              source={preview.data.source}
              banner={
                <div className={errors.length > 0 ? shared.warnBox : shared.okBox} role="status">
                  An unsaved copy of {steward.title}, as a steward you define.{' '}
                  {errors.length > 0
                    ? `${errors.length} thing${errors.length === 1 ? '' : 's'} in it a built steward may not keep ${errors.length === 1 ? 'is' : 'are'} marked below; fix ${errors.length === 1 ? 'it' : 'them'} to save.`
                    : 'A built steward may keep all of it.'}
                </div>
              }
              onSaved={(saved) => navigate(`/stewards/${encodeURIComponent(saved.steward_id)}`)}
              onCancel={onCancel}
            />
          )
        }}
      </WithCatalog>
    </div>
  )
}

/** The editor of one built steward, loaded from `GET /api/stewards/custom/{id}` (an invalid one included). */
export function EditEditor({
  stewardId,
  title,
  onCancel,
  onSaved,
}: {
  stewardId: string
  title: string
  onCancel: () => void
  onSaved: (message: string) => void
}) {
  const queryClient = useQueryClient()
  const query = useBuiltSteward(stewardId)
  return (
    <div>
      <button type="button" className={styles.backButton} onClick={onCancel}>
        ← Back to {title}
      </button>
      <div className={styles.detailHead}>
        <h2 className={styles.detailTitle}>Edit {title}</h2>
      </div>
      <WithCatalog>
        {(catalog) => {
          if (query.isLoading) return <Loading className={shared.loading}>Loading…</Loading>
          const data = normalizeData(query.data?.data)
          if (query.isError || !query.data || !data) {
            return <EmptyState title="Could not load this steward" message="Something went wrong. Reload to try again." />
          }
          const record = query.data
          return (
            <BuilderPanel
              // Re-keyed on what the server holds, so a reload shows the stored definition, not a stale draft.
              key={`${record.effective_hash}:${record.version}`}
              catalog={catalog}
              mode="edit"
              initial={{ ...data, id: stewardId }}
              initialErrors={record.errors}
              effectiveHash={record.effective_hash}
              banner={
                record.invalid ? (
                  <div className={shared.warnBox} role="status">
                    This steward no longer validates on this server, so it does not run. Fix what is marked and save; it then
                    runs again, only reporting at first.
                  </div>
                ) : undefined
              }
              onSaved={(saved) =>
                onSaved(
                  `Saved as version ${saved.version}. The steward is in ${saved.mode}.` +
                    (saved.voided > 0
                      ? ` ${saved.voided} standing authorization${saved.voided === 1 ? '' : 's'} voided.`
                      : ''),
                )
              }
              onCancel={onCancel}
              onReload={() => queryClient.invalidateQueries({ queryKey: STEWARDS_KEY })}
            />
          )
        }}
      </WithCatalog>
    </div>
  )
}

/** Deleting a built steward removes it from the catalog and voids what was granted it, for good. */
export function DeleteBuiltModal({
  steward,
  onClose,
}: {
  steward: Pick<Steward | InvalidSteward, 'id' | 'title'>
  onClose: () => void
}) {
  const navigate = useNavigate()
  const del = useDeleteBuilt(steward.id)
  return (
    <Modal
      open
      onClose={onClose}
      title={`Delete ${steward.title}`}
      width={480}
      actions={
        <>
          <button type="button" className={shared.btnGhost} onClick={onClose} disabled={del.isPending}>
            Cancel
          </button>
          <button
            type="button"
            className={shared.btnDanger}
            disabled={del.isPending}
            onClick={() => del.mutate(undefined, { onSuccess: () => navigate('/stewards') })}
          >
            {del.isPending ? 'Deleting…' : 'Delete steward'}
          </button>
        </>
      }
    >
      <div className={shared.warnBox}>
        This removes <strong className={shared.mono}>{steward.id}</strong> from the catalog at once. Every standing
        authorization it has is <strong>voided for good</strong>, its act setting, parameters and triggers are removed, and a
        run in flight stops acting. Creating a steward with the same id later revives none of it.
      </div>
      {del.isError && (
        <div className={shared.errorBox} role="alert">
          {consentErrorMessage(del.error, 'Could not delete the steward.')}
        </div>
      )}
    </Modal>
  )
}

/** What each adjustable field is called where a person reads it. */
const FIELD_LABEL: Record<string, string> = {
  title: 'Title',
  description: 'Description',
  prompt: 'Prompt',
  tools: 'Tools',
  constraints: 'Allowed values',
  timeouts: 'Time limits',
  budget: 'Budget',
  sensitive_ok: 'Private data',
  skills: 'Skills',
  safeguards: 'Safeguards',
}

export function fieldLabel(field: string): string {
  return FIELD_LABEL[field] ?? field
}

function Value({ value }: { value: unknown }) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return <pre className={styles.diffValue}>{text || '(empty)'}</pre>
}

/**
 * vesta ships a newer version than the one this adjustment was made against: each field vesta
 * changed, beside the adjusted value, with a choice per field. A field only vesta changed is
 * ticked to take; one both changed is left as adjusted until the person ticks it.
 */
export function UpdateOffer({
  adjustment,
  onDone,
}: {
  adjustment: StewardAdjustment
  onDone: (message: string) => void
}) {
  const [take, setTake] = useState<Set<string>>(
    () => new Set(adjustment.changes.filter((c) => !c.you_changed).map((c) => c.field)),
  )
  const save = useSaveAdjustment(adjustment.id, adjustment.effective_hash)
  const apply = (fields: string[]) =>
    save.mutate(
      { spec: adjustment.data, take_shipped: fields },
      {
        onSuccess: (saved) =>
          onDone(
            fields.length === 0
              ? 'Kept your adjustment as it is; the newer version is no longer offered.'
              : `Took vesta’s ${fields.map(fieldLabel).join(', ')}.` +
                  (saved.adjusted ? '' : ' Nothing of your adjustment is left: it now runs as vesta ships it.'),
          ),
      },
    )
  const row = (c: StewardAdjustmentChange) => (
    <li key={c.field} className={styles.diffRow}>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={take.has(c.field)}
          onChange={(e) =>
            setTake((prev) => {
              const next = new Set(prev)
              if (e.target.checked) next.add(c.field)
              else next.delete(c.field)
              return next
            })
          }
        />
        <strong>Take vesta’s {fieldLabel(c.field).toLowerCase()}</strong>
      </label>
      <p className={shared.help}>
        {c.you_changed
          ? 'You changed this too. Taking vesta’s replaces your version.'
          : 'You did not change this; vesta’s newer version is recommended.'}
      </p>
      <div className={styles.diffCols}>
        <div>
          <div className="ts-label">Yours now</div>
          <Value value={c.yours} />
        </div>
        <div>
          <div className="ts-label">vesta’s new version</div>
          <Value value={c.shipped} />
        </div>
      </div>
    </li>
  )
  return (
    <section className={shared.card} aria-label="Newer version from vesta">
      <h3 className={styles.heading}>vesta ships a newer version</h3>
      <p className={shared.help}>
        This steward keeps running as you adjusted it. vesta changed {adjustment.changes.length === 1 ? 'one part' : `${adjustment.changes.length} parts`}{' '}
        of it since; pick what to take. Like any edit, taking something voids its standing permissions.
      </p>
      <ul className={styles.diffList}>{adjustment.changes.map(row)}</ul>
      {save.isError && (
        <div className={shared.errorBox} role="alert">
          {consentErrorMessage(save.error, 'Could not save. Reload and try again.')}
        </div>
      )}
      <div className={shared.actions}>
        <button
          type="button"
          className={shared.btnPrimary}
          disabled={save.isPending || take.size === 0}
          onClick={() => apply([...take])}
        >
          Take the ticked parts
        </button>
        <button type="button" className={shared.btn} disabled={save.isPending} onClick={() => apply([])}>
          Keep mine
        </button>
      </div>
    </section>
  )
}

/** The editor of a shipped steward's adjustment, loaded from `GET /api/stewards/{id}/adjustment`. */
export function AdjustEditor({
  stewardId,
  title,
  onCancel,
  onSaved,
}: {
  stewardId: string
  title: string
  onCancel: () => void
  onSaved: (message: string) => void
}) {
  const queryClient = useQueryClient()
  const query = useAdjustment(stewardId)
  return (
    <div>
      <button type="button" className={styles.backButton} onClick={onCancel}>
        ← Back to {title}
      </button>
      <div className={styles.detailHead}>
        <h2 className={styles.detailTitle}>Adjust {title}</h2>
      </div>
      <WithCatalog>
        {(catalog) => {
          if (query.isLoading) return <Loading className={shared.loading}>Loading…</Loading>
          const data = normalizeData(query.data?.full)
          if (query.isError || !query.data || !data) {
            return <EmptyState title="Could not load this steward" message="Something went wrong. Reload to try again." />
          }
          const record = query.data
          return (
            <>
              {record.changes.length > 0 && <UpdateOffer adjustment={record} onDone={onSaved} />}
              <BuilderPanel
                key={`${record.effective_hash}:${record.revision ?? 0}`}
                catalog={catalog}
                mode="adjust"
                initial={{ ...data, id: stewardId }}
                initialErrors={record.errors}
                effectiveHash={record.effective_hash}
                banner={
                  <div className={record.errors.length > 0 ? shared.warnBox : shared.okBox} role="status">
                    {record.errors.length > 0
                      ? 'Your adjustment no longer fits this version of vesta, so the steward runs as vesta ships it. Fix what is marked and save, or return to what vesta ships.'
                      : record.adjusted
                        ? 'You adjusted this steward. Change what it is told, what it may use and its safeguards; the rest stays as vesta ships it.'
                        : 'Change what this steward is told, what it may use and its safeguards. The rest stays as vesta ships it, and you can return to vesta’s version at any time.'}
                  </div>
                }
                onSaved={(saved) =>
                  onSaved(
                    'Adjustment saved.' +
                      (saved.mode === 'act' ? ' It keeps making changes.' : ' It only reports what it would do for now.') +
                      (saved.voided > 0
                        ? ` ${saved.voided} standing authorization${saved.voided === 1 ? '' : 's'} voided.`
                        : ''),
                  )
                }
                onCancel={onCancel}
                onReload={() => queryClient.invalidateQueries({ queryKey: STEWARDS_KEY })}
              />
            </>
          )
        }}
      </WithCatalog>
    </div>
  )
}

/** Returning a shipped steward to what vesta ships drops the adjustment; like any edit it voids what was granted. */
export function ResetAdjustmentModal({
  steward,
  onClose,
  onDone,
}: {
  steward: Steward
  onClose: () => void
  onDone: (message: string) => void
}) {
  const reset = useResetAdjustment(steward.id)
  return (
    <Modal
      open
      onClose={onClose}
      title={`Return ${steward.title} to vesta’s version`}
      width={480}
      actions={
        <>
          <button type="button" className={shared.btnGhost} onClick={onClose} disabled={reset.isPending}>
            Cancel
          </button>
          <button
            type="button"
            className={shared.btnDanger}
            disabled={reset.isPending}
            onClick={() =>
              reset.mutate(steward.effective_hash ?? null, {
                onSuccess: () => onDone('It runs as vesta ships it again. It only reports what it would do for now.'),
              })
            }
          >
            {reset.isPending ? 'Resetting…' : 'Use vesta’s version'}
          </button>
        </>
      }
    >
      <div className={shared.warnBox}>
        Your adjustment of <strong>{steward.title}</strong> is removed and it runs exactly as vesta ships it. Its standing
        permissions are voided and it only reports what it would do until someone switches “May make changes” on again. Its
        setup (when and on which PCs) stays.
      </div>
      {reset.isError && (
        <div className={shared.errorBox} role="alert">
          {consentErrorMessage(reset.error, 'Could not reset the steward.')}
        </div>
      )}
    </Modal>
  )
}

/** The row of buttons an operator gets on a steward: adjust or copy a shipped one, edit or delete a built one. */
export function BuilderActions({
  builtin,
  adjustable = false,
  adjusted = false,
  onClone,
  onEdit,
  onDelete,
  onAdjust,
  onReset,
}: {
  builtin: boolean
  adjustable?: boolean
  adjusted?: boolean
  onClone: () => void
  onEdit: () => void
  onDelete: () => void
  onAdjust?: () => void
  onReset?: () => void
}) {
  return (
    <div className={`${shared.actions} ${styles.banner}`}>
      {builtin ? (
        <>
          <button type="button" className={shared.btn} onClick={onEdit}>
            Edit
          </button>
          <button type="button" className={shared.btnDanger} onClick={onDelete}>
            Delete
          </button>
        </>
      ) : (
        <>
          {adjustable && onAdjust && (
            <button type="button" className={shared.btn} onClick={onAdjust}>
              Adjust
            </button>
          )}
          {adjusted && onReset && (
            <button type="button" className={shared.btnGhost} onClick={onReset}>
              Use vesta’s version
            </button>
          )}
          <button type="button" className={shared.btnGhost} onClick={onClone}>
            Clone as a new steward
          </button>
        </>
      )}
    </div>
  )
}
