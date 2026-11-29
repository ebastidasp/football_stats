import { z } from 'zod'
import type { Database } from '../database.js'
import { HttpError } from '../http-error.js'
import type { ApiFootballClient } from './api-football.client.js'
import { providerId, seasonYear, teamSchema } from './api-football.schemas.js'

const fixtureLimit = 10
const cacheLimit = 128
const cacheTtlMs = 60_000
const timeoutMs = 5_000

const fixtureBatch = z.array(z.object({
  fixture: z.object({ id: providerId, date: z.string().nullable(), status: z.object({ short: z.string().min(1) }) }),
  league: z.object({ id: providerId, name: z.string().min(1), season: seasonYear }),
  teams: z.object({ home: teamSchema, away: teamSchema }),
})).max(fixtureLimit)
const kickoffSchema = z.iso.datetime({ offset: true })

const percent = z.union([
  z.number(),
  z.string().regex(/^\d+(?:\.\d+)?%$/).transform((value) => Number(value.slice(0, -1))),
]).pipe(z.number().min(0).max(100)).nullish()

const winner = z.union([
  z.object({ id: providerId, name: z.string().min(1), comment: z.string().nullish() }),
  z.object({ id: z.null(), name: z.null(), comment: z.null().optional() }).transform(() => null),
]).nullish()

const predictionBatch = z.array(z.object({
  teams: z.object({ home: z.object({ id: providerId }), away: z.object({ id: providerId }) }),
  predictions: z.object({
    percent: z.object({ home: percent, draw: percent, away: percent }).nullable(),
    winner,
    advice: z.string().nullish(),
  }),
})).max(1)

const publicTeam = ({ id, name, logo }: z.infer<typeof teamSchema>) => ({ id, name, logoUrl: logo ?? null })
const providerFailure = () => new HttpError(502, 'Football predictions are temporarily unavailable from the provider.')
const providerBusy = () => new HttpError(503, 'The football data provider is busy. Wait a moment, then try again.')

async function findFixture(api: ApiFootballClient, low: number, high: number) {
  const batch = fixtureBatch.parse(await api('fixtures/headtohead', { h2h: `${low}-${high}`, next: String(fixtureLimit) }, timeoutMs))
  const now = Date.now()
  const eligible = batch.flatMap(({ fixture, league, teams }) => {
    const home = teams.home.id
    const away = teams.away.id
    if (!((home === low && away === high) || (home === high && away === low))) return []
    if (fixture.status.short !== 'NS' && fixture.status.short !== 'TBD') return []
    const date = kickoffSchema.safeParse(fixture.date)
    if (!date.success) return []
    const kickoff = Date.parse(date.data)
    return Number.isFinite(kickoff) && kickoff > now ? [{ fixture, league, teams, kickoff }] : []
  })
  const nearest = eligible.sort((a, b) => a.kickoff - b.kickoff || a.fixture.id - b.fixture.id)[0]
  if (!nearest) return null
  const { fixture, league, teams, kickoff } = nearest
  return {
    id: fixture.id, leagueId: league.id, leagueName: league.name, season: league.season,
    kickoffAt: new Date(kickoff).toISOString(), homeTeam: publicTeam(teams.home), awayTeam: publicTeam(teams.away),
  }
}

type Fixture = NonNullable<Awaited<ReturnType<typeof findFixture>>>

async function fetchPrediction(api: ApiFootballClient, fixture: Fixture) {
  const [row] = predictionBatch.parse(await api('predictions', { fixture: String(fixture.id) }, timeoutMs))
  if (!row) return null
  const { teams, predictions } = row
  if (teams.home.id !== fixture.homeTeam.id || teams.away.id !== fixture.awayTeam.id) {
    throw new Error('Prediction team order does not match the fixture.')
  }
  const { percent, winner, advice } = predictions
  if (winner && winner.id !== teams.home.id && winner.id !== teams.away.id) {
    throw new Error('Prediction winner is not a fixture team.')
  }
  return {
    homePercent: percent?.home ?? null, drawPercent: percent?.draw ?? null, awayPercent: percent?.away ?? null,
    winner: winner ? { ...winner, comment: winner.comment ?? null } : null, advice: advice ?? null,
  }
}

type PredictionResult = { fixture: Fixture | null; prediction: Awaited<ReturnType<typeof fetchPrediction>> }

export function createFootballPredictionsService(db: Database, api?: ApiFootballClient, importBusy = () => false) {
  const cache = new Map<string, { value: PredictionResult; expiresAt: number }>()
  let active: { pair: string; result: Promise<PredictionResult> } | undefined

  async function lookup(provider: ApiFootballClient, low: number, high: number): Promise<PredictionResult> {
    const fixture = await findFixture(provider, low, high).catch(() => { throw providerFailure() })
    if (!fixture) return { fixture: null, prediction: null }
    // An import may have started while the head-to-head request was in flight.
    if (importBusy()) throw providerBusy()
    const prediction = await fetchPrediction(provider, fixture).catch(() => { throw providerFailure() })
    return { fixture, prediction }
  }

  return async ({ teamA, teamB }: { teamA: number; teamB: number }, canImportFootball: boolean) => {
    if (!canImportFootball) throw new HttpError(403, 'Your account is not allowed to request live football predictions.')
    const low = Math.min(teamA, teamB)
    const high = Math.max(teamA, teamB)
    if (await db.models.Team.count({ where: { id: [low, high] } }) !== 2) {
      throw new HttpError(404, 'One or both selected teams are not saved.')
    }
    if (!api) throw new HttpError(503, 'Football predictions are disabled. Ask the administrator to configure the football data provider.')

    const pair = `${low}-${high}`
    const cached = cache.get(pair)
    if (cached && cached.expiresAt > Date.now()) return cached.value
    cache.delete(pair)
    if (active?.pair === pair) return active.result
    if (active || importBusy()) throw providerBusy()

    const result = lookup(api, low, high).then((value) => {
      const expiresAt = Math.min(Date.now() + cacheTtlMs, value.fixture ? Date.parse(value.fixture.kickoffAt) : Infinity)
      if (cache.size >= cacheLimit) cache.delete(cache.keys().next().value!)
      cache.set(pair, { value, expiresAt })
      return value
    }).finally(() => { active = undefined })
    active = { pair, result }
    return result
  }
}

export type FootballPredictionsService = ReturnType<typeof createFootballPredictionsService>
