import { DataTypes as T, type Transaction } from 'sequelize'
import { id, text, type DefineModel } from './define.js'

// V1 storage and codec are also used by the reversible migration. Keep them
// compatible with that schema; use a new version for future format changes.
export type StatisticValue = null | number | string | boolean | StatisticValue[] | { [key: string]: StatisticValue }
export type TeamStatistic = { type: string; value: StatisticValue }
export type MatchSide = 'home' | 'away'
type ValueColumns = {
  value_kind: 'null' | 'number' | 'string' | 'boolean' | 'array' | 'object'
  number_value: number | null; string_value: string | null; boolean_value: boolean | null
}
type StatisticKey = { match_id: number; side: MatchSide; position: number }
type StatisticRow = StatisticKey & ValueColumns & { label: string }
type ValueNode = StatisticKey & ValueColumns & { node_index: number; parent_index: number | null; property_key: string | null }

export const statisticsTable = 'match_statistics'
export const nodesTable = 'match_statistic_value_nodes'
export const statisticKey = ['match_id', 'side', 'position']
const keyColumns = () => ({ match_id: id(), side: { ...text(), primaryKey: true }, position: id() })
const valueColumns = () => ({ value_kind: text(), number_value: T.DOUBLE, string_value: T.TEXT, boolean_value: T.BOOLEAN })
export const statisticColumns = () => ({ ...keyColumns(), label: text(), ...valueColumns() })
export const nodeColumns = () => ({ ...keyColumns(), node_index: id(), parent_index: T.INTEGER, property_key: T.TEXT, ...valueColumns() })

export function defineMatchStatisticsV1(define: DefineModel) {
  return {
    MatchStatistic: define<StatisticRow>('MatchStatistic', statisticsTable, statisticColumns()),
    MatchStatisticValue: define<ValueNode>('MatchStatisticValue', nodesTable, nodeColumns()),
  }
}
type Models = ReturnType<typeof defineMatchStatisticsV1>

function encodeValue(value: StatisticValue): ValueColumns {
  const value_kind = value === null ? 'null' : Array.isArray(value) ? 'array'
    : typeof value as 'number' | 'string' | 'boolean' | 'object'
  return { value_kind, number_value: typeof value === 'number' ? value : null,
    string_value: typeof value === 'string' ? value : null, boolean_value: typeof value === 'boolean' ? value : null }
}

function encodeBatch({ matchId, side, entries }: { matchId: number; side: MatchSide; entries: TeamStatistic[] }) {
  const nodes: ValueNode[] = []
  const roots = entries.map(({ type, value }, position): StatisticRow => {
    const key = { match_id: matchId, side, position }
    let index = 0
    function addChildren(container: StatisticValue, parent_index: number | null) {
      if (container === null || typeof container !== 'object') return
      for (const [property, child] of Object.entries(container)) {
        const node_index = index++
        nodes.push({ ...key, node_index, parent_index, property_key: Array.isArray(container) ? null : property, ...encodeValue(child) })
        addChildren(child, node_index)
      }
    }
    addChildren(value, null)
    return { ...key, label: type, ...encodeValue(value) }
  })
  return { roots, nodes }
}

export async function insertStatistics(models: Models, batches: Parameters<typeof encodeBatch>[0][], transaction: Transaction) {
  const encoded = batches.map(encodeBatch)
  const roots = encoded.flatMap((batch) => batch.roots)
  const nodes = encoded.flatMap((batch) => batch.nodes)
  const size = 500
  for (let i = 0; i < roots.length; i += size) {
    await models.MatchStatistic.bulkCreate(roots.slice(i, i + size), { transaction, returning: false })
  }
  // Preorder puts each parent before its descendants, including across inserts.
  for (let i = 0; i < nodes.length; i += size) {
    await models.MatchStatisticValue.bulkCreate(nodes.slice(i, i + size), { transaction, returning: false })
  }
}

const rowKey = ({ match_id, side, position }: StatisticKey) => `${match_id}:${side}:${position}`

export async function readStatistics(models: Models, matchIds: number[], transaction: Transaction) {
  const roots = (await models.MatchStatistic.findAll({ where: { match_id: matchIds }, order: statisticKey, transaction })).map((row) => row.get())
  const nestedIds = [...new Set(roots.filter(({ value_kind }) => value_kind === 'array' || value_kind === 'object').map(({ match_id }) => match_id))]
  const nodes = nestedIds.length ? (await models.MatchStatisticValue.findAll({ where: { match_id: nestedIds },
    order: [...statisticKey, 'node_index'], transaction })).map((row) => row.get()) : []
  const children = new Map<string, ValueNode[]>()
  const childKey = (row: StatisticKey, parent: number | null) => `${rowKey(row)}:${parent}`
  for (const node of nodes) {
    const key = childKey(node, node.parent_index)
    const siblings = children.get(key)
    if (siblings) siblings.push(node)
    else children.set(key, [node])
  }
  function decode(row: StatisticKey & ValueColumns, index: number | null): StatisticValue {
    switch (row.value_kind) {
      case 'null': return null
      case 'number': return row.number_value!
      case 'string': return row.string_value!
      case 'boolean': return row.boolean_value!
      case 'array': return (children.get(childKey(row, index)) ?? []).map((node) => decode(node, node.node_index))
      case 'object': return Object.fromEntries((children.get(childKey(row, index)) ?? [])
        .map((node) => [node.property_key!, decode(node, node.node_index)]))
    }
  }
  const result = new Map<number, Record<MatchSide, TeamStatistic[]>>()
  for (const row of roots) {
    let batch = result.get(row.match_id)
    if (!batch) result.set(row.match_id, batch = { home: [], away: [] })
    batch[row.side].push({ type: row.label, value: decode(row, null) })
  }
  return result
}
