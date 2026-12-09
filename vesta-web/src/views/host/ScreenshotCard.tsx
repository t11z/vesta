import { useState } from 'react'
import Modal from '../../components/Modal/Modal'
import Panel from '../../components/Panel/Panel'
import { useCaptureScreenshot } from './api'
import styles from './ScreenshotCard.module.css'

export interface ScreenshotCardProps {
  agentId: string
}

/**
 * `GET /api/agent/{id}/screenshot?t=` — cache-busted on every mount AND on
 * every recapture (notes/api-contract-actual.md §6: re-rendering for any
 * reason re-fetches the image in the old dashboard; kept here since nothing
 * signals "this is definitely still current" between pushes).
 * `onError` collapses to the "none yet" placeholder rather than a broken
 * image icon — the agent may never have captured one.
 *
 * The thumbnail crops to 16:9 (`object-fit: cover`); clicking it opens the
 * uncropped image in a modal.
 */
export default function ScreenshotCard({ agentId }: ScreenshotCardProps) {
  const [bust, setBust] = useState(() => Date.now())
  const [broken, setBroken] = useState(false)
  const [enlarged, setEnlarged] = useState(false)
  const capture = useCaptureScreenshot(agentId)
  const src = `/api/agent/${encodeURIComponent(agentId)}/screenshot?t=${bust}`

  function recapture() {
    capture.mutate(undefined, {
      onSuccess: () => {
        setBroken(false)
        setBust(Date.now())
      },
    })
  }

  return (
    <Panel
      title="Last screenshot"
      actions={
        <button type="button" className="ts-btn" onClick={recapture} disabled={capture.isPending}>
          {capture.isPending ? 'Capturing…' : 'Recapture'}
        </button>
      }
    >
      <div className={styles.frame}>
        {broken ? (
          <span>None yet</span>
        ) : (
          <button type="button" className={styles.zoom} onClick={() => setEnlarged(true)} aria-label="Enlarge screenshot">
            <img key={bust} src={src} alt="" className={`${styles.image} kc-swap`} onError={() => setBroken(true)} />
          </button>
        )}
      </div>
      {capture.isError && (
        <p role="status" className={`${styles.error} kc-reveal`}>
          Could not capture a screenshot: {capture.error instanceof Error ? capture.error.message : 'Unknown error.'}
        </p>
      )}
      <Modal open={enlarged && !broken} onClose={() => setEnlarged(false)} width={1280} title={`Screenshot · ${agentId}`}>
        <img src={src} alt={`Screenshot of ${agentId}`} className={styles.full} />
      </Modal>
    </Panel>
  )
}
