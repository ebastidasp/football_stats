import TableSortLabel from '@mui/material/TableSortLabel'
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { MatchOrdering, MatchRow } from '../schemas/football'
import { localKickoff, matchStatus } from '../utils/matchPresentation'
import { TeamLogo } from './TeamLogo'
import { DataTable, type Column } from './common/DataTable'

const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })
const matchPath = (row: MatchRow) => `/dashboard/matches/${row.id}`

export function MatchTable({ rows, today = false, leagueResults = false, detailLinkState, sorting, emptyText }: {
  rows: MatchRow[]; today?: boolean; leagueResults?: boolean; detailLinkState?: unknown
  sorting?: MatchOrdering & { onChange: (ordering: MatchOrdering) => void }; emptyText?: ReactNode
}) {
  const navigate = useNavigate()
  function header(label: string, sort: MatchOrdering['sort']): Pick<Column<MatchRow>, 'heading' | 'sortDirection' | 'key'> {
    if (!sorting) return { heading: label, key: sort }
    const activeOrder = sorting.sort === sort ? sorting.order : undefined
    const nextOrder = activeOrder === 'asc' ? 'desc' : 'asc'
    const direction = (order: MatchOrdering['order']) => order === 'asc' ? 'ascending' : 'descending'
    return {
      key: sort,
      sortDirection: activeOrder,
      // Only the API sorts; the Table renders the page exactly as received.
      heading: <TableSortLabel active={!!activeOrder} direction={activeOrder ?? 'asc'} aria-label={`Sort by ${label} ${direction(nextOrder)}`}
        onClick={() => sorting.onChange({ sort, order: nextOrder })}>
        {label}
      </TableSortLabel>,
    }
  }
  const columns: Column<MatchRow>[] = [
    { ...header(leagueResults ? 'Date (local)' : 'Local kickoff', 'kickoffAt'), cell: (row) => {
      const label = row.status === 'TBD' ? 'TBD' : (today ? time : localKickoff).format(new Date(row.kickoffAt))
      const kickoff = row.status === 'TBD' ? label : <time dateTime={row.kickoffAt}>{label}</time>
      return leagueResults ? <Link className="match-detail-link" to={matchPath(row)} state={detailLinkState}
        aria-label={`${label} — Match details: ${row.homeTeam} vs ${row.awayTeam}`}>{kickoff}</Link> : kickoff
    } },
    ...(!leagueResults ? [
      { key: 'league', heading: 'League', cell: (row: MatchRow) => row.leagueName ?? `League ${row.leagueId}` },
      ...(!today ? [{ key: 'season', heading: 'Season', cell: (row: MatchRow) => row.season }] : []),
    ] : []),
    { ...header('Home', 'homeTeam'), cell: (row) => <span className="team-label"><TeamLogo name={row.homeTeam} url={row.homeLogoUrl} />{row.homeTeam}</span> },
    { ...header('Away', 'awayTeam'), cell: (row) => <span className="team-label"><TeamLogo name={row.awayTeam} url={row.awayLogoUrl} />{row.awayTeam}</span> },
    { key: 'score', heading: 'Score', cell: (row) => row.homeGoals === null || row.awayGoals === null ? '—' : `${row.homeGoals}–${row.awayGoals}` },
    ...(leagueResults ? [
      { ...header('Venue', 'venueName'), cell: (row: MatchRow) => row.venueName?.trim() || 'Unknown venue' },
      { ...header('Home pre-match Elo', 'homeElo'), align: 'right' as const, cell: (row: MatchRow) => row.homeElo ?? '—' },
      { ...header('Away pre-match Elo', 'awayElo'), align: 'right' as const, cell: (row: MatchRow) => row.awayElo ?? '—' },
    ] : [{ key: 'status', heading: 'Status', cell: (row: MatchRow) => matchStatus(row.status) }]),
  ]
  return <DataTable columns={columns} rows={rows} rowKey={(row) => row.id}
    minWidth={leagueResults ? 860 : 730} label={leagueResults ? 'Played match results' : 'Fixtures'} emptyText={emptyText}
    rowProps={leagueResults ? (row) => ({
      hover: true,
      className: 'match-detail-row',
      // The native link handles keyboard activation, modifiers, and opening a new tab.
      onClick: (event) => {
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
          (event.target instanceof Element && event.target.closest('a, button, input, select, textarea')) ||
          window.getSelection()?.type === 'Range') return
        navigate(matchPath(row), { state: detailLinkState })
      },
    }) : undefined} />
}
