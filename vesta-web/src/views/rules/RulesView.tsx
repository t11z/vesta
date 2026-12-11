import { useMemo } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import EmptyState from '../../components/EmptyState/EmptyState'
import Loading from '../../components/Loading/Loading'
import Page from '../../components/Page/Page'
import Panel from '../../components/Panel/Panel'
import Status from '../../components/Status/Status'
import Tabs, { tabPanelProps, type TabDef } from '../../components/Tabs/Tabs'
import type { ProfileMe } from '../profile/types'
import type { RawSettingsResponse, Steward } from '../admin/types'
import { mapSettingsGroups } from '../admin/settingsMap'
import ShellPolicySection from '../admin/sections/ShellPolicySection'
import type { WebfilterBypassRequest, WebfilterOverview } from '../host/types'
import { formatRelativeTime } from '../host/format'
import {
  isUnused,
  liveAuthorizations,
  rulesVerdict,
  UNUSED_AFTER_DAYS,
  WEBFILTER_STATE_WORD,
  webfilterState,
  type WebfilterState,
} from './model'
import {
  useAllAuthorizations,
  useAllWebfilterRequests,
  useAllWebfilters,
  useFleetAgents,
  useStewards,
  useTicketRules,
  useTicketRuleVocabulary,
  useTrackedSuppressions,
} from './queries'
import WebFilterTab from './WebFilterTab'
import TicketRulesTab from './TicketRulesTab'
import SuppressionsTab from './SuppressionsTab'
import StewardAuthorizationsTab from './StewardAuthorizationsTab'
import styles from './Rules.module.css'

/** `#/rules/:kind` slugs, in tab order. Web filter is the default. */
export const RULE_KINDS = ['web-filter', 'auto-tickets', 'suppressions', 'shell', 'steward-authorizations'] as const
export type RuleKind = (typeof RULE_KINDS)[number]

/**
 * `#/rules/:kind` — the standing decisions vesta applies without being asked,
 * one tab per kind of rule. Each tab reads the routes that own its rules; the
 * page adds nothing to the server. The shell policy is a superuser setting
 * (`/api/settings`, `/api/policy/shell-allow`), so its tab is drawn only for
 * a superuser.
 */
export default function RulesView() {
  const { kind: rawKind } = useParams<{ kind?: string }>()
  const navigate = useNavigate()
  const now = useMemo(() => new Date(), [])

  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<ProfileMe>('/api/me') })
  const isSuperuser = me.data?.role === 'superuser'
  const isOperator = me.data ? me.data.role !== 'user' : false

  const fleet = useFleetAgents()
  const agentIds = useMemo(() => (fleet.data?.agents ?? []).map((a) => a.agent_id).sort(), [fleet.data])
  const webfilterQueries = useAllWebfilters(isOperator ? agentIds : [])
  const overviews = webfilterQueries.flatMap((q) => (q.data ? [q.data] : []))
  const unreadable = agentIds.filter((_, i) => webfilterQueries[i]?.isError)
  const filtered = overviews.filter((o) => o.config.enforcement !== 'off').map((o) => o.agent_id)
  const requestQueries = useAllWebfilterRequests(isOperator ? filtered : [])
  const requests = requestQueries.flatMap((q) =>
    q.data ? q.data.requests.map((request) => ({ agentId: q.data.agent_id, request })) : [],
  ) as { agentId: string; request: WebfilterBypassRequest }[]

  const ticketRules = useTicketRules()
  const vocabulary = useTicketRuleVocabulary()
  const suppressions = useTrackedSuppressions()
  const stewards = useStewards()
  const stewardList = useMemo(
    () => (stewards.data?.stewards ?? []).filter((s): s is Steward => !('invalid' in s && s.invalid)),
    [stewards.data],
  )
  const authQueries = useAllAuthorizations(isOperator ? stewardList.map((s) => s.id) : [])
  const authorizations = liveAuthorizations(authQueries.flatMap((q) => q.data?.authorizations ?? []))
  const titles = Object.fromEntries(stewardList.map((s) => [s.id, s.title]))

  const settings = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.get<RawSettingsResponse>('/api/settings'),
    enabled: isSuperuser,
  })
  const shellRows = useMemo(
    () => (settings.data ? (mapSettingsGroups(settings.data).find((g) => g.key === 'shell-policy')?.rows ?? []) : []),
    [settings.data],
  )

  if (me.isLoading) {
    return (
      <Page header={<h1 className={`${styles.title} kc-h1`}>Rules</h1>}>
        <Loading>Reading the rules…</Loading>
      </Page>
    )
  }
  if (me.isError || !me.data) {
    return (
      <Page header={<h1 className={`${styles.title} kc-h1`}>Rules</h1>}>
        <EmptyState title="Could not read your account" message="Something went wrong. Reload to try again." />
      </Page>
    )
  }
  if (!isOperator) {
    return (
      <Page header={<h1 className={`${styles.title} kc-h1`}>Rules</h1>}>
        <EmptyState title="Operators only" message="Rules apply to every machine, so they are kept for operators and superusers." />
      </Page>
    )
  }

  const kinds = RULE_KINDS.filter((k) => k !== 'shell' || isSuperuser)
  if (!rawKind) return <Navigate to="/rules/web-filter" replace />
  if (!(kinds as readonly string[]).includes(rawKind)) return <Navigate to="/rules/web-filter" replace />
  const kind = rawKind as RuleKind

  const filters = overviews
    .map((o) => ({ agentId: o.agent_id, state: webfilterState(o) }))
    .filter((w): w is { agentId: string; state: Exclude<WebfilterState, 'off'> } => w.state !== 'off')
  const tRules = ticketRules.data?.rules ?? []
  const sRules = suppressions.data?.rules ?? []
  const unused = [...tRules, ...sRules].filter((r) => isUnused(r, now))
  const notApplied = filters.filter((w) => w.state !== 'applied')

  const loading = fleet.isLoading || webfilterQueries.some((q) => q.isLoading) || ticketRules.isLoading || suppressions.isLoading || stewards.isLoading
  const verdict = loading
    ? 'Reading the rules…'
    : rulesVerdict({ webfilters: filters, requests: requests.length, ticketRules: tRules, suppressions: sRules, authorizations })

  const latest = [
    ...overviews.filter((o) => o.config.enforcement !== 'off').map((o) => o.config.updated_at),
    ...tRules.map((r) => r.created_at),
    ...sRules.map((r) => r.created_at),
    ...authorizations.map((a) => a.granted_at),
  ]
    .filter((v): v is string => Boolean(v))
    .sort()
    .at(-1)

  const tabs: TabDef<RuleKind>[] = [
    { key: 'web-filter', label: 'Web filter', count: filters.length, mark: notApplied.length > 0 ? 'alert' : requests.length > 0 ? 'open' : null },
    { key: 'auto-tickets', label: 'Auto-tickets', count: tRules.length, mark: tRules.some((r) => isUnused(r, now)) ? 'open' : null },
    { key: 'suppressions', label: 'Suppressions', count: sRules.length, mark: sRules.some((r) => isUnused(r, now)) ? 'open' : null },
    { key: 'shell', label: 'Shell' },
    { key: 'steward-authorizations', label: 'Steward authorizations', count: authorizations.length },
  ]
  const visibleTabs = tabs.filter((t) => (kinds as readonly string[]).includes(t.key))

  const header = (
    <>
      <h1 className={`${styles.title} kc-h1`}>Rules</h1>
      <p className={styles.verdict}>{verdict}</p>
      <dl className={styles.facts}>
        {latest && (
          <div>
            <dt>Last change</dt>
            <dd>{formatRelativeTime(latest)}</dd>
          </div>
        )}
        <div>
          <dt>Unused {UNUSED_AFTER_DAYS} d</dt>
          <dd>{unused.length === 0 ? 'none' : `${unused.length} ${unused.length === 1 ? 'rule' : 'rules'}`}</dd>
        </div>
      </dl>
      <Tabs tabs={visibleTabs} value={kind} onChange={(k) => navigate(`/rules/${k}`)} label="Rule type" idBase="rules" />
    </>
  )

  const unusedHere = (kind === 'auto-tickets' ? tRules : kind === 'suppressions' ? sRules : []).filter((r) => isUnused(r, now)).length
  const aside =
    kind === 'web-filter' && (requests.length > 0 || notApplied.length > 0) ? (
      <WebFilterNeeds overviews={overviews} requests={requests} />
    ) : unusedHere > 0 ? (
      <UnusedNeeds count={unusedHere} />
    ) : undefined

  return (
    <Page header={header} headerClassName={styles.head} aside={aside}>
      <div {...tabPanelProps('rules', kind)} key={kind} className={`${styles.panel} kc-swap`}>
        {loading ? (
          <Loading>Reading the rules…</Loading>
        ) : kind === 'web-filter' ? (
          <WebFilterTab overviews={overviews} unreadable={unreadable} requests={requests} primary={requests.length === 0 && notApplied.length === 0} />
        ) : kind === 'auto-tickets' ? (
          <TicketRulesTab rules={tRules} vocabulary={vocabulary.data} agentIds={agentIds} />
        ) : kind === 'suppressions' ? (
          <SuppressionsTab rules={sRules} agentIds={agentIds} now={now} />
        ) : kind === 'shell' ? (
          <Panel title="Shell policy">
            {settings.isLoading ? <Loading>Reading the shell policy…</Loading> : <ShellPolicySection rows={shellRows} />}
          </Panel>
        ) : (
          <StewardAuthorizationsTab authorizations={authorizations} titles={titles} />
        )}
      </div>
    </Page>
  )
}

/** The web filter tab's "Needs you": unblock requests first, then filters not in effect. */
function WebFilterNeeds({ overviews, requests }: { overviews: WebfilterOverview[]; requests: { agentId: string; request: WebfilterBypassRequest }[] }) {
  const broken = overviews.filter((o) => {
    const s = webfilterState(o)
    return s !== 'off' && s !== 'applied'
  })
  let primaryUsed = false
  const primary = () => {
    const first = !primaryUsed
    primaryUsed = true
    return first ? 'ts-btn ts-btn--primary' : 'ts-btn'
  }
  return (
    <Panel title="Needs you" flush>
      <ul className={styles.need}>
        {requests.map(({ agentId, request }) => (
          <li key={request.ticket.id}>
            <Status tone="neutral">Request · {formatRelativeTime(request.ticket.created_at)}</Status>
            <b>
              {agentId} asks for {request.requested_domains.join(', ') || 'a domain'}
            </b>
            <p>Ticket #{request.ticket.number}.</p>
            <div className={styles.needActions}>
              <Link to={`/rules/web-filter/${encodeURIComponent(agentId)}`} className={primary()}>
                Review
              </Link>
              <Link to={`/inbox/ticket/${request.ticket.id}`} className="ts-btn ts-btn--ghost">
                Open ticket
              </Link>
            </div>
          </li>
        ))}
        {broken.map((o) => {
          const s = webfilterState(o) as Exclude<WebfilterState, 'off' | 'applied'>
          return (
            <li key={o.agent_id}>
              <Status tone="alert">{WEBFILTER_STATE_WORD[s]}</Status>
              <b>{o.agent_id} runs an older filter</b>
              <p>
                {o.config.updated_at ? `Changed ${formatRelativeTime(o.config.updated_at)}. ` : ''}
                {s === 'oversize' ? 'The list is over the cap; turn a category off.' : s === 'failed' ? 'The machine refused the last apply.' : 'Applies when the machine takes it.'}
              </p>
              <div className={styles.needActions}>
                <Link to={`/rules/web-filter/${encodeURIComponent(o.agent_id)}`} className={primary()}>
                  Open filter
                </Link>
              </div>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

function UnusedNeeds({ count }: { count: number }) {
  return (
    <Panel title="Needs you" flush>
      <ul className={styles.need}>
        <li>
          <Status tone="neutral">Unused {UNUSED_AFTER_DAYS} d</Status>
          <b>
            {count} {count === 1 ? 'rule matches' : 'rules match'} nothing
          </b>
          <p>The hygiene steward proposes removing rules unused this long.</p>
        </li>
      </ul>
    </Panel>
  )
}
