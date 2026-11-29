import { DataTypes, Op, type QueryInterface } from 'sequelize'
import { assertDisposableUndo } from '../config/allow-undo.js'
import { withLegacyLock } from '../config/legacy-history.js'

export async function up(query: QueryInterface): Promise<void> {
  await withLegacyLock(query, async (_models, transaction) => {
    // Provider IDs can be classified before their league metadata or seasons are imported.
    await query.createTable('league_tiers', {
      league_id: { type: DataTypes.INTEGER, primaryKey: true, allowNull: false },
      tier: { type: DataTypes.INTEGER, allowNull: true },
    }, { transaction })
    await query.addConstraint('league_tiers', {
      name: 'league_tiers_positive', type: 'check', fields: ['league_id', 'tier'],
      where: { league_id: { [Op.gt]: 0 }, tier: { [Op.gt]: 0 } }, transaction,
    })
  })
}

export async function down(query: QueryInterface): Promise<void> {
  assertDisposableUndo(query)
  await withLegacyLock(query, async (_models, transaction) => {
    await query.dropTable('league_tiers', { transaction })
  })
}
