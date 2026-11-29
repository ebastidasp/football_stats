import { DataTypes, Op, type QueryInterface } from 'sequelize'
import { assertDisposableUndo } from '../config/allow-undo.js'
import { withLegacyLock } from '../config/legacy-history.js'

const columns = ['home_shots', 'away_shots', 'home_corners', 'away_corners'] as const
const constraintName = (column: typeof columns[number]) => `matches_${column}_nonnegative`

export async function up(query: QueryInterface): Promise<void> {
  await withLegacyLock(query, async (_models, transaction) => {
    for (const column of columns) {
      await query.addColumn('matches', column, { type: DataTypes.INTEGER, allowNull: true }, { transaction })
      await query.addConstraint('matches', {
        name: constraintName(column), type: 'check', fields: [column],
        where: { [column]: { [Op.gte]: 0 } }, transaction,
      })
    }
  })
}

export async function down(query: QueryInterface): Promise<void> {
  assertDisposableUndo(query)
  await withLegacyLock(query, async (_models, transaction) => {
    for (const column of columns) {
      await query.removeConstraint('matches', constraintName(column), { transaction })
      await query.removeColumn('matches', column, { transaction })
    }
  })
}
