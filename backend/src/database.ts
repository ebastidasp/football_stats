import { Sequelize, type Transaction } from 'sequelize'
import { sequelizeOptions, type databaseConfig } from './config.js'
import { defineModels } from './models/index.js'

export function createDatabase(connection: ReturnType<typeof databaseConfig>, poolMax = 5) {
  const sequelize = new Sequelize(sequelizeOptions(connection, poolMax))
  return { sequelize, models: defineModels(sequelize), close: () => sequelize.close() }
}

export type Database = ReturnType<typeof createDatabase>

export function databaseError(error: unknown) {
  const failure = error as (Error & { code?: string; routine?: string; parent?: { code?: string; routine?: string } }) | undefined
  return { code: failure?.parent?.code ?? failure?.code, routine: failure?.parent?.routine ?? failure?.routine }
}

const latestMigration = '20261130000152-relational-match-statistics.ts'

// Keep the legacy row as the shared lock for football writes, not for readiness checks.
export async function lockFootballWrites(db: Database, transaction: Transaction) {
  if (!await db.models.SchemaMigration.findByPk(1, { transaction, lock: transaction.LOCK.UPDATE })) {
    throw new Error('Missing the football write-lock row; check the initial migration.')
  }
}

export async function assertDatabaseReady({ models }: Pick<Database, 'models'>) {
  const migrationRequired = () => new Error('Run npm run db:migrate to update the database schema.')
  try {
    if (!await models.Migration.findByPk(latestMigration)) throw migrationRequired()
  } catch (error) {
    if (databaseError(error).code === '42P01') throw migrationRequired()
    throw error
  }
}
