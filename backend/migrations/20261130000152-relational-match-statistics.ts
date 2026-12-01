import { col, DataTypes, Op, where, type QueryInterface, type WhereOptions } from 'sequelize'
import { assertDisposableUndo } from '../config/allow-undo.js'
import { withLegacyLock } from '../config/legacy-history.js'
import { id, modelDefiner } from '../src/models/define.js'
import { defineMatchStatisticsV1, insertStatistics, nodeColumns, nodesTable, readStatistics, statisticColumns,
  statisticKey, statisticsTable, type TeamStatistic } from '../src/models/match-statistics-v1.js'

const columns = ['home_statistics', 'away_statistics'] as const
const jsonb = () => ({ type: DataTypes.JSONB, allowNull: true })
// Sequelize v6's generator supports references.fields for composite FKs, but
// its QueryInterface types still require the single-column references.field.
const compositeReference = (table: string, fields: string[]) => ({ table, fields }) as { table: string; fields: string[]; field: never }

function legacyMatches(query: QueryInterface) {
  return modelDefiner(query.sequelize)<{ id: number; home_statistics: TeamStatistic[] | null; away_statistics: TeamStatistic[] | null }>(
    'LegacyStatisticMatch', 'matches', { id: id(), home_statistics: jsonb(), away_statistics: jsonb() })
}

// Explicit IS NULL / IS NOT NULL tests avoid a CHECK passing via SQL UNKNOWN.
const typedValue: WhereOptions = { [Op.or]: [
  { value_kind: ['array', 'object', 'null'], number_value: null, string_value: null, boolean_value: null },
  { value_kind: 'number', number_value: { [Op.not]: null }, string_value: null, boolean_value: null },
  { value_kind: 'string', number_value: null, string_value: { [Op.not]: null }, boolean_value: null },
  { value_kind: 'boolean', number_value: null, string_value: null, boolean_value: { [Op.not]: null } },
] }

export async function up(query: QueryInterface): Promise<void> {
  await withLegacyLock(query, async (_models, transaction) => {
    await query.createTable(statisticsTable, { ...statisticColumns(), match_id: { ...id(),
      references: { model: 'matches', key: 'id' }, onDelete: 'CASCADE' } }, { transaction })
    await query.createTable(nodesTable, nodeColumns(), { transaction })
    await query.addConstraint(nodesTable, { type: 'foreign key', name: 'statistic_value_root_fk', fields: statisticKey,
      references: compositeReference(statisticsTable, statisticKey), onDelete: 'CASCADE', onUpdate: 'NO ACTION', transaction })
    await query.addConstraint(nodesTable, { type: 'foreign key', name: 'statistic_value_parent_fk', fields: [...statisticKey, 'parent_index'],
      references: compositeReference(nodesTable, [...statisticKey, 'node_index']), onDelete: 'CASCADE', onUpdate: 'NO ACTION', transaction })
    await query.addIndex(nodesTable, [...statisticKey, 'parent_index'], { name: 'statistic_value_parent_idx', transaction })
    await query.addConstraint(statisticsTable, { type: 'check', name: 'match_statistic_value_check',
      fields: ['value_kind'], where: { side: ['home', 'away'], position: { [Op.gte]: 0 }, ...typedValue }, transaction })
    await query.addConstraint(nodesTable, { type: 'check', name: 'statistic_value_node_check', fields: ['node_index'], where: {
      node_index: { [Op.gte]: 0 }, [Op.and]: [typedValue,
        { [Op.or]: [{ parent_index: null }, where(col('parent_index'), Op.lt, col('node_index'))] }],
    }, transaction })

    const LegacyMatch = legacyMatches(query)
    const statistics = defineMatchStatisticsV1(modelDefiner(query.sequelize))
    let cursor: number | undefined
    for (;;) {
      const matches = (await LegacyMatch.findAll({ where: cursor === undefined ? {} : { id: { [Op.gt]: cursor } },
        order: ['id'], limit: 250, transaction })).map((row) => row.get())
      if (!matches.length) break
      await insertStatistics(statistics, matches.flatMap(({ id: matchId, home_statistics, away_statistics }) => {
        for (const batch of [home_statistics, away_statistics]) {
          if (batch !== null && (!Array.isArray(batch) || batch.some((entry) => !entry || typeof entry.type !== 'string'
            || !Object.hasOwn(entry, 'value') || Object.keys(entry).length !== 2))) {
            throw new Error(`Invalid legacy statistics for match ${matchId}; not dropping legacy columns.`)
          }
        }
        return [{ matchId, side: 'home', entries: home_statistics ?? [] }, { matchId, side: 'away', entries: away_statistics ?? [] }] as const
      }), transaction)
      cursor = matches.at(-1)!.id
    }
    for (const column of columns) await query.removeColumn('matches', column, { transaction })
  })
}

export async function down(query: QueryInterface): Promise<void> {
  assertDisposableUndo(query)
  await withLegacyLock(query, async (_models, transaction) => {
    for (const column of columns) await query.addColumn('matches', column, jsonb(), { transaction })
    const LegacyMatch = legacyMatches(query)
    const statistics = defineMatchStatisticsV1(modelDefiner(query.sequelize))
    let cursor: number | undefined
    for (;;) {
      const matches = (await LegacyMatch.findAll({ attributes: ['id'], where: cursor === undefined ? {} : { id: { [Op.gt]: cursor } },
        order: ['id'], limit: 250, transaction })).map((row) => row.get())
      if (!matches.length) break
      const batches = await readStatistics(statistics, matches.map(({ id }) => id), transaction)
      for (const [id, { home, away }] of batches) {
        await LegacyMatch.update({ ...(home.length ? { home_statistics: home } : {}), ...(away.length ? { away_statistics: away } : {}) },
          { where: { id }, transaction })
      }
      cursor = matches.at(-1)!.id
    }
    await query.dropTable(nodesTable, { transaction })
    await query.dropTable(statisticsTable, { transaction })
  })
}
