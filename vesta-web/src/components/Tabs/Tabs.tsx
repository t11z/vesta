import type { KeyboardEvent } from 'react'
import styles from './Tabs.module.css'

export interface TabDef<K extends string> {
  key: K
  label: string
  /** Shown as a badge after the label; absent or `null` shows none. */
  count?: number | null
  /** A dot after the badge: `open` for something waiting on the operator, `alert` for something not in effect. */
  mark?: 'open' | 'alert' | null
}

export interface TabsProps<K extends string> {
  tabs: readonly TabDef<K>[]
  value: K
  onChange: (key: K) => void
  /** Accessible name of the tab list. */
  label: string
  /** Prefix for the tab and panel ids; the panel carries `${idBase}-panel`. */
  idBase: string
  className?: string
}

/**
 * vesta's tab strip, on Deep Field's Tabs (`ts-tabs__list`/`ts-tabs__tab`):
 * the selected tab carries a 2px accent stroke on its lower edge, which sits
 * on the header band's bottom line. Arrow keys move between tabs (WAI-ARIA
 * tabs pattern, automatic activation); the panel is rendered by the caller
 * with `tabPanelProps(idBase, value)` — key that element on `value` and give
 * it `kc-swap` so a switch cross-fades. On a narrow viewport the strip
 * scrolls sideways and fades at the edge it continues past.
 */
export default function Tabs<K extends string>({ tabs, value, onChange, label, idBase, className }: TabsProps<K>) {
  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, number | 'first' | 'last'> = { ArrowRight: 1, ArrowLeft: -1, Home: 'first', End: 'last' }
    const step = keys[event.key]
    if (step === undefined) return
    event.preventDefault()
    const at = tabs.findIndex((t) => t.key === value)
    const index = step === 'first' ? 0 : step === 'last' ? tabs.length - 1 : (at + step + tabs.length) % tabs.length
    const next = tabs[index]
    onChange(next.key)
    document.getElementById(`${idBase}-tab-${next.key}`)?.focus()
  }

  return (
    <div className={`${styles.strip}${className ? ` ${className}` : ''}`}>
      <div className={`ts-tabs__list ${styles.list}`} role="tablist" aria-label={label} onKeyDown={onKey}>
        {tabs.map((t) => {
          const selected = t.key === value
          return (
            <button
              key={t.key}
              id={`${idBase}-tab-${t.key}`}
              type="button"
              role="tab"
              className={`ts-tabs__tab ${styles.tab}`}
              aria-selected={selected}
              aria-controls={`${idBase}-panel`}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(t.key)}
            >
              {t.label}
              {t.count != null && (
                <>
                  <span className="ts-sr"> · </span>
                  <span className={styles.count}>{t.count}</span>
                </>
              )}
              {t.mark && (
                <span className={`${styles.mark} ${t.mark === 'alert' ? styles.markAlert : ''}`}>
                  <span className="ts-sr">{t.mark === 'alert' ? ' · not in effect' : ' · waiting on you'}</span>
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** Props for the element that shows the selected tab's content. */
export function tabPanelProps(idBase: string, value: string) {
  return { id: `${idBase}-panel`, role: 'tabpanel' as const, 'aria-labelledby': `${idBase}-tab-${value}`, tabIndex: 0 }
}
