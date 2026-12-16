import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '../../api/client'
import type { FleetResponse } from '../../api/types'
import { FALLBACK_MAX_EXPIRY_DAYS, FALLBACK_NEVER_AUTHORIZED } from './badges'
import type {
  AiModelsResponse,
  BuilderCatalog,
  BuilderClonePreview,
  BuilderData,
  BuilderDeleted,
  BuilderFieldError,
  BuilderSaved,
  BuiltStewardRecord,
  StewardAdjustment,
  StewardAdjustmentSaved,
  SkillRecord,
  SkillSaved,
  SkillsResponse,
  StewardAuthorizationsResponse,
  StewardParamsResponse,
  StewardRun,
  StewardTriggerConfig,
  StewardTriggersResponse,
  StewardTriggersSaved,
  StewardsResponse,
} from '../admin/types'

/**
 * Every query of this view lives under one prefix so a mutation can refresh the lot
 * with a single `invalidateQueries`: a parameter edit moves the effective hash,
 * the mode, the authorizations' state and (through the hash) what a new run is bound to.
 */
export const STEWARDS_KEY = ['admin', 'stewards'] as const

const base = (stewardId: string) => `/api/stewards/${encodeURIComponent(stewardId)}`

export function useStewards() {
  return useQuery({
    queryKey: [...STEWARDS_KEY, 'list'] as const,
    queryFn: () => api.get<StewardsResponse>('/api/stewards'),
  })
}

export function useStewardParams(stewardId: string) {
  return useQuery({
    queryKey: [...STEWARDS_KEY, 'params', stewardId] as const,
    queryFn: () => api.get<StewardParamsResponse>(`${base(stewardId)}/params`),
  })
}

/** What may start one steward: its ceiling, its baseline, what is in force, and the hash a write must name. */
export function useStewardTriggers(stewardId: string) {
  return useQuery({
    queryKey: [...STEWARDS_KEY, 'triggers', stewardId] as const,
    queryFn: () => api.get<StewardTriggersResponse>(`${base(stewardId)}/triggers`),
  })
}

/**
 * Replace one steward's triggers, naming the hash the person was shown (a 409 when it moved).
 * A change moves the effective hash, drops the steward to shadow and voids its authorizations,
 * so on success every query of the view is refreshed (it shares the `STEWARDS_KEY` prefix
 * with the overview, the detail and the authorizations).
 */
export function useSaveStewardTriggers(stewardId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { triggers: StewardTriggerConfig; effective_hash: string | null }) =>
      api.put<StewardTriggersSaved>(`${base(stewardId)}/triggers`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STEWARDS_KEY }),
  })
}

export function useStewardAuthorizations(stewardId: string) {
  return useQuery({
    queryKey: [...STEWARDS_KEY, 'authorizations', stewardId] as const,
    queryFn: () => api.get<StewardAuthorizationsResponse>(`${base(stewardId)}/authorizations`),
  })
}

export function useStewardRuns(stewardId: string, limit = 25) {
  return useQuery({
    queryKey: [...STEWARDS_KEY, 'runs', stewardId, limit] as const,
    queryFn: () =>
      api
        .get<{ runs: StewardRun[] }>(
          `/api/stewards/runs?steward_id=${encodeURIComponent(stewardId)}&limit=${limit}`,
        )
        .then((r) => r.runs),
  })
}

export function useStewardRun(runId: string | null) {
  return useQuery({
    queryKey: [...STEWARDS_KEY, 'run', runId] as const,
    queryFn: () => api.get<StewardRun>(`/api/stewards/runs/${encodeURIComponent(runId ?? '')}`),
    enabled: runId !== null,
  })
}

/** The fleet, for host pickers. Shared key with every other admin picker. */
export function useFleetHosts() {
  return useQuery({ queryKey: ['fleet'], queryFn: () => api.get<FleetResponse>('/api/fleet') })
}

/**
 * What a refused consent write (mode, parameters, grant, revoke) means to the person
 * who made it. The server's reason is the fallback; the two statuses that have a
 * fixed meaning get a sentence that says what to do.
 */
export function consentErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 409) {
      return 'The steward changed since you loaded it — reload and review it, then try again.'
    }
    if (err.status === 403) {
      return 'Sign in to the dashboard to do this. A personal access token, an OAuth token or the shared operator token cannot.'
    }
    if (err.message) return err.message
  }
  return fallback
}

/**
 * What the server lets a built steward be made of, and the two limits the authorization
 * rules share with it. Static for a given release, so it is read once and kept.
 */
export function useBuilderCatalog() {
  return useQuery({
    queryKey: [...STEWARDS_KEY, 'builder', 'catalog'] as const,
    queryFn: () => api.get<BuilderCatalog>('/api/stewards/builder/catalog'),
    staleTime: 5 * 60_000,
  })
}

/** The tools no authorization may ever cover, and the longest an authorization may last. */
export interface AuthorizationLimits {
  neverAuthorized: readonly string[]
  maxExpiryDays: number
  /**
   * `server` when the builder catalog supplied the values; `fallback` when the request failed
   * and the copies in `badges.tsx` stand in (the server enforces its own either way); `loading`
   * until the request settles, when the same copies are used without comment.
   */
  source: 'server' | 'fallback' | 'loading'
}

export function useAuthorizationLimits(): AuthorizationLimits {
  const catalog = useBuilderCatalog()
  if (catalog.data) {
    return {
      neverAuthorized: catalog.data.never_authorized,
      maxExpiryDays: catalog.data.max_expiry_days,
      source: 'server',
    }
  }
  return {
    neverAuthorized: FALLBACK_NEVER_AUTHORIZED,
    maxExpiryDays: FALLBACK_MAX_EXPIRY_DAYS,
    source: catalog.isError ? 'fallback' : 'loading',
  }
}

/** One built steward as the editor loads it (an invalid one included). */
export function useBuiltSteward(stewardId: string, enabled = true) {
  return useQuery({
    queryKey: [...STEWARDS_KEY, 'built', stewardId] as const,
    queryFn: () => api.get<BuiltStewardRecord>(`/api/stewards/custom/${encodeURIComponent(stewardId)}`),
    enabled,
  })
}

/** The models a steward may run on, as the provider or gateway lists them. */
export function useAiModels(enabled = true) {
  return useQuery({
    queryKey: [...STEWARDS_KEY, 'models'] as const,
    queryFn: () => api.get<AiModelsResponse>('/api/ai/models'),
    enabled,
    staleTime: 5 * 60_000,
  })
}

/** What an operator may adjust of shipped steward `stewardId`, and what vesta changed since. */
export function useAdjustment(stewardId: string, enabled = true) {
  return useQuery({
    queryKey: [...STEWARDS_KEY, 'adjustment', stewardId] as const,
    queryFn: () => api.get<StewardAdjustment>(`/api/stewards/${encodeURIComponent(stewardId)}/adjustment`),
    enabled,
  })
}

/** The fields of a shipped steward an operator may change (the server's `OVERRIDE_FIELDS`). */
export const ADJUSTABLE_FIELDS = [
  'title',
  'description',
  'prompt',
  'tools',
  'constraints',
  'timeouts',
  'budget',
  'sensitive_ok',
  'skills',
  'safeguards',
  'model',
] as const

/** Only the adjustable fields of `data`: the rest stays as vesta ships it. */
export function adjustableOf(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of ADJUSTABLE_FIELDS) if (key in data) out[key] = data[key]
  return out
}

/**
 * Save an adjustment of a shipped steward. `take_shipped` names the fields that take what vesta
 * ships now and settles an offered update (an empty list keeps everything as adjusted).
 */
export function useSaveAdjustment(stewardId: string, effectiveHash: string | null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { spec: Record<string, unknown>; take_shipped?: string[] }) =>
      api.put<StewardAdjustmentSaved>(`/api/stewards/${encodeURIComponent(stewardId)}/adjustment`, {
        spec: adjustableOf(body.spec),
        effective_hash: effectiveHash,
        ...(body.take_shipped ? { take_shipped: body.take_shipped } : {}),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STEWARDS_KEY }),
  })
}

/** Run a shipped steward as vesta ships it again. */
export function useResetAdjustment(stewardId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (effectiveHash: string | null) =>
      api.post<StewardAdjustmentSaved>(`/api/stewards/${encodeURIComponent(stewardId)}/adjustment/reset`, {
        effective_hash: effectiveHash,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STEWARDS_KEY }),
  })
}

/** A shipped steward as built-steward data under `newId`, saving nothing: its data and what a built one may not keep. */
export function useCloneDraft(shippedId: string, newId: string) {
  return useQuery({
    queryKey: [...STEWARDS_KEY, 'builder', 'clone', shippedId, newId] as const,
    queryFn: () =>
      api.get<BuilderClonePreview>(
        `/api/stewards/builder/clone/${encodeURIComponent(shippedId)}?id=${encodeURIComponent(newId)}`,
      ),
    // A preview is a read of the code catalog at this moment, not something to keep around.
    gcTime: 0,
  })
}

export type SaveBuiltTarget =
  | { mode: 'create'; source: string }
  | { mode: 'edit'; stewardId: string; effectiveHash: string | null }
  | { mode: 'adjust'; stewardId: string; effectiveHash: string | null }

/**
 * Create or save a built steward. Either moves the steward to `shadow` and voids its
 * standing authorizations (a save is always a new spec hash), so every query of the view is
 * refreshed — and the mutation settles only after that refresh, so a caller that navigates
 * on success lands on a list that already has the steward.
 */
export function useSaveBuilt(target: SaveBuiltTarget) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (spec: BuilderData) =>
      target.mode === 'create'
        ? api.post<BuilderSaved>('/api/stewards/custom', { spec, source: target.source })
        : target.mode === 'adjust'
          ? api.put<BuilderSaved>(`/api/stewards/${encodeURIComponent(target.stewardId)}/adjustment`, {
              spec: adjustableOf(spec as unknown as Record<string, unknown>),
              effective_hash: target.effectiveHash,
            })
          : api.put<BuilderSaved>(`/api/stewards/custom/${encodeURIComponent(target.stewardId)}`, {
            spec,
            effective_hash: target.effectiveHash,
          }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STEWARDS_KEY }),
  })
}

export function useDeleteBuilt(stewardId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete<BuilderDeleted>(`/api/stewards/custom/${encodeURIComponent(stewardId)}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STEWARDS_KEY }),
  })
}

/** The field errors of a 400 from the builder endpoints (`{error, errors, data?}`), else `null`. */
export function builderFieldErrors(err: unknown): BuilderFieldError[] | null {
  if (!(err instanceof ApiError) || err.status !== 400) return null
  const body = err.body
  if (typeof body !== 'object' || body === null || !('errors' in body)) return null
  const list = (body as { errors: unknown }).errors
  if (!Array.isArray(list)) return null
  const out: BuilderFieldError[] = []
  for (const e of list) {
    if (typeof e === 'object' && e !== null && typeof (e as BuilderFieldError).field === 'string') {
      out.push({ field: (e as BuilderFieldError).field, error: String((e as BuilderFieldError).error ?? '') })
    }
  }
  return out
}

export function isHashChanged(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409
}

/** The latest runs of every steward, newest first: what is running now, and the recent record. */
export function useAllRuns(limit = 50) {
  return useQuery({
    queryKey: [...STEWARDS_KEY, 'runs', 'all', limit] as const,
    queryFn: () => api.get<{ runs: StewardRun[] }>(`/api/stewards/runs?limit=${limit}`).then((r) => r.runs),
    // A run in flight finishes on its own; the strip should notice without a reload.
    refetchInterval: (q) => (q.state.data?.some((r) => r.status === 'running') ? 10_000 : false),
  })
}

/**
 * The runs whose recommendations still wait for a person, newest first
 * (`GET /api/stewards/recommendations`): completed, recommended something, not marked
 * done, and not superseded by a newer completed run of the same steward on the same PC. A server that predates the route answers 404;
 * the view then shows no count rather than an error.
 */
export function useOpenRecommendations(enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...STEWARDS_KEY, 'recommendations'] as const,
    queryFn: async () => {
      try {
        return (await api.get<{ runs?: StewardRun[] }>('/api/stewards/recommendations'))?.runs ?? []
      } catch (err) {
        if (err instanceof ApiError && (err.status === 404 || err.status === 405)) return []
        throw err
      }
    },
  })
}

/** Mark one run's recommendations as looked at. Changes nothing on any PC. */
export function useMarkReviewed() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (runId: string) =>
      api.post<{ run_id: string; state: 'done' }>(`/api/stewards/runs/${encodeURIComponent(runId)}/review`, {
        state: 'done',
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STEWARDS_KEY }),
  })
}

const skillBase = (name: string) => `/api/skills/${encodeURIComponent(name)}`

/**
 * Every skill without its files' text, with the stewards that list each. Kept under the
 * stewards prefix: a skill edit moves the hash of every steward that lists it.
 */
export function useSkills() {
  return useQuery({
    queryKey: [...STEWARDS_KEY, 'skills'] as const,
    queryFn: () => api.get<SkillsResponse>('/api/skills'),
  })
}

export function useSkill(name: string | null) {
  return useQuery({
    queryKey: [...STEWARDS_KEY, 'skills', 'one', name] as const,
    queryFn: () => api.get<SkillRecord>(skillBase(name ?? '')),
    enabled: name !== null,
  })
}

/** Create (`name` null) or save a skill from its files. A new `name:` in SKILL.md renames it. */
export function useSaveSkill(name: string | null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (files: Record<string, string>) =>
      name === null
        ? api.post<SkillSaved>('/api/skills', { files })
        : api.put<SkillSaved>(skillBase(name), { files }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STEWARDS_KEY }),
  })
}

/** Import a skill folder packed as a zip (base64). A 409 means the name is taken; `overwrite` replaces it. */
export function useImportSkill() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { zip: string; overwrite?: boolean }) => api.post<SkillSaved>('/api/skills/import', body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STEWARDS_KEY }),
  })
}

export function useDeleteSkill(name: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete<{ deleted: string; affected: string[] }>(skillBase(name)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STEWARDS_KEY }),
  })
}

/** The href that downloads a skill as a zip of one folder. */
export const skillZipHref = (name: string) => `${skillBase(name)}/zip`
