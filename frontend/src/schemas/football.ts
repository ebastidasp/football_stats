import { z } from 'zod'
import { teamHistoryLimit } from '../constants/teamHistory'
import { pageSchema, type PageParams } from './page'

export type FootballFilters = PageParams & {
  leagueId?: number
  season?: number
}

const matchSortSchema = z.enum(['kickoffAt', 'homeTeam', 'awayTeam', 'venueName', 'homeElo', 'awayElo'])
const matchOrderSchema = z.enum(['asc', 'desc'])
export const matchOrderingSchema = z.object({ sort: matchSortSchema.optional(), order: matchOrderSchema.optional() })
export type MatchOrdering = Required<z.infer<typeof matchOrderingSchema>>
export const defaultMatchOrdering: MatchOrdering = { sort: 'kickoffAt', order: 'desc' }

// A repeated parameter is invalid even if every occurrence has the same value.
export function readMatchOrdering(params: URLSearchParams) {
  const sort = params.getAll('sort')
  const order = params.getAll('order')
  return {
    sort: sort.length === 1 ? matchSortSchema.safeParse(sort[0]).data : undefined,
    order: order.length === 1 ? matchOrderSchema.safeParse(order[0]).data : undefined,
  }
}

export type MatchFilters = FootballFilters & Partial<MatchOrdering> & { from?: string; to?: string; playedOnly?: boolean } & (
  { teamA: number; teamB: number } | { teamA?: never; teamB?: never }
)

const id = z.number().int().positive()
const count = z.number().int().nonnegative()
const season = z.number().int()
const logoUrl = z.string().nullable()

export const importOptionsSchema = z.object({
  canImport: z.boolean(),
  leagues: z.array(z.object({ id, name: z.string(), country: z.string() })),
  seasons: z.array(season),
})

export const downloadInputSchema = z.strictObject({
  leagueId: id,
  season: season.min(1900).max(9999),
  dataset: z.enum(['matches', 'teams']),
  source: z.enum(['provider', 'saved']),
})
export type DownloadInput = z.infer<typeof downloadInputSchema>

export const importSeasonInputSchema = downloadInputSchema.pick({ leagueId: true, season: true })
  .extend({ leagueId: id.max(2_147_483_647) })
export const importSeasonResponseSchema = importSeasonInputSchema.extend({ imported: z.boolean() }).strip()
export type ImportSeasonInput = z.infer<typeof importSeasonInputSchema>

export const downloadHeadersSchema = z.object({
  contentType: z.string().regex(/^text\/csv\s*;\s*charset\s*=\s*(?:utf-8|"utf-8")$/i),
  disposition: z.string().transform((value) => /^attachment\s*;\s*filename\s*=\s*"([^"\r\n]+)"$/i.exec(value)?.[1])
    .pipe(z.string().max(255).regex(/^[!-~][ -~]*\.csv$/i)
      .refine((name) => !/[<>:"/\\|?*]/.test(name) && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]) *\./i.test(name))),
})

export const overviewSchema = z.object({
  sample: z.boolean(),
  rows: z.array(z.object({
    id: z.string(),
    leagueId: id,
    season,
    league: z.string(),
    country: z.string(),
    clubs: count,
    matches: count,
    goals: count,
  })),
})

export const leaguesSchema = pageSchema(z.object({
  id,
  name: z.string(),
  country: z.string(),
  logoUrl,
  season,
  syncedAt: z.iso.datetime({ offset: true }),
}))

const teamSchema = z.object({
  id,
  name: z.string(),
  country: z.string().nullable(),
  logoUrl,
  venueId: id.nullable(),
  elo: z.number().int(),
})
export const teamsSchema = pageSchema(teamSchema)

export const predictionInputSchema = z.strictObject({ teamA: id, teamB: id })
  .refine(({ teamA, teamB }) => teamA !== teamB)
export type PredictionInput = z.infer<typeof predictionInputSchema>

const fixtureTeamSchema = z.object({ id, name: z.string(), logoUrl })
const predictionFixtureSchema = z.object({
  id, leagueId: id, leagueName: z.string(), season,
  kickoffAt: z.iso.datetime(),
  homeTeam: fixtureTeamSchema,
  awayTeam: fixtureTeamSchema,
})
const percent = z.number().min(0).max(100).nullable()
const providerPredictionSchema = z.object({
  homePercent: percent,
  drawPercent: percent,
  awayPercent: percent,
  winner: z.object({ id, name: z.string(), comment: z.string().nullable() }).nullable(),
  advice: z.string().nullable(),
})
export const predictionResponseSchema = z.union([
  z.object({ fixture: z.null(), prediction: z.null() }),
  z.object({ fixture: predictionFixtureSchema, prediction: providerPredictionSchema.nullable() }),
])
export type PredictionResponse = z.infer<typeof predictionResponseSchema>

const matchSchema = z.object({
  id,
  leagueId: id,
  leagueName: z.string().optional(),
  season,
  venueId: id.nullable(),
  kickoffAt: z.iso.datetime({ offset: true }),
  venueName: z.string().nullable().optional(),
  round: z.string().nullable(),
  status: z.string(),
  homeTeamId: id,
  homeTeam: z.string(),
  homeLogoUrl: logoUrl,
  homeElo: z.number().int().nullish(),
  awayTeamId: id,
  awayTeam: z.string(),
  awayLogoUrl: logoUrl,
  awayElo: z.number().int().nullish(),
  homeGoals: count.nullable(),
  awayGoals: count.nullable(),
})
export const matchesSchema = pageSchema(matchSchema)
type StatisticValue = z.infer<ReturnType<typeof z.json>>

function isStatisticValue(value: unknown): value is StatisticValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isStatisticValue)
  return typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
    && Object.values(value).every(isStatisticValue)
}

// Validate without rebuilding provider objects so all own JSON keys survive.
const teamStatisticSchema = z.object({ type: z.string(), value: z.custom<StatisticValue>(isStatisticValue) })
export type TeamStatistic = z.infer<typeof teamStatisticSchema>

export const matchDetailSchema = matchSchema.extend({
  leagueName: z.string(),
  leagueCountry: z.string(),
  venueName: z.string().nullable(),
  venueCity: z.string().nullable(),
  homeShots: count.nullable(),
  awayShots: count.nullable(),
  homeCorners: count.nullable(),
  awayCorners: count.nullable(),
  homeStatistics: z.array(teamStatisticSchema).default([]),
  awayStatistics: z.array(teamStatisticSchema).default([]),
})
export type MatchDetail = z.infer<typeof matchDetailSchema>

export function knownMatchStatistics(match: MatchDetail) {
  return [match.homeShots, match.awayShots, match.homeCorners, match.awayCorners]
    .filter((value) => value !== null).length
}

export function needsMatchStatistics(match: MatchDetail) {
  return knownMatchStatistics(match) < 4 || !match.homeStatistics.length || !match.awayStatistics.length
}

export const matchStatisticsSchema = z.object({
  match: matchDetailSchema,
  outcome: z.enum(['complete', 'unavailable']),
}).refine(({ match, outcome }) => (outcome === 'complete') === (knownMatchStatistics(match) === 4))

const historyListSchema = z.array(matchSchema).max(teamHistoryLimit)
export const teamProfileSchema = z.object({
  team: teamSchema,
  played: count,
  avgGoalsFor: z.number().nonnegative().nullable(),
  avgGoalsAgainst: z.number().nonnegative().nullable(),
  recent: historyListSchema,
  home: historyListSchema,
  away: historyListSchema,
  historySource: z.enum(['provider', 'saved']),
})

export type LeagueRow = z.infer<typeof leaguesSchema>['rows'][number]
export type OverviewRow = z.infer<typeof overviewSchema>['rows'][number]
export type TeamRow = z.infer<typeof teamsSchema>['rows'][number]
export type MatchRow = z.infer<typeof matchesSchema>['rows'][number]
