import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import type { MatchDetail, TeamStatistic } from '../schemas/football'

type Value = TeamStatistic['value']
type ComparisonRow = { type: string; occurrence: number; home?: Value; away?: Value }

function comparisonRows(match: MatchDetail) {
  const rows: ComparisonRow[] = []
  const byLabel = new Map<string, ComparisonRow[]>()

  // Pair the nth entry with this exact provider label on each side, not the nth entry overall.
  for (const [side, entries] of [['home', match.homeStatistics], ['away', match.awayStatistics]] as const) {
    const occurrences = new Map<string, number>()
    for (const { type, value } of entries) {
      const occurrence = occurrences.get(type) ?? 0
      occurrences.set(type, occurrence + 1)
      const group = byLabel.get(type) ?? []
      if (!byLabel.has(type)) byLabel.set(type, group)
      const row = group[occurrence] ?? { type, occurrence }
      if (!group[occurrence]) {
        group.push(row)
        rows.push(row)
      }
      row[side] = value
    }
  }

  return rows.filter(({ type, home, away }) => {
    // The legacy cards already show these counts. Omit only exact, unambiguous matches on both sides.
    if (byLabel.get(type)?.length !== 1 || home == null || away == null) return true
    if (type === 'Total Shots') return home !== match.homeShots || away !== match.awayShots
    if (type === 'Corner Kicks') return home !== match.homeCorners || away !== match.awayCorners
    return true
  })
}

function StatisticCell({ value }: { value?: Value }) {
  const missing = value == null
  const text = value === undefined ? 'Not saved' : value === null ? 'Unavailable'
    : typeof value === 'string' && value.trim() !== '' ? value : JSON.stringify(value)
  return <TableCell align="center" sx={{ color: missing ? 'text.secondary' : 'text.primary', whiteSpace: 'pre-wrap' }}>
    {text}
  </TableCell>
}

export function MatchStatistics({ match }: { match: MatchDetail }) {
  const rows = comparisonRows(match)
  const empty = !match.homeStatistics.length && !match.awayStatistics.length

  return <section className="match-card" aria-labelledby="match-statistics-heading">
    <h2 id="match-statistics-heading">Team statistics</h2>
    <p className="muted">Provider coverage varies by match.</p>
    {rows.length ? <Table aria-labelledby="match-statistics-heading" size="small" sx={{
      tableLayout: 'fixed',
      '& :is(th, td)': { px: { xs: 0.5, sm: 1.5 }, py: 1, verticalAlign: 'top', borderColor: 'divider' },
      '& thead th': { fontWeight: 700, bgcolor: 'action.hover' },
      '& tbody th': { whiteSpace: 'pre-wrap' },
      '& tbody tr:last-child > *': { borderBottom: 0 },
    }}>
      <TableHead>
        <TableRow>
          <TableCell scope="col" sx={{ width: '36%' }}>Statistic</TableCell>
          <TableCell scope="col" align="center">{match.homeTeam} (Home)</TableCell>
          <TableCell scope="col" align="center">{match.awayTeam} (Away)</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {rows.map(({ type, occurrence, home, away }) => <TableRow key={JSON.stringify([type, occurrence])}>
          <TableCell component="th" scope="row">{type}</TableCell>
          <StatisticCell value={home} />
          <StatisticCell value={away} />
        </TableRow>)}
      </TableBody>
    </Table> : <p className="muted">{empty ? 'No team statistics have been saved for this match.' : 'All saved team statistics are shown in the summaries above.'}</p>}
  </section>
}
