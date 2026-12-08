import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../../../api/client'
import EmptyState from '../../../components/EmptyState/EmptyState'
import type { AdminRow, BackupEntry, BackupsResponse, BackupTarget, BackupVerifyResult } from '../types'
import GenericSettingsSection from './GenericSettingsSection'
import shared from '../shared.module.css'
import styles from './BackupSection.module.css'
import RestoreConfirmModal from './RestoreConfirmModal'
import BackupTargetModal from './BackupTargetModal'
import ConfirmModal from '../ConfirmModal'
import Loading from '../../../components/Loading/Loading'
import Status from '../../../components/Status/Status'

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export interface BackupSectionProps {
  /** The Backup group of the settings catalog: interval and retention. */
  rows: AdminRow[]
}

/** Admin → Backup. Schedule and retention, then the full action set: create, verify, delete, download, restore, and remote targets. */
export default function BackupSection({ rows }: BackupSectionProps) {
  const queryClient = useQueryClient()
  const [restoreTarget, setRestoreTarget] = useState<BackupEntry | null>(null)
  const [restoreError, setRestoreError] = useState<string | null>(null)
  const [verifyResults, setVerifyResults] = useState<Record<string, BackupVerifyResult>>({})
  // Kept apart from `open` so the dialog's text stays put while it fades out.
  const [confirmDelete, setConfirmDelete] = useState<{ open: boolean; name: string }>({ open: false, name: '' })
  const [confirmRemove, setConfirmRemove] = useState<{ open: boolean; target: BackupTarget | null }>({ open: false, target: null })
  const [targetModal, setTargetModal] = useState<{ open: boolean; target: BackupTarget | null }>({ open: false, target: null })

  const query = useQuery({ queryKey: ['admin', 'backups'], queryFn: () => api.get<BackupsResponse>('/api/backups') })

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: ['admin', 'backups'] })
  }

  const create = useMutation({
    mutationFn: () => api.post<{ ok: boolean }>('/api/backups'),
    onSuccess: invalidate,
  })

  const verify = useMutation({
    mutationFn: (name: string) => api.post<BackupVerifyResult>(`/api/backups/${name}/verify`, { source: 'local' }),
    onSuccess: (result, name) => setVerifyResults((r) => ({ ...r, [name]: result })),
  })

  const del = useMutation({
    mutationFn: (name: string) => api.delete<{ ok: boolean }>(`/api/backups/${name}`),
    onSuccess: () => {
      invalidate()
      setConfirmDelete((c) => ({ ...c, open: false }))
    },
  })

  const restore = useMutation({
    mutationFn: (name: string) => api.post<{ ok: boolean; restarting: boolean }>(`/api/backups/${name}/restore`, { source: 'local' }),
    onSuccess: () => {
      setRestoreTarget(null)
      setRestoreError(null)
    },
    onError: (err) => setRestoreError(err instanceof ApiError ? err.message : 'Could not start the restore. Try again.'),
  })

  const testTarget = useMutation({
    mutationFn: (id: string) => api.post<{ ok: boolean; error?: string }>(`/api/backup-targets/${id}/test`),
  })

  const deleteTarget = useMutation({
    mutationFn: (id: string) => api.delete<{ ok: boolean }>(`/api/backup-targets/${id}`),
    onSuccess: () => {
      invalidate()
      setConfirmRemove((c) => ({ ...c, open: false }))
    },
  })

  if (query.isLoading) return <Loading className={shared.loading}>Loading…</Loading>
  if (query.isError) return <EmptyState title="Could not load backups" message="Something went wrong. Reload to try again." />
  if (!query.data) return null

  const { backups, targets } = query.data
  const actionError = [create, verify, del, testTarget, deleteTarget]
    .map((m) => (m.isError ? (m.error instanceof ApiError ? m.error.message : 'Something went wrong. Try again.') : null))
    .find((m) => m)

  return (
    <div>
      <GenericSettingsSection rows={rows} />

      {actionError && <div className={shared.errorBox}>{actionError}</div>}
      <div className={`${shared.actions} ${styles.createRow}`}>
        <button type="button" className={shared.btnPrimary} onClick={() => create.mutate()} disabled={create.isPending}>
          {create.isPending ? 'Creating…' : 'Create backup now'}
        </button>
      </div>

      {backups.length === 0 ? (
        <EmptyState title="No backups yet" message="A backup runs automatically at the interval above, or create one now." />
      ) : (
        <div className={shared.table}>
          {backups.map((b) => {
            const result = verifyResults[b.name]
            return (
              <div key={b.name} className={shared.tableRow}>
                <div className={shared.tableMeta}>
                  <div className={`${shared.tableLabel} ${shared.mono}`}>{b.name}</div>
                  <div className={shared.tableSub}>
                    {new Date(b.created_at).toLocaleString()} · <span className={styles.sizeHint}>{formatSize(b.size)}</span> ·{' '}
                    {b.trigger} · {b.targets.map((t) => t.target).join(', ') || 'local'}
                  </div>
                  {result && (
                    <Status tone={result.ok ? 'ok' : 'alert'} className={`${styles.resultInline} kc-reveal`}>
                      {result.ok ? 'Verified' : `Verify failed${result.error ? `: ${result.error}` : ''}`}
                    </Status>
                  )}
                </div>
                <a className={styles.download} href={`/api/backups/${b.name}/download?source=local`}>
                  Download
                </a>
                <button type="button" className={shared.btnSmall} onClick={() => verify.mutate(b.name)} disabled={verify.isPending}>
                  Verify
                </button>
                <button
                  type="button"
                  className={shared.btnDanger}
                  onClick={() => {
                    setRestoreError(null)
                    setRestoreTarget(b)
                  }}
                >
                  Restore
                </button>
                <button
                  type="button"
                  className={shared.btnDanger}
                  onClick={() => setConfirmDelete({ open: true, name: b.name })}
                  disabled={del.isPending}
                >
                  Delete
                </button>
              </div>
            )
          })}
        </div>
      )}

      <div className={styles.sectionHeading}>Remote targets</div>
      {targets.length === 0 ? (
        <p className={shared.help}>No remote push target configured — backups stay local only.</p>
      ) : (
        <div className={shared.table}>
          {targets.map((t) => (
            <div key={t.id} className={shared.tableRow}>
              <div className={shared.tableMeta}>
                <div className={shared.tableLabel}>{t.label}</div>
                <div className={shared.tableSub}>{t.kind}</div>
              </div>
              <button type="button" className={shared.btnSmall} onClick={() => testTarget.mutate(t.id)} disabled={testTarget.isPending}>
                Test
              </button>
              <button type="button" className={shared.btnSmall} onClick={() => setTargetModal({ open: true, target: t })}>
                Edit
              </button>
              <button
                type="button"
                className={shared.btnDanger}
                onClick={() => setConfirmRemove({ open: true, target: t })}
                disabled={deleteTarget.isPending}
              >
                Remove
              </button>
              {testTarget.data && testTarget.variables === t.id && (
                <Status tone={testTarget.data.ok ? 'ok' : 'alert'} className={`${styles.resultInline} kc-reveal`}>
                  {testTarget.data.ok ? 'Connection works' : `Failed${testTarget.data.error ? `: ${testTarget.data.error}` : ''}`}
                </Status>
              )}
            </div>
          ))}
        </div>
      )}
      <div className={shared.actions}>
        <button type="button" className={shared.btn} onClick={() => setTargetModal({ open: true, target: null })}>
          Add target
        </button>
      </div>

      <RestoreConfirmModal
        backup={restoreTarget}
        onClose={() => {
          setRestoreTarget(null)
          setRestoreError(null)
        }}
        onConfirm={() => restoreTarget && restore.mutate(restoreTarget.name)}
        busy={restore.isPending}
        error={restoreError}
      />
      <ConfirmModal
        open={confirmDelete.open}
        title="Delete backup"
        confirmLabel={del.isPending ? 'Deleting…' : 'Delete backup'}
        onConfirm={() => del.mutate(confirmDelete.name)}
        onClose={() => setConfirmDelete((c) => ({ ...c, open: false }))}
        busy={del.isPending}
      >
        <p className={styles.confirmText}>
          <span className={shared.mono}>{confirmDelete.name}</span> is removed from this server. Copies already pushed to a
          remote target stay there.
        </p>
      </ConfirmModal>
      <ConfirmModal
        open={confirmRemove.open}
        title="Remove target"
        confirmLabel={deleteTarget.isPending ? 'Removing…' : 'Remove target'}
        onConfirm={() => confirmRemove.target && deleteTarget.mutate(confirmRemove.target.id)}
        onClose={() => setConfirmRemove((c) => ({ ...c, open: false }))}
        busy={deleteTarget.isPending}
      >
        <p className={styles.confirmText}>
          Backups stop being pushed to {confirmRemove.target?.label ?? 'this target'}. What is already stored there is not
          deleted.
        </p>
      </ConfirmModal>
      <BackupTargetModal
        open={targetModal.open}
        target={targetModal.target}
        onClose={() => setTargetModal({ open: false, target: null })}
      />
    </div>
  )
}
