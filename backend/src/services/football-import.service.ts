import { BaseError } from 'sequelize'
import type { Database } from '../database.js'
import { getImportSeasons } from '../football-options.js'
import { HttpError } from '../http-error.js'
import type { ApiFootballClient } from './api-football.client.js'
import { readLeagueCatalog } from './football-catalog.service.js'
import { createFootballSyncService } from './football-sync.service.js'

export type FootballImportOptions = {
  api?: ApiFootballClient
}

type ImportPair = { leagueId: number; season: number }
type ImportResult = ImportPair & { imported: boolean }
type ImportMode = 'if-missing' | 'refresh'
type RefreshStatistics = {
  waitForOnDemand: () => Promise<unknown>
  enrichSeason: (pair: ImportPair) => Promise<void>
}

// Guard provider quota within this API process, including the readiness check.
let active: { db: Database; pair: ImportPair; mode: ImportMode; result: Promise<ImportResult> } | undefined
export const isFootballImportBusy = () => active !== undefined

export async function createFootballImportService(db: Database, { api }: FootballImportOptions = {}, statistics?: RefreshStatistics) {
  const leagues = (await readLeagueCatalog()).map(({ id, name, country }) => ({ id, name, country }))
  const leagueIds = new Set(leagues.map(({ id }) => id))
  const sync = api && createFootballSyncService(db, api)

  async function syncSeason(syncPair: NonNullable<typeof sync>, { leagueId, season }: ImportPair, mode: ImportMode): Promise<ImportResult> {
    // LeagueSeason is committed together with the roster and fixtures, including zero-fixture seasons.
    if (mode === 'if-missing' && await db.models.LeagueSeason.findOne({ where: { league_id: leagueId, season }, attributes: ['season'] })) {
      return { leagueId, season, imported: false }
    }
    if (mode === 'refresh') await statistics?.waitForOnDemand()
    try {
      await syncPair(leagueId, season)
    } catch (error) {
      if (error instanceof BaseError) throw error
      throw new HttpError(502, 'Football import failed. Try again later or ask the administrator to check provider availability, quota and season coverage.')
    }
    if (mode === 'refresh') await statistics?.enrichSeason({ leagueId, season })
    return { leagueId, season, imported: true }
  }

  async function run(canImportFootball: boolean, pair: ImportPair, mode: ImportMode) {
    if (!canImportFootball) throw new HttpError(403, 'Your account is not allowed to import football data.')
    if (!leagueIds.has(pair.leagueId) || !getImportSeasons().includes(pair.season)) {
      throw new HttpError(400, 'Choose a supported league and season from the import options.')
    }
    if (!sync) throw new HttpError(503, 'Football imports are disabled. Ask the administrator to configure the football data provider.')
    if (active) {
      // An import-only result may have skipped the provider. Never reuse it as a refresh.
      if (active.db === db && active.mode === mode && active.pair.leagueId === pair.leagueId && active.pair.season === pair.season) return active.result
      throw new HttpError(503, 'Another football import is in progress. Wait for it to finish, then try again.')
    }

    const result = syncSeason(sync, pair, mode)
    active = { db, pair, mode, result }
    try { return await result }
    finally { active = undefined }
  }

  return {
    options(canImportFootball: boolean) {
      return { canImport: Boolean(sync) && canImportFootball, leagues, seasons: getImportSeasons() }
    },

    import: (canImportFootball: boolean, pair: ImportPair) => run(canImportFootball, pair, 'if-missing'),
    refresh: (canImportFootball: boolean, pair: ImportPair) => run(canImportFootball, pair, 'refresh'),
  }
}

export type FootballImportService = Awaited<ReturnType<typeof createFootballImportService>>
