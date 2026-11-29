import { Transaction, type Sequelize } from 'sequelize'
import { modelDefiner } from '../src/models/define.js'
import { defineMigration } from '../src/models/migration.js'

// Only these three migrations were shipped under both extensions. Do not infer
// applied migrations from schema alone or rename any unrecognized history row.
const renamedMigrations = [
  '20261128222856-initial',
  '20261128222858-team-elo',
  '20261128222900-account-access-and-team-history',
].map((stem) => ({ oldName: `${stem}.cjs`, newName: `${stem}.ts` }))

const requiredOrder = [
  ...renamedMigrations.map(({ oldName, newName }) => [newName, oldName]),
  ['20261129011110-match-shot-and-corner-counts.ts'],
  ['20261129014627-add-match-elo-snapshots.ts'],
  ['20261129134539-add-league-tiers.ts'],
  ['20261129135919-backfill-league-tiers.ts'],
]

export async function normalizeMigrationHistory(sequelize: Sequelize): Promise<void> {
  const history = defineMigration(modelDefiner(sequelize))
  const query = sequelize.getQueryInterface()
  await sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.SERIALIZABLE }, async (transaction) => {
    if (!await query.tableExists('SequelizeMeta', { transaction })) return

    const names = new Set((await history.findAll({ transaction })).map((row) => row.get().name))
    let foundPending = false
    for (const aliases of requiredOrder) {
      if (!aliases.some((name) => names.has(name))) foundPending = true
      else if (foundPending) throw new Error('SequelizeMeta has a gap in app migration history. Verify the database and reconcile the history before retrying.')
    }

    for (const { oldName, newName } of renamedMigrations) {
      if (!names.has(oldName)) continue
      const where = { name: oldName }
      if (names.has(newName)) await history.destroy({ where, transaction })
      else await history.update({ name: newName }, { where, transaction })
    }
  })
}
