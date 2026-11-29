import { DataTypes, Op, type QueryInterface } from 'sequelize'
import { assertDisposableUndo } from '../config/allow-undo.js'
import { withLegacyLock } from '../config/legacy-history.js'

const sides = ['home', 'away']
const indexName = (side: string) => `matches_${side}_team_history_idx`

export async function up(query: QueryInterface): Promise<void> {
  await withLegacyLock(query, async ({ SchemaMigration }, transaction) => {
    // Sequelize v6 accepts transaction options here, though its declaration omits them.
    const options = { transaction, logging: false as const }
    if (await SchemaMigration.findByPk(3, options)) {
      const users = await query.describeTable('users', options)
      const indexes = await query.showIndex('matches', options) as { name: string }[]
      if (!users.role || !users.can_import_football || !sides.every((side) => indexes.some(({ name }) => name === indexName(side)))) {
        throw new Error('Legacy migration 3 is recorded but its account columns or team history indexes are missing.')
      }
      console.log('Adopted legacy migration 3; account access and indexes unchanged.')
      return
    }

    await query.addColumn('users', 'role', { type: DataTypes.TEXT, allowNull: false, defaultValue: 'user' }, options)
    await query.addConstraint('users', {
      fields: ['role'], type: 'check', name: 'users_role_check', where: { role: ['admin', 'user'] }, transaction,
    })
    await query.addColumn('users', 'can_import_football', { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, options)

    for (const side of sides) {
      await query.addIndex('matches', {
        name: indexName(side),
        fields: [`${side}_team_id`, { name: 'kickoff_at', order: 'DESC' }, { name: 'id', order: 'DESC' }],
        where: { status: ['FT', 'AET', 'PEN'], home_goals: { [Op.ne]: null }, away_goals: { [Op.ne]: null } }, transaction,
      })
    }
  })
}

export async function down(query: QueryInterface): Promise<void> {
  assertDisposableUndo(query)
  await withLegacyLock(query, async ({ SchemaMigration }, transaction) => {
    for (const side of sides) await query.removeIndex('matches', indexName(side), { transaction })
    await query.removeConstraint('users', 'users_role_check', { transaction })
    await query.removeColumn('users', 'can_import_football', { transaction })
    await query.removeColumn('users', 'role', { transaction })
    await SchemaMigration.destroy({ where: { version: 3 }, transaction })
  })
}
