import { DataTypes as T } from 'sequelize'
import { id, type DefineModel } from './define.js'

export function defineMigration(define: DefineModel) {
  return define<{ name: string }>('Migration', 'SequelizeMeta', {
    name: { type: T.STRING, primaryKey: true, allowNull: false },
  })
}

export function defineSchemaMigration(define: DefineModel) {
  return define<{ version: number }>('SchemaMigration', 'schema_migrations', { version: id() })
}
