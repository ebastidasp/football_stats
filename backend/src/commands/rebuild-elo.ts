import { databaseConfig } from '../config.js'
import { assertDatabaseReady, createDatabase, databaseError, lockFootballWrites } from '../database.js'
import { rebuildTeamElo } from '../services/elo.service.js'

try {
  if (process.argv.length > 2) throw new Error('Usage: npm run football:rebuild-elo')
  const db = createDatabase(databaseConfig())
  try {
    await assertDatabaseReady(db)
    await db.sequelize.transaction(async (transaction) => {
      await lockFootballWrites(db, transaction)
      await rebuildTeamElo(db, transaction)
    })
    console.log('Team Elo rebuilt and pre-match snapshots saved from stored memberships and results.')
  } finally { await db.close() }
} catch (error) {
  console.error('Elo rebuild failed:', databaseError(error).code ?? (error as Error).message)
  process.exitCode = 1
}
