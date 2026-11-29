import { DataTypes, type QueryInterface } from 'sequelize'
import { assertDisposableUndo } from '../config/allow-undo.js'
import { withLegacyLock } from '../config/legacy-history.js'

const columns = ['home_statistics', 'away_statistics'] as const

export async function up(query: QueryInterface): Promise<void> {
  await withLegacyLock(query, async (_models, transaction) => {
    for (const column of columns) {
      await query.addColumn('matches', column, { type: DataTypes.JSONB, allowNull: true }, { transaction })
    }
  })
}

export async function down(query: QueryInterface): Promise<void> {
  assertDisposableUndo(query)
  await withLegacyLock(query, async (_models, transaction) => {
    for (const column of columns) await query.removeColumn('matches', column, { transaction })
  })
}
