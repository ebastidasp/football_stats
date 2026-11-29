import type { QueryInterface } from 'sequelize'

export function assertDisposableUndo(query: QueryInterface) {
  if (process.env.DISPOSABLE_DB_UNDO !== query.sequelize.getDatabaseName()) {
    throw new Error('Migration undo is destructive. Set DISPOSABLE_DB_UNDO to the target database name only on a disposable database.')
  }
}
