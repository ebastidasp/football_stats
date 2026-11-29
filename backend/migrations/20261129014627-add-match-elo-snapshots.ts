import { DataTypes, type QueryInterface } from 'sequelize'
import { assertDisposableUndo } from '../config/allow-undo.js'
import { withLegacyLock } from '../config/legacy-history.js'

const columns = ['home_elo', 'away_elo'] as const

export async function up(query: QueryInterface): Promise<void> {
  await withLegacyLock(query, async (_models, transaction) => {
    for (const column of columns) {
      await query.addColumn('matches', column, { type: DataTypes.DOUBLE, allowNull: true }, { transaction })
    }
  })
}

export async function down(query: QueryInterface): Promise<void> {
  assertDisposableUndo(query)
  await withLegacyLock(query, async (_models, transaction) => {
    for (const column of columns) await query.removeColumn('matches', column, { transaction })
  })
}
