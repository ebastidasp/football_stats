import { z } from 'zod'
import type { ApiFootballClient } from './api-football.client.js'
import { fixtureSchema } from './api-football.schemas.js'
import { finishedMatchStatuses } from './elo.service.js'

export const historyLimit = 50
const cacheLimit = 128
const cacheTtlMs = 60_000
const profileTimeoutMs = 5_000

const historyBatch = z.array(fixtureSchema.extend({
  league: fixtureSchema.shape.league.extend({ name: z.string().min(1).nullish() }),
}))

async function fetchHistory(api: ApiFootballClient, id: number) {
  const fixtures = historyBatch.parse(await api('fixtures', {
    team: String(id), last: String(historyLimit), status: finishedMatchStatuses.join('-'),
  }, profileTimeoutMs))
  if (fixtures.some(({ fixture, teams, goals }) => teams.home.id === teams.away.id
    || (teams.home.id !== id && teams.away.id !== id)
    || !finishedMatchStatuses.includes(fixture.status.short) || goals.home === null || goals.away === null)) {
    throw new Error('API-Football returned an invalid team history batch.')
  }

  const rows = fixtures.map(({ fixture, league, teams, goals }) => ({
    id: fixture.id, leagueId: league.id, leagueName: league.name ?? undefined, season: league.season,
    venueId: fixture.venue?.id ?? null, kickoffAt: new Date(fixture.date), round: league.round ?? null,
    status: fixture.status.short, homeTeamId: teams.home.id, homeTeam: teams.home.name,
    awayTeamId: teams.away.id, awayTeam: teams.away.name, homeGoals: goals.home, awayGoals: goals.away,
    homeLogoUrl: teams.home.logo ?? null, awayLogoUrl: teams.away.logo ?? null,
  })).sort((a, b) => b.kickoffAt.getTime() - a.kickoffAt.getTime() || b.id - a.id)

  const seen = new Set<number>()
  return rows.filter(({ id }) => {
    if (seen.has(id)) return false
    seen.add(id)
    return true
  }).slice(0, historyLimit)
}

type History = Awaited<ReturnType<typeof fetchHistory>>

export function createFootballHistoryService(api?: ApiFootballClient, importBusy = () => false) {
  const cache = new Map<number, { rows: History; expiresAt: number }>()
  let active: { id: number; result: Promise<History | undefined> } | undefined

  return async (id: number, canImportFootball: boolean) => {
    // Check the fresh account grant before using even cached live data.
    if (!canImportFootball || !api) return
    const cached = cache.get(id)
    if (cached && cached.expiresAt > Date.now()) return cached.rows
    cache.delete(id)

    if (active?.id === id) return active.result
    // Profiles never acquire the import slot or queue behind an active request.
    if (active || importBusy()) return

    const result = fetchHistory(api, id).then((rows) => {
      if (cache.size >= cacheLimit) cache.delete(cache.keys().next().value!)
      cache.set(id, { rows, expiresAt: Date.now() + cacheTtlMs })
      return rows
    }).catch(() => undefined).finally(() => { active = undefined })

    active = { id, result }
    return result
  }
}
