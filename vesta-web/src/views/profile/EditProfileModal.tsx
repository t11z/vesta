import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../../api/client'
import Modal from '../../components/Modal/Modal'
import type { ProfileMe } from './types'
import shared from './shared.module.css'

export interface EditProfileModalProps {
  open: boolean
  onClose: () => void
  me: ProfileMe
}

/**
 * Profile identity card → EDIT PROFILE. `PATCH /api/me` only accepts
 * `{email}` — the account's username is not user-editable server-side, so
 * this modal does not offer a name field. The picture is the address's
 * Gravatar, so the email is also where the picture is changed.
 */
export default function EditProfileModal({ open, onClose, me }: EditProfileModalProps) {
  const queryClient = useQueryClient()
  const [email, setEmail] = useState(me.email ?? '')

  useEffect(() => {
    if (open) setEmail(me.email ?? '')
  }, [open, me.email])

  const save = useMutation({
    mutationFn: () => api.patch<ProfileMe>('/api/me', { email: email.trim() || null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['me'] })
      onClose()
    },
  })

  return (
    <Modal open={open} onClose={onClose} title="Edit profile" width={460}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save.mutate()
        }}
      >
        <div className={shared.body}>
          {save.isError && (
            <div className={shared.errorBox}>
              {save.error instanceof ApiError ? save.error.message : 'Could not save the profile. Try again.'}
            </div>
          )}
          <label className={shared.field}>
            <span className={shared.fieldLabel}>Email</span>
            <input type="email" className={shared.input} value={email} onChange={(e) => setEmail(e.target.value)} />
            <span className={shared.help}>
              Your picture is this address's Gravatar. Without one, your initials stand in.
            </span>
          </label>
        </div>
        <div className={shared.footer}>
          <button type="button" className={shared.btnGhost} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={shared.btnPrimary} disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save profile'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
