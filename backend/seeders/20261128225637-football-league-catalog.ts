import type { QueryInterface } from 'sequelize'
import { assertDatabaseReady } from '../src/database.js'
import { defineModels } from '../src/models/index.js'
import { readLeagueCatalog } from '../src/services/football-catalog.service.js'

export async function up(query: QueryInterface): Promise<void> {
  const models = defineModels(query.sequelize)
  await assertDatabaseReady({ models })
  const catalog = await readLeagueCatalog()

  // Let PostgreSQL skip conflicting IDs in a single insert without overwriting live metadata.
  await models.League.bulkCreate(catalog, { ignoreDuplicates: true, returning: false })
  console.log(`Processed ${catalog.length} catalog leagues; existing rows were left unchanged.`)
}

export async function down(): Promise<never> {
  // Catalog IDs do not identify which rows were inserted by this seed.
  throw new Error('League catalog seed cannot be undone automatically; no rows were changed.')
}
