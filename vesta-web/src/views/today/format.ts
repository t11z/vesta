import type { Kpi, TodayItem } from '../../api/types'
import type { StatusTone } from '../../components/Status/Status'

/**
 * Splits the server's `verdict_sentence` into up to two display lines at its
 * first sentence boundary ("Two machines need attention. The other four are
 * quiet."). A single-sentence verdict (the all-quiet case) stays on one line.
 */
export function splitVerdict(sentence: string): [string, string | null] {
  const trimmed = sentence.trim()
  const boundary = trimmed.indexOf('. ')
  if (boundary === -1) return [trimmed, null]
  return [trimmed.slice(0, boundary + 1), trimmed.slice(boundary + 2).trim() || null]
}

/** `Monday, 7 December · read 14:02`, from the response's own `generated_at`. */
export function todayLabel(generatedAt: string): string {
  const date = new Date(generatedAt)
  if (Number.isNaN(date.getTime())) return 'Today'
  const day = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(date)
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date)
  return `${day} · read ${time}`
}

/**
 * The server sends an action as a caps label (`FREE UP SPACE`); a button reads
 * it in sentence case. Display formatting only: the wording stays the server's.
 */
export function sentenceCase(label: string): string {
  const lower = label.trim().toLowerCase()
  return lower ? acronyms(lower[0].toUpperCase() + lower.slice(1)) : ''
}

const ACRONYMS = new Set(['os', 'cpu', 'gpu', 'bios', 'dns', 'pc', 'tpm', 'uac', 'smart', 'ssd', 'usb'])

/**
 * Restores the acronyms a blanket case change flattens: the server title-cases
 * a section name (`Os Support`) and upper-cases an action (`PLAN OS UPGRADE`).
 */
export function acronyms(text: string): string {
  return text.replace(/[A-Za-z]+/g, (word) => (ACRONYMS.has(word.toLowerCase()) ? word.toUpperCase() : word))
}

/** Strips the leading `#` the API's route strings carry (`#/fleet/oma-pc`). */
export function toRoute(target: string): string {
  return target.startsWith('#') ? target.slice(1) : target
}

/** A Today row's severity as a mark and a word. `held` waits on an approval. */
export function itemState(severity: TodayItem['severity']): { tone: StatusTone; word: string } {
  switch (severity) {
    case 'crit':
      return { tone: 'alert', word: 'Critical' }
    case 'warn':
      return { tone: 'neutral', word: 'Warning' }
    case 'held':
      return { tone: 'accent', word: 'Held' }
  }
}

/**
 * Who a KPI is about, as the line under its number: up to two machine names,
 * then a count. Empty for a total nobody is behind (`Kpi.members` is `[]`).
 */
export function kpiMembers(kpi: Kpi): string {
  const names = [...new Set(kpi.members.map((m) => m.agent_id))]
  if (names.length === 0) return ''
  const shown = names.slice(0, 2).join(' · ')
  return names.length > 2 ? `${shown} +${names.length - 2}` : shown
}

/** `2 h` / `3 d` for how long a finding has stood; empty until the alert loop has aged it. */
export function shortAge(ageSeconds: number | null | undefined): string {
  if (ageSeconds == null || ageSeconds < 0) return ''
  const minutes = Math.round(ageSeconds / 60)
  if (minutes < 60) return `${Math.max(1, minutes)} min`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} h`
  return `${Math.round(hours / 24)} d`
}
