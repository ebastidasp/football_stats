import { Table, type TableColumnsType } from 'antd'
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { MatchOrdering, MatchRow } from '../schemas/football'
import { localKickoff, matchStatus } from '../utils/matchPresentation'
import { TeamLogo } from './TeamLogo'

const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })
const matchPath = (row: MatchRow) => `/dashboard/matches/${row.id}`

export function MatchTable({ rows, today = false, leagueResults = false, detailLinkState, sorting, emptyText }: {
  rows: MatchRow[]; today?: boolean; leagueResults?: boolean; detailLinkState?: unknown
  sorting?: MatchOrdering & { onChange: (ordering: MatchOrdering) => void }; emptyText?: ReactNode
}) {
  const navigate = useNavigate()
  function header(label: string, sort: MatchOrdering['sort']): Pick<TableColumnsType<MatchRow>[number], 'title' | 'onHeaderCell' | 'key'> {
    if (!sorting) return { title: label, key: sort }
    const activeOrder = sorting.sort === sort ? sorting.order : undefined
    const nextOrder = activeOrder === 'asc' ? 'desc' : 'asc'
    const direction = (order: MatchOrdering['order']) => order === 'asc' ? 'ascending' : 'descending'
    return {
      key: sort,
      onHeaderCell: () => ({ 'aria-sort': activeOrder ? direction(activeOrder) : undefined }),
      // Only the API sorts; the Table renders the page exactly as received.
      title: <button type="button" className="match-sort-button" aria-label={`Sort by ${label} ${direction(nextOrder)}`}
        onClick={() => sorting.onChange({ sort, order: nextOrder })}>
        {label}
        <svg aria-hidden="true" width="12" height="14" viewBox="0 0 12 14" fill="currentColor">
          <path d="M1 6 6 1l5 5Z" opacity={activeOrder === 'asc' ? 1 : 0.45} />
          <path d="m1 8 5 5 5-5Z" opacity={activeOrder === 'desc' ? 1 : 0.45} />
        </svg>
      </button>,
    }
  }
  const columns: TableColumnsType<MatchRow> = [
    { ...header(leagueResults ? 'Date (local)' : 'Local kickoff', 'kickoffAt'), dataIndex: 'kickoffAt', render: (_, row) => {
      const label = row.status === 'TBD' ? 'TBD' : (today ? time : localKickoff).format(new Date(row.kickoffAt))
      const kickoff = row.status === 'TBD' ? label : <time dateTime={row.kickoffAt}>{label}</time>
      return leagueResults ? <Link className="match-detail-link" to={matchPath(row)} state={detailLinkState}
        aria-label={`${label} — Match details: ${row.homeTeam} vs ${row.awayTeam}`}>{kickoff}</Link> : kickoff
    } },
    ...(!leagueResults ? [
      { title: 'League', render: (_: unknown, row: MatchRow) => row.leagueName ?? `League ${row.leagueId}` },
      ...(!today ? [{ title: 'Season', dataIndex: 'season' }] : []),
    ] : []),
    { ...header('Home', 'homeTeam'), render: (_, row) => <span className="team-label"><TeamLogo name={row.homeTeam} url={row.homeLogoUrl} />{row.homeTeam}</span> },
    { ...header('Away', 'awayTeam'), render: (_, row) => <span className="team-label"><TeamLogo name={row.awayTeam} url={row.awayLogoUrl} />{row.awayTeam}</span> },
    { title: 'Score', render: (_, row) => row.homeGoals === null || row.awayGoals === null ? '—' : `${row.homeGoals}–${row.awayGoals}` },
    ...(leagueResults ? [
      { ...header('Venue', 'venueName'), dataIndex: 'venueName', render: (venue?: string | null) => venue?.trim() || 'Unknown venue' },
      { ...header('Home pre-match Elo', 'homeElo'), dataIndex: 'homeElo', align: 'right' as const, render: (elo?: number | null) => elo ?? '—' },
      { ...header('Away pre-match Elo', 'awayElo'), dataIndex: 'awayElo', align: 'right' as const, render: (elo?: number | null) => elo ?? '—' },
    ] : [{ title: 'Status', dataIndex: 'status', render: matchStatus }]),
  ]
  const table = <Table columns={columns} dataSource={rows} rowKey="id" pagination={false} scroll={leagueResults ? undefined : { x: 730 }}
    locale={emptyText === undefined ? undefined : { emptyText }}
    onRow={leagueResults ? (row) => ({
      className: 'match-detail-row',
      // The native link handles keyboard activation, modifiers, and opening a new tab.
      onClick: (event) => {
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
          (event.target instanceof Element && event.target.closest('a, button, input, select, textarea')) ||
          window.getSelection()?.type === 'Range') return
        navigate(matchPath(row), { state: detailLinkState })
      },
    }) : undefined} />
  return leagueResults ? <div className="league-results-scroll" role="region" aria-label="Played match results" tabIndex={0}>{table}</div> : table
}
