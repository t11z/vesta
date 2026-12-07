import type { ReactNode } from 'react'
import styles from './Page.module.css'

export interface PageProps {
  /** The band under the topbar: a verdict, a stat row, a machine's head. */
  header?: ReactNode
  /** Extra class on the header band (a wash, a hero that brings its own padding). */
  headerClassName?: string
  /** The detail column right of the content; stacks below it on a narrow viewport. */
  aside?: ReactNode
  children: ReactNode
  className?: string
}

/**
 * One view inside the shell: Deep Field's header band, content column and
 * optional detail column. The shell classes carry no responsive rules, so the
 * stacking below 1100px and the room for the mobile tab bar live here, once,
 * instead of in every view.
 */
export default function Page({ header, headerClassName, aside, children, className }: PageProps) {
  return (
    <div className={`${styles.root} kc-view${className ? ` ${className}` : ''}`}>
      {header !== undefined && (
        <div className={`ts-shell__header ${styles.header}${headerClassName ? ` ${headerClassName}` : ''}`}>{header}</div>
      )}
      <div className={`ts-shell__body ${styles.body}${aside ? ` ts-shell__body--aside ${styles.withAside}` : ''}`}>
        <div className={`ts-shell__content ${styles.content}`}>{children}</div>
        {aside && <aside className={styles.aside}>{aside}</aside>}
      </div>
    </div>
  )
}
