import { useEffect, useRef, useState } from 'react'
import type { HostSection } from '../../api/types'
import { SeverityStatus } from '../../components/Status/Status'
import { areaVerdict, hostAreas, type Area } from './areas'
import { askVesta } from './askVesta'
import { formatSince } from './format'
import RecommendationBlock from './RecommendationBlock'
import SectionBody from './SectionBody'
import { humanizeSectionName, isDiskSection } from './sections'
import type { RawSection } from './types'
import styles from './AreasTab.module.css'

export interface AreasTabProps {
  agentId: string
  sections: HostSection[]
  snapshot: Record<string, RawSection> | null
  aiEnabled: boolean
  /** The open area's key; null or unknown opens the first area. */
  area: string | null
  /** A section to open and scroll to (`?section=`), e.g. from a Today row. */
  focusSection: string | null
  onSelectArea: (key: string) => void
}

/** One collapsible block on an area page. `disk` and `disk_smart` share one body, so they share one block. */
interface Block {
  key: string
  /** The section the block is titled and opened by: the first of its sections in the area's order. */
  lead: HostSection
  sections: HostSection[]
}

function blockKey(name: string): string {
  return isDiskSection(name) ? 'disk' : name.toLowerCase()
}

function blocksOf(area: Area): Block[] {
  const blocks = new Map<string, Block>()
  for (const s of area.reported) {
    const key = blockKey(s.name)
    const block = blocks.get(key)
    if (block) block.sections.push(s)
    else blocks.set(key, { key, lead: s, sections: [s] })
  }
  return [...blocks.values()]
}

function isPosture(s: HostSection): boolean {
  return !s.attention && (s.tier === 'posture' || (s.tier === undefined && s.status === 'posture'))
}

/**
 * Every section the machine reports, grouped into areas — storage and
 * hardware, security, power, … — with one area open at a time. The open area
 * states itself in one sentence, then lists its sections: open findings and
 * standing facts expanded with the rule's sentence, everything else collapsed
 * to one line that opens the section's own data, including the bodies that
 * change the host (web filter, accounts).
 */
export default function AreasTab({ agentId, sections, snapshot, aiEnabled, area, focusSection, onSelectArea }: AreasTabProps) {
  const areas = hostAreas(sections)
  if (areas.length === 0) {
    return (
      <div className="ts-empty">
        <h2 className="ts-empty__title">No sections reported yet</h2>
      </div>
    )
  }
  const current = areas.find((a) => a.key === area) ?? areas[0]
  return <AreasLayout {...{ agentId, snapshot, aiEnabled, focusSection, onSelectArea, areas, current }} />
}

interface AreasLayoutProps extends Omit<AreasTabProps, 'sections' | 'area'> {
  areas: Area[]
  current: Area
}

function AreasLayout({ agentId, snapshot, aiEnabled, focusSection, onSelectArea, areas, current }: AreasLayoutProps) {
  // On a narrow screen the areas scroll sideways; keep the open one in view.
  const activeRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [current.key])
  const firstQuiet = areas.findIndex((a) => a.worst === null)

  return (
    <div className={styles.split}>
      <nav aria-label="Areas">
        <ul className={styles.nav}>
          {areas.map((a, i) => (
            <li key={a.key} className={i === firstQuiet && i > 0 ? styles.navBreak : undefined}>
              <button
                type="button"
                ref={a.key === current.key ? activeRef : undefined}
                className={`${styles.navItem} ${a.key === current.key ? styles.navItemOn : ''}`}
                aria-current={a.key === current.key ? 'page' : undefined}
                aria-label={a.worst ? `${a.label}, ${a.worst === 'crit' ? 'critical' : 'warning'}` : undefined}
                onClick={() => onSelectArea(a.key)}
              >
                <span className={styles.navLabel}>
                  {a.worst && (
                    <i
                      className={`${styles.navDot} ${a.worst === 'crit' ? styles.navDotAlert : styles.navDotWarn}`}
                      aria-hidden="true"
                    />
                  )}
                  {a.label}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <AreaPage
        key={current.key}
        agentId={agentId}
        area={current}
        snapshot={snapshot}
        aiEnabled={aiEnabled}
        focusSection={focusSection}
      />
    </div>
  )
}

interface AreaPageProps {
  agentId: string
  area: Area
  snapshot: Record<string, RawSection> | null
  aiEnabled: boolean
  focusSection: string | null
}

function AreaPage({ agentId, area, snapshot, aiEnabled, focusSection }: AreaPageProps) {
  const blocks = blocksOf(area)
  const focusKey = focusSection ? blockKey(focusSection) : null
  const [open, setOpen] = useState<Set<string>>(
    () =>
      new Set(
        blocks
          .filter((b) => b.key === focusKey || b.sections.some((s) => s.attention || isPosture(s)))
          .map((b) => b.key),
      ),
  )
  const focusRef = useRef<HTMLDetailsElement | null>(null)

  useEffect(() => {
    if (!focusKey) return
    setOpen((prev) => (prev.has(focusKey) ? prev : new Set(prev).add(focusKey)))
    focusRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }, [focusKey])

  function toggle(key: string, isOpen: boolean) {
    setOpen((prev) => {
      if (prev.has(key) === isOpen) return prev
      const next = new Set(prev)
      if (isOpen) next.add(key)
      else next.delete(key)
      return next
    })
  }

  return (
    <section className={`${styles.page} kc-swap`} aria-labelledby="host-area-title">
      <h2 id="host-area-title" className={styles.title}>
        {area.label}
      </h2>
      <p className={styles.verdict}>{areaVerdict(area)}</p>
      <div className={styles.blocks}>
        {blocks.map((b) => {
          const finding = b.sections.find((s) => s.attention)
          const standing = b.sections.find(isPosture)
          const marked = finding ?? standing
          const isOpen = open.has(b.key)
          const name = humanizeSectionName(b.key === 'disk' ? 'disk' : b.lead.name)
          const quiet = b.sections.map((s) => s.reason ?? s.summary).filter(Boolean).join(' · ')
          return (
            <details
              key={b.key}
              ref={b.key === focusKey ? focusRef : undefined}
              open={isOpen}
              onToggle={(e) => toggle(b.key, e.currentTarget.open)}
              className={`${styles.block} ${finding ? (finding.status === 'crit' ? styles.blockAlert : styles.blockWarn) : ''}`}
            >
              <summary className={styles.head}>
                <span className={styles.name}>{name}</span>
                {finding && <SeverityStatus severity={finding.status} />}
                {!finding && standing && <span className={styles.standing}>Standing</span>}
                <span className={styles.sectionLine}>
                  {marked
                    ? [marked.reason ?? marked.summary, formatSince(marked.age_seconds)].filter(Boolean).join(' · ')
                    : quiet}
                </span>
              </summary>
              {isOpen && (
                <div className={styles.body}>
                  {b.sections
                    .filter((s) => s.attention)
                    .map((s) => (
                      <RecommendationBlock
                        key={s.name}
                        agentId={agentId}
                        sectionName={s.name}
                        aiEnabled={aiEnabled}
                        onRemediate={(prompt) => prompt && askVesta(prompt, agentId)}
                      />
                    ))}
                  <SectionBody
                    agentId={agentId}
                    name={b.lead.name}
                    details={b.lead.details as Record<string, unknown> | undefined}
                    snapshot={snapshot}
                  />
                </div>
              )}
            </details>
          )
        })}
      </div>
    </section>
  )
}
