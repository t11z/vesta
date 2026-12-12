import type { ReactNode } from 'react'
import { isWebFilterSection, isAccountsSection, isReliabilitySection, isDiskSection, isHardwareErrorsSection, isGpuSection, isFansSection, isPowerSection } from './sections'
import { useHardwareTrends, useWebfilter } from './api'
import WebFilterBody from './sections/WebFilterBody'
import AccountsBody from './sections/AccountsBody'
import ReliabilityBody from './sections/ReliabilityBody'
import DiskBody from './sections/DiskBody'
import HardwareErrorsBody from './sections/HardwareErrorsBody'
import GpuBody from './sections/GpuBody'
import FansBody from './sections/FansBody'
import PowerBody from './sections/PowerBody'
import GenericBody from './sections/GenericBody'
import type {
  DiskSection,
  DiskSmartSection,
  FansSection,
  GpuSection,
  HardwareErrorsSection,
  LocalAccountsSection,
  PowerSection,
  RawSection,
  ReliabilitySection,
} from './types'
import styles from './SectionBody.module.css'

export interface SectionBodyProps {
  agentId: string
  /** The raw section name (`HostSection.name`). */
  name: string
  /** The server's verdict details for the section, where its body reads them. */
  details?: Record<string, unknown>
  snapshot: Record<string, RawSection> | null
}

/**
 * One section's own data, as tables and fields — never raw JSON. Sections with
 * a specialized body (disk, web filter, accounts, reliability, the hardware
 * sections) get it, including the ones that edit the host; everything else is
 * walked generically.
 */
export default function SectionBody({ agentId, name, details, snapshot }: SectionBodyProps) {
  const isWebFilter = isWebFilterSection(name)
  const webfilter = useWebfilter(agentId, isWebFilter)
  // The device history shares one cached `/trends` query with the forecast
  // panel; only the four hardware sections read it, and a missing or failed
  // response just leaves their bodies as they were.
  const wantsHistory = isDiskSection(name) || isHardwareErrorsSection(name) || isGpuSection(name) || isFansSection(name)
  const history = useHardwareTrends(agentId, wantsHistory).data ?? null
  const raw = snapshot?.[name]

  let body: ReactNode
  if (isWebFilter) {
    if (webfilter.isPending) {
      body = <p className={styles.fallback}>Loading web filter configuration…</p>
    } else if (webfilter.isError || !webfilter.data) {
      body = (
        <p className={styles.fallback}>
          Could not load web filter configuration{webfilter.error instanceof Error ? `: ${webfilter.error.message}` : '.'}
        </p>
      )
    } else {
      body = <WebFilterBody agentId={agentId} overview={webfilter.data} />
    }
  } else if (isAccountsSection(name)) {
    const accounts = raw as LocalAccountsSection | undefined
    body = accounts?.accounts ? (
      <AccountsBody agentId={agentId} accounts={accounts} />
    ) : (
      <p className={styles.fallback}>No account inventory recorded for this host yet.</p>
    )
  } else if (isReliabilitySection(name)) {
    const reliability = raw as ReliabilitySection | undefined
    body = reliability?.events ? (
      <ReliabilityBody agentId={agentId} reliability={reliability} details={details} />
    ) : (
      <p className={styles.fallback}>No reliability data recorded for this host yet.</p>
    )
  } else if (isDiskSection(name)) {
    // `disk` (volumes) and `disk_smart` (physical disks) share one body; either
    // half may be missing from a given push, so each is read from its own key.
    const disk = snapshot?.disk as DiskSection | undefined
    const diskSmart = snapshot?.disk_smart as DiskSmartSection | undefined
    body =
      disk?.volumes || diskSmart ? (
        <DiskBody disk={disk} diskSmart={diskSmart} focus={name.toLowerCase() === 'disk_smart' ? 'physical' : 'volumes'} history={history} />
      ) : (
        <p className={styles.fallback}>No disk data recorded for this host yet.</p>
      )
  } else if (isHardwareErrorsSection(name)) {
    const hardware = raw as HardwareErrorsSection | undefined
    body = hardware ? (
      <HardwareErrorsBody hardware={hardware} details={details} history={history} />
    ) : (
      <p className={styles.fallback}>No hardware error data recorded for this host yet.</p>
    )
  } else if (isGpuSection(name)) {
    const gpu = raw as GpuSection | undefined
    body = gpu ? <GpuBody gpu={gpu} history={history} /> : <p className={styles.fallback}>No GPU data recorded for this host yet.</p>
  } else if (isFansSection(name)) {
    const fans = raw as FansSection | undefined
    body = fans ? <FansBody fans={fans} history={history} /> : <p className={styles.fallback}>No fan data recorded for this host yet.</p>
  } else if (isPowerSection(name)) {
    const power = raw as PowerSection | undefined
    body = power ? (
      <PowerBody agentId={agentId} power={power} />
    ) : (
      <p className={styles.fallback}>No power settings recorded for this host yet.</p>
    )
  } else {
    body = raw ? <GenericBody data={raw} /> : <p className={styles.fallback}>No further telemetry recorded for this section yet.</p>
  }

  return <div className={styles.body}>{body}</div>
}
