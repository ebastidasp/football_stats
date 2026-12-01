import { setTimeout as delay } from 'node:timers/promises'
import { Op } from 'sequelize'
import { z } from 'zod'
import { lockFootballWrites, type Database } from '../database.js'
import { HttpError } from '../http-error.js'
import { insertStatistics, type StatisticValue, type TeamStatistic } from '../models/match-statistics-v1.js'
import type { ApiFootballClient } from './api-football.client.js'
import { providerId } from './api-football.schemas.js'
import { finishedMatchStatuses } from './elo.service.js'
import type { FootballService } from './football.service.js'

const cooldownLimit = 128
const unavailableCooldownMs = 300_000
const failureCooldownMs = 60_000
const statisticsTimeoutMs = 5_000
const seasonRequestIntervalMs = 250
const seasonBudgetMs = 120_000

// On-demand requests retain their per-app guard. A refresh drains requests already
// in flight anywhere in this process before starting, then blocks new ones.
const onDemand = new Set<Promise<unknown>>()

type ReadMatch = FootballService['matchDetails']
type MatchDetail = Awaited<ReturnType<ReadMatch>>
type FixtureIdentity = Pick<MatchDetail, 'id' | 'leagueId' | 'season' | 'homeTeamId' | 'awayTeamId'>
const batches = [
  ['home', 'homeTeamId', 'homeStatistics'],
  ['away', 'awayTeamId', 'awayStatistics'],
] as const
const fields = [
  ['homeShots', 'home_shots', 'homeTeamId', 'Total Shots'],
  ['awayShots', 'away_shots', 'awayTeamId', 'Total Shots'],
  ['homeCorners', 'home_corners', 'homeTeamId', 'Corner Kicks'],
  ['awayCorners', 'away_corners', 'awayTeamId', 'Corner Kicks'],
] as const
type Column = typeof fields[number][1]
const metricSchema = z.enum(['Total Shots', 'Corner Kicks'])
type Metric = z.infer<typeof metricSchema>
const count = z.number().int().min(0).max(2_147_483_647).nullable()

// PostgreSQL JSONB cannot represent NUL or unpaired surrogates. Validate without
// transforming nested JSON objects or treating arbitrary labels as object keys.
const jsonbText = (value: string) => !/[\u0000\uD800-\uDFFF]/u.test(value)
function jsonbValue(value: unknown): value is StatisticValue {
  if (value === null || typeof value === 'boolean') return true
  if (typeof value === 'string') return jsonbText(value)
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(jsonbValue)
  return typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
    && Object.entries(value).every(([key, item]) => jsonbText(key) && jsonbValue(item))
}
const statisticsBatch = z.array(z.object({
  team: z.object({ id: providerId }),
  statistics: z.array(z.object({
    type: z.string().refine((type) => type.trim().length > 0 && jsonbText(type)),
    value: z.custom<StatisticValue>(jsonbValue),
  })),
}))

const resultFor = (match: MatchDetail) => ({
  match, outcome: fields.every(([field]) => match[field] !== null) ? 'complete' as const : 'unavailable' as const,
})
const needsStatistics = (match: MatchDetail) => resultFor(match).outcome !== 'complete'
  || batches.some(([, , field]) => !match[field].length)

function requireFinished(match: MatchDetail) {
  if (!finishedMatchStatuses.includes(match.status)) throw new HttpError(409, 'Match is not a completed fixture.')
}

const sameFixture = (first: FixtureIdentity, second: FixtureIdentity) => first.id === second.id
  && first.leagueId === second.leagueId && first.season === second.season
  && first.homeTeamId === second.homeTeamId && first.awayTeamId === second.awayTeamId
const fixtureChanged = () => new HttpError(409, 'The saved fixture changed. Reload match details and try again.')

async function fetchStatistics(api: ApiFootballClient, match: MatchDetail, timeoutMs: number) {
  const rows = statisticsBatch.parse(await api('fixtures/statistics', { fixture: String(match.id) }, timeoutMs))
  const teams = new Map<number, { counts: Map<Metric, number | null>; statistics: TeamStatistic[] }>()
  for (const { team: { id }, statistics } of rows) {
    if ((id !== match.homeTeamId && id !== match.awayTeamId) || teams.has(id)) {
      throw new Error('API-Football returned unexpected statistics teams.')
    }
    const counts = new Map<Metric, number | null>()
    for (const { type, value } of statistics) {
      const metric = metricSchema.safeParse(type)
      if (!metric.success) continue
      if (counts.has(metric.data)) throw new Error('API-Football returned duplicate statistics metrics.')
      counts.set(metric.data, count.parse(value))
    }
    teams.set(id, { counts, statistics })
  }
  return teams
}

// Match repeated labels by occurrence within a team. Keep unmentioned occurrences
// and known values; a new non-null observation can replace an earlier value.
function mergeStatistics(saved: TeamStatistic[], incoming: TeamStatistic[]) {
  const merged = [...saved]
  const positions = new Map<string, number[]>()
  merged.forEach(({ type }, index) => {
    if (!positions.has(type)) positions.set(type, [])
    positions.get(type)!.push(index)
  })
  const occurrences = new Map<string, number>()
  for (const entry of incoming) {
    const occurrence = occurrences.get(entry.type) ?? 0
    occurrences.set(entry.type, occurrence + 1)
    const index = positions.get(entry.type)?.[occurrence]
    if (index === undefined) merged.push(entry)
    else if (entry.value !== null) merged[index] = entry
  }
  return merged
}

export function createFootballStatisticsService(db: Database, readMatch: ReadMatch, api?: ApiFootballClient, importBusy = () => false) {
  const cooldowns = new Map<number, { match: FixtureIdentity; expiresAt: number; failed: boolean }>()
  let active: { match: MatchDetail; result: Promise<ReturnType<typeof resultFor>> } | undefined

  function coolDown({ id, leagueId, season, homeTeamId, awayTeamId }: FixtureIdentity, failed: boolean) {
    cooldowns.delete(id)
    if (cooldowns.size >= cooldownLimit) cooldowns.delete(cooldowns.keys().next().value!)
    cooldowns.set(id, { match: { id, leagueId, season, homeTeamId, awayTeamId }, failed,
      expiresAt: Date.now() + (failed ? failureCooldownMs : unavailableCooldownMs) })
  }

  async function enrich(provider: ApiFootballClient, match: MatchDetail, timeoutMs = statisticsTimeoutMs) {
    let teams: Awaited<ReturnType<typeof fetchStatistics>>
    try {
      teams = await fetchStatistics(provider, match, timeoutMs)
    } catch {
      coolDown(match, true)
      throw new HttpError(502, 'Football match statistics could not be retrieved from the provider.')
    }

    coolDown(match, false)
    // Do not hold a database connection or the football write lock during the provider request.
    return db.sequelize.transaction(async (transaction) => {
      await lockFootballWrites(db, transaction)
      const current = await readMatch(match.id, transaction)
      if (!sameFixture(match, current)) throw fixtureChanged()
      requireFinished(current)

      const patch: Partial<Record<Column, number>> = {}
      for (const [field, column, team, metric] of fields) {
        const value = teams.get(current[team])?.counts.get(metric)
        if (current[field] === null && value != null) patch[column] = value
      }
      const replacements = batches.flatMap(([side, team, field]) => {
        const incoming = teams.get(current[team])?.statistics
        return incoming?.length ? [{ matchId: match.id, side, entries: mergeStatistics(current[field], incoming) }] : []
      })
      if (!Object.keys(patch).length && !replacements.length) return resultFor(current)
      if (Object.keys(patch).length) await db.models.Match.update(patch, { where: { id: match.id }, transaction })
      if (replacements.length) {
        await db.models.MatchStatistic.destroy({ where: { match_id: match.id, side: replacements.map(({ side }) => side) }, transaction })
        await insertStatistics(db.models, replacements, transaction)
      }
      return resultFor(await readMatch(match.id, transaction))
    })
  }

  async function fetchForMatch(id: number, canImportFootball: boolean) {
    if (!canImportFootball) throw new HttpError(403, 'Your account is not allowed to import football data.')
    const match = await readMatch(id)
    requireFinished(match)
    const saved = resultFor(match)
    if (!needsStatistics(match) || (!api && saved.outcome === 'complete')) return saved
    if (!api) throw new HttpError(503, 'Football match statistics are disabled. Ask the administrator to configure the football data provider.')

    if (active?.match.id === id) {
      if (!sameFixture(active.match, match)) throw fixtureChanged()
      return active.result
    }
    const cooldown = cooldowns.get(id)
    if (cooldown && sameFixture(cooldown.match, match) && cooldown.expiresAt > Date.now()) {
      if (cooldown.failed) throw new HttpError(503, 'The football statistics provider recently failed. Try again later.')
      return saved
    }
    cooldowns.delete(id)
    if (active || importBusy()) throw new HttpError(503, 'Another football provider request is in progress. Try again later.')

    const result = enrich(api, match).finally(() => {
      active = undefined
      onDemand.delete(result)
    })
    active = { match, result }
    onDemand.add(result)
    return result
  }

  // Only called by the provider refresh while it owns the web import slot.
  async function enrichSeason({ leagueId, season }: { leagueId: number; season: number }) {
    if (!api) return
    const deadline = performance.now() + seasonBudgetMs
    const summary = { leagueId, season, candidates: 0, requested: 0, complete: 0, unavailable: 0,
      skipped: 0, failed: 0, stopped: 'finished' }
    try {
      const candidates = await db.models.Match.findAll({
        attributes: ['id'], order: [['id', 'ASC']],
        include: ['homeBatch', 'awayBatch'].map((association) => ({ association, required: false, attributes: [] })),
        where: { league_id: leagueId, season, status: finishedMatchStatuses,
          [Op.or]: [...fields.map(([, column]) => ({ [column]: null })), { '$homeBatch.match_id$': null }, { '$awayBatch.match_id$': null }] },
      })
      summary.candidates = candidates.length
      let nextStart = 0
      for (const candidate of candidates) {
        if (Math.max(nextStart, performance.now()) >= deadline) {
          summary.stopped = 'time_budget'
          break
        }
        const waitMs = Math.ceil(nextStart - performance.now())
        if (waitMs > 0) await delay(waitMs)
        try {
          const match = await readMatch(candidate.get().id)
          if (match.leagueId !== leagueId || match.season !== season || !finishedMatchStatuses.includes(match.status)
            || !needsStatistics(match)) {
            summary.skipped++
            continue
          }
          const now = performance.now()
          const remainingMs = Math.floor(deadline - now)
          if (remainingMs < 1) {
            summary.stopped = 'time_budget'
            break
          }
          nextStart = now + seasonRequestIntervalMs
          summary.requested++
          const { outcome } = await enrich(api, match, Math.min(statisticsTimeoutMs, remainingMs))
          summary[outcome]++
        } catch (error) {
          // Disappearing or corrected fixtures do not invalidate the rest of the season.
          if (error instanceof HttpError && (error.status === 404 || error.status === 409)) {
            summary.skipped++
            continue
          }
          summary.failed++
          summary.stopped = error instanceof HttpError && error.status === 502 ? 'provider_error' : 'storage_error'
          break
        }
      }
    } catch {
      summary.failed++
      summary.stopped = 'storage_error'
    } finally {
      // Do not log provider payloads, request credentials, or database error details.
      console.info('Football season statistics:', summary)
    }
  }

  return { fetchForMatch, enrichSeason, waitForOnDemand: () => Promise.allSettled(onDemand) }
}

export type FootballStatisticsService = ReturnType<typeof createFootballStatisticsService>['fetchForMatch']
