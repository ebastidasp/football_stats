import type { QueryInterface, Transaction } from 'sequelize'
import { defineModels } from '../src/models/index.js'

// Keep the original row lock so migrations and football writes serialize across the cutover.
export function withLegacyLock(
  query: QueryInterface,
  run: (models: ReturnType<typeof defineModels>, transaction: Transaction) => Promise<void>,
): Promise<void> {
  const models = defineModels(query.sequelize)
  return query.sequelize.transaction(async (transaction) => {
    if (!await models.SchemaMigration.findByPk(1, { transaction, lock: transaction.LOCK.UPDATE })) {
      throw new Error('Missing the football write-lock row; check the initial migration.')
    }
    await run(models, transaction)
  })
}
