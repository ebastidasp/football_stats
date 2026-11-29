import { z } from 'zod'
import { apiBase } from '../config/env'
import { adminUsersSchema, importAccessSchema, tokenResponseSchema, userSchema, type LoginInput, type SignupInput } from '../schemas/auth'
import { downloadHeadersSchema, downloadInputSchema, importOptionsSchema, leaguesSchema, matchDetailSchema, matchOrderingSchema, matchStatisticsSchema, matchesSchema, overviewSchema, teamProfileSchema, teamsSchema, type DownloadInput, type FootballFilters, type MatchFilters } from '../schemas/football'
import { importSeasonInputSchema, importSeasonResponseSchema, predictionInputSchema, predictionResponseSchema, type ImportSeasonInput, type PredictionInput } from '../schemas/football'
import { collectPages } from '../utils/collectPages'
import type { PageParams } from '../schemas/page'
import { readHeaderMessage, readJsonMessage } from '../schemas/resultMessage'

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function errorMessage(error: unknown, fallback = 'Check your connection and try again.') {
  return error instanceof ApiError ? error.message : fallback
}

export function isRequestCancelled(error: unknown, signal?: AbortSignal) {
  return signal?.aborted === true || (error instanceof Error && error.name === 'AbortError')
}

type RequestOptions = { method?: 'GET' | 'POST'; body?: unknown; token?: string; signal?: AbortSignal; query?: Record<string, string | number | boolean | undefined> }
type AuthOptions = { token: string; signal?: AbortSignal }

async function fetchResponse(path: string, { method, body, token, signal, query }: RequestOptions = {}, accept = 'application/json') {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) params.set(key, String(value))
  }
  const search = params.toString()
  const response = await fetch(`${apiBase}${path}${search ? `?${search}` : ''}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: {
      Accept: accept,
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
    cache: 'no-store',
  })
  signal?.throwIfAborted()
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null)
    signal?.throwIfAborted()
    throw new ApiError(response.status, readJsonMessage(payload) ?? readHeaderMessage(response.headers.get('X-Result-Message'))
      ?? 'The request failed. Please try again.')
  }
  return response
}

async function request<T extends object>(path: string, schema: z.ZodType<T>, options?: RequestOptions) {
  const response = await fetchResponse(path, options)
  const payload: unknown = await response.json().catch(() => null)
  options?.signal?.throwIfAborted()
  const parsed = schema.safeParse(payload)
  if (!parsed.success) throw new ApiError(response.status, 'The API returned an unexpected response.')
  return { ...parsed.data, message: readJsonMessage(payload) }
}

function listLeagues(options: AuthOptions, query?: FootballFilters) {
  return request('/football/leagues', leaguesSchema, { ...options, query })
}

export const api = {
  auth: {
    signup: ({ name, email, password, confirmPassword }: SignupInput, signal?: AbortSignal) =>
      request('/auth/signup', tokenResponseSchema, { body: { name, email, password, confirmPassword }, signal }),
    login: (body: LoginInput, signal?: AbortSignal) => request('/auth/login', tokenResponseSchema, { body, signal }),
    me: (options: AuthOptions) => request('/auth/me', userSchema, options),
  },
  admin: {
    users: (options: AuthOptions, query?: PageParams) =>
      request('/admin/users', adminUsersSchema, { ...options, query }),
    setImportAccess: (options: AuthOptions, id: string, enabled: boolean) =>
      request(`/admin/users/${encodeURIComponent(id)}/import-access`, userSchema, { ...options, body: importAccessSchema.parse({ enabled }) }),
  },
  football: {
    importOptions: (options: AuthOptions) => request('/football/import-options', importOptionsSchema, options),
    importSeason: (options: AuthOptions, input: ImportSeasonInput) =>
      request('/football/import', importSeasonResponseSchema, { ...options, body: importSeasonInputSchema.parse(input) }),
    download: async (options: AuthOptions, input: DownloadInput) => {
      const body = downloadInputSchema.parse(input)
      const response = await fetchResponse('/football/download', { ...options, body }, 'text/csv, application/json')
      const headers = downloadHeadersSchema.safeParse({
        contentType: response.headers.get('Content-Type'),
        disposition: response.headers.get('Content-Disposition'),
      })
      if (response.status !== 200 || !headers.success) {
        throw new ApiError(response.status, 'The API did not return a valid CSV attachment.')
      }
      const blob = await response.blob()
      options.signal?.throwIfAborted()
      if (!blob.size) throw new ApiError(response.status, 'The API returned an empty CSV attachment.')
      return { blob, filename: headers.data.disposition, message: readHeaderMessage(response.headers.get('X-Result-Message')) }
    },
    overview: (options: AuthOptions, query?: Pick<FootballFilters, 'season'>) =>
      request('/football/overview', overviewSchema, { ...options, query }),
    leagues: listLeagues,
    leagueCatalog: (options: AuthOptions, filters?: Pick<FootballFilters, 'leagueId'>) =>
      collectPages((page) => listLeagues(options, { ...filters, ...page })),
    teams: (options: AuthOptions, query?: FootballFilters) =>
      request('/football/teams', teamsSchema, { ...options, query }),
    predictions: (options: AuthOptions, input: PredictionInput) => {
      const query = predictionInputSchema.parse(input)
      const { teamA, teamB } = query
      const schema = predictionResponseSchema.refine(({ fixture }) => {
        if (!fixture) return true
        const { homeTeam, awayTeam } = fixture
        return (homeTeam.id === teamA && awayTeam.id === teamB) || (homeTeam.id === teamB && awayTeam.id === teamA)
      })
      return request('/football/predictions', schema, { ...options, query })
    },
    teamProfile: ({ token, signal }: AuthOptions, teamId: number) =>
      request(`/football/teams/${teamId}/profile`, teamProfileSchema, { token, signal }),
    matches: (options: AuthOptions, query?: MatchFilters) =>
      request('/football/matches', matchesSchema, { ...options, query: query && { ...query, ...matchOrderingSchema.parse(query) } }),
    matchDetail: ({ token, signal }: AuthOptions, matchId: number) =>
      request(`/football/matches/${matchId}`, matchDetailSchema.refine((match) => match.id === matchId), { token, signal }),
    importMatchStatistics: ({ token, signal }: AuthOptions, matchId: number) => {
      const id = z.number().int().min(1).max(2_147_483_647).parse(matchId)
      return request(`/football/matches/${id}/statistics`, matchStatisticsSchema.refine(({ match }) => match.id === id),
        { token, signal, method: 'POST' })
    },
  },
}
