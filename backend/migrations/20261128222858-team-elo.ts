import { DataTypes, type QueryInterface } from 'sequelize'
import { assertDisposableUndo } from '../config/allow-undo.js'
import { withLegacyLock } from '../config/legacy-history.js'
import { rebuildTeamElo } from '../src/services/elo.service.js'

export async function up(query: QueryInterface): Promise<void> {
  await withLegacyLock(query, async (models, transaction) => {
    // Sequelize v6 accepts transaction options here, though its declaration omits them.
    const options = { transaction, logging: false as const }
    if (await models.SchemaMigration.findByPk(2, options)) {
      const teams = await query.describeTable('teams', options)
      if (!teams.elo) throw new Error('Legacy migration 2 is recorded but teams.elo is missing.')
      console.log('Adopted legacy migration 2; Elo ratings unchanged.')
      return
    }
    await query.addColumn('teams', 'elo', { type: DataTypes.DOUBLE, allowNull: false, defaultValue: 1500 }, options)
    // Preserve this historical backfill; the operator command/normal sync applies tier seeds.
    await rebuildTeamElo({ models }, transaction, 'uniform')
  })
}

export async function down(query: QueryInterface): Promise<void> {
  assertDisposableUndo(query)
  await withLegacyLock(query, async ({ SchemaMigration }, transaction) => {
    await query.removeColumn('teams', 'elo', { transaction })
    await SchemaMigration.destroy({ where: { version: 2 }, transaction })
  })
}
