import type { QueryInterface } from 'sequelize'
import { assertDisposableUndo } from '../config/allow-undo.js'
import { withLegacyLock } from '../config/legacy-history.js'
import { countryTiersV1 } from '../src/data/api-football-league-tiers-v1.js'

export async function up(query: QueryInterface): Promise<void> {
  const rows = Object.values(countryTiersV1).flatMap(({ men, women = {} }) =>
    [men, women].flatMap((pyramid) => Object.entries(pyramid).flatMap(([tier, ids]) =>
      ids.map((league_id) => ({ league_id, tier: Number(tier) })))),
  )
  await withLegacyLock(query, async (_models, transaction) => {
    // PostgreSQL ON CONFLICT DO NOTHING checks the PK, not the tier value. An
    // explicit NULL is an operator decision, not a missing row.
    const options = { transaction, ignoreDuplicates: true }
    await query.bulkInsert('league_tiers', rows, options)
  })
}

export async function down(query: QueryInterface): Promise<void> {
  assertDisposableUndo(query)
  // Undo history only: we cannot distinguish inserted rows from operator data
  // (including rows since edited). Reapplying is insert-only and safe.
}
