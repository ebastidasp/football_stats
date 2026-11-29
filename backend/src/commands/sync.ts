import { databaseConfig, requiredEnv } from '../config.js'
import { assertDatabaseReady, createDatabase, databaseError } from '../database.js'
import { createApiFootballClient } from '../services/api-football.client.js'
import { providerId, seasonYear } from '../services/api-football.schemas.js'
import { createFootballSyncService, defaultLeagueIds } from '../services/football-sync.service.js'

try {
  const [, , seasonArg, ...leagueArgs] = process.argv
  if (!/^\d{4}$/.test(seasonArg ?? '') || !seasonYear.safeParse(Number(seasonArg)).success ||
      leagueArgs.some((arg) => !/^\d+$/.test(arg) || !providerId.safeParse(Number(arg)).success)) {
    throw new Error('Usage: npm run football:sync -- <season start year> [league ID ...]')
  }
  const api = createApiFootballClient(requiredEnv('API_FOOTBALL_KEY'))
  const leagueIds = leagueArgs.length ? [...new Set(leagueArgs.map(Number))] : defaultLeagueIds
  const db = createDatabase(databaseConfig())
  try {
    await assertDatabaseReady(db)
    const sync = createFootballSyncService(db, api)
    for (const leagueId of leagueIds) console.log(await sync(leagueId, Number(seasonArg)))
  } finally { await db.close() }
} catch (error) {
  console.error('Football sync failed:', databaseError(error).code ?? (error as Error).message)
  process.exitCode = 1
}
