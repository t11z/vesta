import type { ReactNode } from 'react'
import styles from './Panel.module.css'

export interface PanelProps {
  title: ReactNode
  /** Right side of the head: a count, a filter, a view switch. */
  actions?: ReactNode
  foot?: ReactNode
  /** No body padding: for a table or a list that draws its own rows. */
  flush?: boolean
  children: ReactNode
  className?: string
}

/** Deep Field's panel: a titled surface with an optional action slot and foot. */
export default function Panel({ title, actions, foot, flush, children, className }: PanelProps) {
  return (
    <section className={`ts-panel${flush ? ' ts-panel--flush' : ''}${className ? ` ${className}` : ''}`}>
      <header className={`ts-panel__head ${styles.head}`}>
        <h2 className="ts-panel__title">{title}</h2>
        {actions && <div className={`ts-panel__actions ${styles.actions}`}>{actions}</div>}
      </header>
      <div className="ts-panel__body">{children}</div>
      {foot && <footer className="ts-panel__foot">{foot}</footer>}
    </section>
  )
}
