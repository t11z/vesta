import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { StewardMode } from '../../views/admin/types'
import styles from './AskVestaDrawer.module.css'

/** A steward the drawer offers to talk to. */
export interface ChatSteward {
  id: string
  title: string
  mode: StewardMode
}

/** The ticket assistant's own steward: a ticket's conversation, never this picker's. */
const TRIAGE = 'triage'

/**
 * The stewards a conversation can talk to: every valid steward that is on,
 * except triage. Fetched with the plain client, like the run card's title: the
 * drawer stays renderable without a query client, and a failure only leaves
 * vesta itself to talk to.
 */
export function useChatStewards(enabled: boolean): ChatSteward[] {
  const [stewards, setStewards] = useState<ChatSteward[]>([])
  useEffect(() => {
    if (!enabled) return
    let live = true
    api
      .get<{ enabled?: boolean; stewards: Array<{ id: string; title?: string; mode?: StewardMode; invalid?: boolean }> }>(
        '/api/stewards',
      )
      .then((res) => {
        if (!live || res.enabled === false) return
        setStewards(
          res.stewards
            .filter((s) => !s.invalid && s.id !== TRIAGE && s.mode && s.mode !== 'off')
            .map((s) => ({ id: s.id, title: s.title || s.id, mode: s.mode as StewardMode })),
        )
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [enabled])
  return stewards
}

export interface StewardPickerProps {
  stewards: ChatSteward[]
  value: string
  /** False once the conversation has a message: who it talks to is settled for it. */
  editable: boolean
  onPick: (stewardId: string) => void
}

/**
 * "Talking to": vesta, or one steward. Talking to a steward gives the
 * conversation that steward's instructions, skills, tools and model, and its
 * switches: one that may make changes does so without asking, which the line
 * under the picker says every time it is chosen.
 */
export default function StewardPicker({ stewards, value, editable, onPick }: StewardPickerProps) {
  const picked = stewards.find((s) => s.id === value) ?? null
  // A conversation loaded from history may name a steward no longer offered:
  // it is still shown, so the picker never names someone the transcript did not talk to.
  const missing = value && !picked
  return (
    <div className={styles.talkingTo}>
      <label className={styles.talkingLabel}>
        <span>Talking to</span>
        <span className={`ts-input ts-select ${styles.talkingSelect}`}>
        <select
          className="ts-input__el"
          value={value}
          disabled={!editable}
          title={editable ? undefined : 'Start a new conversation to talk to someone else'}
          onChange={(e) => onPick(e.target.value)}
        >
          <option value="">vesta</option>
          {stewards.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
              {s.mode === 'act' ? ' · changes PCs without asking' : ''}
            </option>
          ))}
          {missing && <option value={value}>{value} (no longer offered)</option>}
        </select>
        </span>
      </label>
      {picked?.mode === 'act' && (
        <p className={styles.talkingWarning} data-testid="steward-acts-warning">
          This steward changes things on PCs without asking you first.
        </p>
      )}
    </div>
  )
}
