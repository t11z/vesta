import { Link, useParams } from 'react-router'
import EmptyState from '../../components/EmptyState/EmptyState'
import Loading from '../../components/Loading/Loading'
import Page from '../../components/Page/Page'
import Panel from '../../components/Panel/Panel'
import Status from '../../components/Status/Status'
import { useWebfilter } from '../host/api'
import { formatRelativeTime } from '../host/format'
import WebFilterBody from '../host/sections/WebFilterBody'
import { WEBFILTER_STATE_WORD, webfilterState } from './model'
import styles from './Rules.module.css'

/**
 * `#/rules/web-filter/:host` — one machine's web filter. The editor is the
 * one the host page's Web filter section opens; there is exactly one, so a
 * change made in either place is the same change.
 */
export default function WebFilterEditor() {
  const { host } = useParams<{ host: string }>()
  const agentId = host ?? ''
  const overview = useWebfilter(agentId, agentId !== '')

  const title = <h1 className={`${styles.title} kc-h1`}>{agentId}</h1>
  if (overview.isPending) {
    return (
      <Page header={title}>
        <Loading>Reading the web filter…</Loading>
      </Page>
    )
  }
  if (overview.isError || !overview.data) {
    return (
      <Page header={title}>
        <EmptyState title="Could not load this web filter" message={overview.error instanceof Error ? overview.error.message : 'Unknown error.'} />
        <Link to="/rules/web-filter" className="ts-link ts-link--quiet">
          Back to the web filters
        </Link>
      </Page>
    )
  }

  const o = overview.data
  const state = webfilterState(o)
  const header = (
    <>
      <div className="ts-label">Web filter</div>
      <h1 className={`${styles.title} kc-h1`}>
        {agentId}{' '}
        {state === 'off' ? <Status tone="neutral">Off</Status> : <Status tone={state === 'applied' ? 'ok' : 'alert'}>{WEBFILTER_STATE_WORD[state]}</Status>}
      </h1>
      <dl className={styles.facts}>
        <div>
          <dt>Applied</dt>
          <dd>{o.applied.at ? formatRelativeTime(o.applied.at) : 'never'}</dd>
        </div>
        <div>
          <dt>Changed</dt>
          <dd>{o.config.updated_at ? formatRelativeTime(o.config.updated_at) : 'never'}</dd>
        </div>
        <div>
          <dt>Machine</dt>
          <dd>
            <Link to={`/fleet/${encodeURIComponent(agentId)}`} className="ts-link ts-link--quiet">
              Open
            </Link>
          </dd>
        </div>
      </dl>
    </>
  )

  return (
    <Page header={header}>
      <Panel title="Filter">
        <WebFilterBody agentId={agentId} overview={o} />
      </Panel>
    </Page>
  )
}
