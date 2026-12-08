import { useQueries, useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { FleetResponse } from '../../api/types'
import type { WebfilterOverview, WebfilterRequestsResponse } from '../host/types'
import type { StewardAuthorizationsResponse, TicketRuleVocabulary } from '../admin/types'
import { STEWARDS_KEY } from '../admin/sections/stewards/queries'
export { useStewards } from '../admin/sections/stewards/queries'
import type { TrackedSuppression, TrackedTicketRule } from './model'

/*
 * Rules reads what the rule owners already serve; it has no endpoint of its
 * own. A web filter is per host, so the tab asks each host — a family fleet is
 * a handful of machines, and the keys are the ones the host page uses, so the
 * two views share one cache and one invalidation.
 */

export function useFleetAgents() {
  return useQuery({ queryKey: ['fleet'], queryFn: () => api.get<FleetResponse>('/api/fleet') })
}

export function useAllWebfilters(agentIds: string[]) {
  return useQueries({
    queries: agentIds.map((id) => ({
      queryKey: ['webfilter', id],
      queryFn: () => api.get<WebfilterOverview>(`/api/agent/${id}/webfilter`),
    })),
  })
}

export function useAllWebfilterRequests(agentIds: string[]) {
  return useQueries({
    queries: agentIds.map((id) => ({
      queryKey: ['webfilter', id, 'requests'],
      queryFn: () => api.get<WebfilterRequestsResponse>(`/api/agent/${id}/webfilter/requests`),
    })),
  })
}

export function useTicketRules() {
  return useQuery({
    queryKey: ['admin', 'ticket-rules'],
    queryFn: () => api.get<{ rules: TrackedTicketRule[] }>('/api/ticket-rules'),
  })
}

export function useTicketRuleVocabulary() {
  return useQuery({
    queryKey: ['admin', 'ticket-rules', 'vocabulary'],
    queryFn: () => api.get<TicketRuleVocabulary>('/api/ticket-rules/vocabulary'),
  })
}

export function useTrackedSuppressions() {
  return useQuery({
    queryKey: ['suppressions'],
    queryFn: () => api.get<{ rules: TrackedSuppression[] }>('/api/reliability/suppressions'),
  })
}

export function useAllAuthorizations(stewardIds: string[]) {
  return useQueries({
    queries: stewardIds.map((id) => ({
      queryKey: [...STEWARDS_KEY, 'authorizations', id] as const,
      queryFn: () => api.get<StewardAuthorizationsResponse>(`/api/stewards/${encodeURIComponent(id)}/authorizations`),
    })),
  })
}
