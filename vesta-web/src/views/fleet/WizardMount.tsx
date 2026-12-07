import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import Wizard from '../../components/Wizard/Wizard'

/**
 * The "Add a PC" trigger and the wizard it opens. Refreshes the fleet once a
 * host is actually provisioned (a share link minted, or the installer
 * download started).
 */
export default function WizardMount() {
  const [open, setOpen] = useState(false)
  const queryClient = useQueryClient()

  return (
    <>
      <button type="button" className="ts-btn" onClick={() => setOpen(true)}>
        Add a PC
      </button>
      <Wizard
        open={open}
        onClose={() => setOpen(false)}
        onProvisioned={() => queryClient.invalidateQueries({ queryKey: ['fleet'] })}
      />
    </>
  )
}
