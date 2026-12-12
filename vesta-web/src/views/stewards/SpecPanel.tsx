import type { StewardConstraint, Steward } from '../admin/types'
import { shortHash, TierBadge, triggerLabel } from './badges'
import shared from '../admin/shared.module.css'
import styles from './stewards.module.css'

function describeValues(values: unknown): string {
  if (Array.isArray(values)) return values.length === 0 ? 'none' : values.join(', ')
  return values === undefined || values === null ? 'none' : String(values)
}

/**
 * One constraint, with the kind it is: **literal** values the spec fixes, a **param** the
 * values of which an admin sets on this install, or **evidence** the server computes from
 * its own records at run start. In every kind an omitted or empty argument never matches.
 */
function ConstraintItem({ constraint, steward }: { constraint: StewardConstraint; steward: Steward }) {
  let kind: string
  let values: string
  if (constraint.param !== undefined) {
    kind = 'Param'
    values = `${constraint.param} — currently ${describeValues(steward.params[constraint.param])}`
  } else if (constraint.evidence !== undefined) {
    kind = 'Evidence'
    values = `computed at run start from ${constraint.evidence}`
  } else {
    kind = 'Literal'
    values = describeValues(constraint.allowed)
  }
  return (
    <li>
      <span className={styles.kindTag}>{kind}</span>
      <span className={styles.toolName}>
        {constraint.tool}.{constraint.arg}
      </span>
      {' ∈ '}
      <span className="kc-evidence">{values}</span>
    </li>
  )
}

/** What a steward may do: its trigger, hash, budget, tools with their tiers, the constraints that bind them and the timeouts. */
export default function SpecPanel({ steward }: { steward: Steward }) {
  const builtin = steward.builtin === true
  return (
      <section className={shared.card} aria-labelledby={`spec-${steward.id}`}>
      <h3 className={styles.heading} id={`spec-${steward.id}`}>
        What it may do
      </h3>
      <dl className={styles.dl}>
        <dt>Trigger</dt>
        <dd>{triggerLabel(steward)}</dd>
        {builtin && (
          <>
            <dt>Origin</dt>
            <dd>
              Built in the dashboard{steward.source ? ` (${steward.source})` : ''}, version {steward.version}
            </dd>
          </>
        )}
        <dt>Effective hash</dt>
        <dd>
          <span className={styles.hash} title={steward.effective_hash ?? undefined}>
            {shortHash(steward.effective_hash)}
          </span>{' '}
          <span className={`${shared.help} ${styles.inline}`}>
            (the spec and its parameters together; act and every authorization are bound to it)
          </span>
        </dd>
        <dt>Budget</dt>
        <dd>{steward.budget.max_iterations} model round-trips per run</dd>
        <dt>Tools</dt>
        <dd>
          <ul className={styles.toolList} aria-label={`Tools of ${steward.title}`}>
            {steward.tools.map((tool) => (
              <li key={tool} className={styles.toolItem}>
                <span className={styles.toolName}>{tool}</span>
                <TierBadge tier={steward.tool_classes[tool]} />
                {steward.verdict_tool === tool && <span className={shared.help}>reports the verdict</span>}
              </li>
            ))}
          </ul>
        </dd>
        <dt>Constraints</dt>
        <dd>
          {steward.constraints.length === 0 ? (
            <span className={shared.help}>None: the steward has no change-tier tool to bind.</span>
          ) : (
            <ul className={styles.constraintList} aria-label="Argument constraints">
              {steward.constraints.map((c) => (
                <ConstraintItem key={`${c.tool}.${c.arg}`} constraint={c} steward={steward} />
              ))}
            </ul>
          )}
        </dd>
        <dt>Timeouts</dt>
        <dd>
          {steward.timeouts.length === 0 ? (
            <span className={shared.help}>Every call is bounded by the global ten minutes.</span>
          ) : (
            <ul className={styles.constraintList} aria-label="Per-tool timeouts">
              {steward.timeouts.map((t) => (
                <li key={t.tool}>
                  <span className={styles.toolName}>{t.tool}</span> at most {t.max_s} s
                </li>
              ))}
            </ul>
          )}
        </dd>
      </dl>
    </section>
  )
}
