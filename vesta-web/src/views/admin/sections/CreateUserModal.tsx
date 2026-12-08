import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../../../api/client'
import Modal from '../../../components/Modal/Modal'
import type { FleetResponse, Role } from '../../../api/types'
import type { AdminUser } from '../types'
import shared from '../shared.module.css'

export interface CreateUserModalProps {
  open: boolean
  onClose: () => void
}

const ROLES: Role[] = ['user', 'operator', 'superuser']

/** Admin → Users → ADD USER. `POST /api/users`; `hosts` is sent only when the role is `user`. */
export default function CreateUserModal({ open, onClose }: CreateUserModalProps) {
  const queryClient = useQueryClient()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<Role>('user')
  const [hosts, setHosts] = useState<string[]>([])

  const fleet = useQuery({ queryKey: ['fleet'], queryFn: () => api.get<FleetResponse>('/api/fleet'), enabled: open })

  const create = useMutation({
    mutationFn: () =>
      api.post<AdminUser>('/api/users', {
        username: username.trim(),
        password,
        role,
        ...(role === 'user' ? { hosts } : {}),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] })
      reset()
      onClose()
    },
  })

  function reset() {
    setUsername('')
    setPassword('')
    setRole('user')
    setHosts([])
  }

  function handleClose() {
    reset()
    create.reset()
    onClose()
  }

  function toggleHost(id: string) {
    setHosts((h) => (h.includes(id) ? h.filter((x) => x !== id) : [...h, id]))
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Add user"
      width={460}
      actions={
        <>
          <button type="button" className="ts-btn ts-btn--ghost" onClick={handleClose}>
            Cancel
          </button>
          <button
            type="submit"
            form="create-user-form"
            className={shared.btnPrimary}
            disabled={!username.trim() || !password || create.isPending}
          >
            {create.isPending ? 'Creating…' : 'Create user'}
          </button>
        </>
      }
    >
      <form
        id="create-user-form"
        className={shared.formBody}
        onSubmit={(e) => {
          e.preventDefault()
          create.mutate()
        }}
      >
        {create.isError && (
          <div className={shared.errorBox}>{create.error instanceof ApiError ? create.error.message : 'Could not create the user.'}</div>
        )}
        <label className={shared.field}>
          <span className={shared.fieldLabel}>Username</span>
          <input type="text" className={shared.input} value={username} onChange={(e) => setUsername(e.target.value)} required />
        </label>
        <label className={shared.field}>
          <span className={shared.fieldLabel}>Password</span>
          <input type="password" className={shared.input} value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        <label className={shared.field}>
          <span className={shared.fieldLabel}>Role</span>
          <select className={shared.input} value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        {role === 'user' && (
          <div className={`${shared.field} kc-reveal`}>
            <span className={shared.fieldLabel}>Host scope</span>
            <div className={shared.checkList}>
              {fleet.data?.agents.map((a) => (
                <label key={a.agent_id} className={shared.check}>
                  <input type="checkbox" checked={hosts.includes(a.agent_id)} onChange={() => toggleHost(a.agent_id)} />
                  {a.agent_id}
                </label>
              ))}
            </div>
          </div>
        )}
      </form>
    </Modal>
  )
}
