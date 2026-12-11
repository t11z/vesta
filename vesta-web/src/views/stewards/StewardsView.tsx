import { useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router'
import { api, ApiError } from '../../api/client'
import type { Role } from '../../api/types'
import EmptyState from '../../components/EmptyState/EmptyState'
import Loading from '../../components/Loading/Loading'
import Page from '../../components/Page/Page'
import { NewStewardPage } from './BuilderEntry'
import InvalidStewardDetail from './InvalidStewardDetail'
import StewardCatalog from './StewardCatalog'
import StewardPage from './StewardPage'
import { useStewards } from './queries'
import shared from '../admin/shared.module.css'
import styles from './stewards.module.css'

/** `#/stewards/new`: the builder form. No built steward can be called this: ids start with `custom_`. */
export const NEW_ID = 'new'

/**
 * `#/stewards`: the stewards, as a destination of their own. Operators and up read every
 * steward and send previews; a superuser also changes them and sends runs that may act
 * (`canManage`). The server enforces both again, and refuses anything but a person signed
 * in at a browser for the consent writes — the role here only decides which controls are drawn.
 *
 * `#/stewards` is the catalog, `#/stewards/{id}` one steward (`?area=` its page),
 * `#/stewards/new` the builder.
 */
export default function StewardsView() {
  const { steward: id } = useParams<{ steward?: string }>()
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<{ role: Role }>('/api/me') })
  const canManage = me.data?.role === 'superuser'
  const query = useStewards()

  if (query.isLoading) {
    return (
      <Page>
        <Loading className={shared.loading}>Loading…</Loading>
      </Page>
    )
  }
  if (query.isError || !query.data) {
    const unavailable = query.error instanceof ApiError && query.error.status === 503
    return (
      <Page>
        <EmptyState
          title={unavailable ? 'Stewards are not configured' : 'Could not load the stewards'}
          message={unavailable ? 'This server was started without them.' : 'Something went wrong. Reload to try again.'}
        />
      </Page>
    )
  }

  const { enabled, stewards } = query.data
  const banner = !enabled && (
    <div className={`${shared.warnBox} ${styles.banner}`} role="status">
      Stewards are switched off for the whole install, so none of them starts, whatever its mode says. A superuser turns
      them back on under Admin → AI.
    </div>
  )

  if (id === NEW_ID) {
    return (
      <Page header={<h1 className="kc-h1">New steward</h1>}>
        <div key={NEW_ID} className="kc-swap">
          {banner}
          <NewStewardPage canManage={canManage} />
        </div>
      </Page>
    )
  }

  if (id) {
    const steward = stewards.find((s) => s.id === id)
    if (steward && steward.invalid !== true) {
      return <StewardPage key={id} steward={steward} canManage={canManage} banner={banner} />
    }
    return (
      <Page>
        <div key={id} className="kc-swap">
          {banner}
          {steward ? (
            <InvalidStewardDetail steward={steward} canManage={canManage} />
          ) : (
            <>
              <Link to="/stewards" className={styles.back}>
                ← All stewards
              </Link>
              <EmptyState title="Unknown steward" message={`There is no steward called ${id}.`} />
            </>
          )}
        </div>
      </Page>
    )
  }

  return <StewardCatalog stewards={stewards} canManage={canManage} banner={banner} />
}
