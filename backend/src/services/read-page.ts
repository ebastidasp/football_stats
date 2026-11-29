import { Transaction, type Sequelize } from 'sequelize'

export type Pagination = { limit: number; offset: number }

export function readPage<Row>(
  sequelize: Sequelize,
  { limit, offset }: Pagination,
  count: (transaction: Transaction) => Promise<number>,
  findRows: (transaction: Transaction) => Promise<Row[]>,
) {
  // Keep the count and page on the same snapshot even during imports or account creation.
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async (transaction) => {
    const total = await count(transaction)
    if (!Number.isSafeInteger(total) || total < 0) throw new Error('Pagination count is outside the safe integer range.')
    const rows = offset < total ? await findRows(transaction) : []
    return { rows, limit, offset, total }
  })
}
