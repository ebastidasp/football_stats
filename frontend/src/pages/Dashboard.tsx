import { Notice } from '../components/common/Notice'
import { DataTable, type Column } from '../components/common/DataTable'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { RequestError } from '../components/common/RequestError'
import { ClientPagedRows } from '../components/common/ClientPagedRows'
import { SearchableSelect } from '../components/common/SearchableSelect'
import { useAuth } from '../hooks/useAuth'
import { useSignOutOnUnauthorized } from '../hooks/useSignOutOnUnauthorized'
import { footballService } from '../services/football.service'
import type { OverviewRow } from '../schemas/football'

const statsColumns: Column<OverviewRow>[] = [
  { heading: 'Country', key: 'country', cell: (row) => row.country },
  { heading: 'Clubs', key: 'clubs', align: 'right', cell: (row) => row.clubs },
  { heading: 'Matches', key: 'matches', align: 'right', cell: (row) => row.matches },
  { heading: 'Goals', key: 'goals', align: 'right', cell: (row) => row.goals },
]

export default function Dashboard() {
  const { user, sessionId } = useAuth()
  const [leagueId, setLeagueId] = useState('all')
  const { hash, key, search } = useLocation()
  const [params, setParams] = useSearchParams()

  useEffect(() => {
    if (hash === '#overview' || hash === '#league-stats') document.getElementById(hash.slice(1))?.scrollIntoView()
  }, [hash, key])

  const catalog = useQuery({
    queryKey: ['private', sessionId, 'football', 'league-catalog'],
    queryFn: ({ signal }) => footballService.leagueCatalog({ sessionId, signal }),
    enabled: !!sessionId,
    retry: false,
  })
  const years = [...new Set(catalog.data?.map((row) => row.season))].sort((a, b) => b - a)
  const requested = params.get('season')
  const season = years.find((year) => String(year) === requested) ?? years[0]
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ['private', sessionId, 'football', 'overview', season],
    queryFn: ({ signal }) => footballService.overview({ sessionId, signal }, { season }),
    enabled: !!sessionId && season !== undefined,
    retry: false,
  })
  useSignOutOnUnauthorized(catalog.error, error)

  const rows = data?.rows ?? []
  const selectedLeague = rows.find((row) => String(row.leagueId) === leagueId)
  const visibleRows = selectedLeague ? [selectedLeague] : rows
  const number = new Intl.NumberFormat()
  const isLoading = catalog.isPending || (season !== undefined && isPending)
  const leagueColumns: Column<OverviewRow>[] = [
    { key: 'league', heading: 'League', cell: (row) => <Link className="league-link" to={`/dashboard/leagues/${row.leagueId}?season=${row.season}`} state={{ overview: { search, hash } }}>{row.league}</Link> },
    ...statsColumns,
  ]

  return (
    <>
      <section id="overview" aria-labelledby="dashboard-heading">
        <span className="eyebrow">Overview</span>
        <h1 id="dashboard-heading">Football dashboard</h1>
        <p className="muted">Welcome, {user?.name}. Compare leagues by season and open a league to see its results.</p>
        {data?.sample && <Notice severity="info" title="Sample statistics">These figures are illustrative and do not reflect live results.</Notice>}
        {data && <div className="summary-grid">
          <div><span>Leagues</span><strong>{number.format(rows.length)}</strong></div>
          <div><span>Matches tracked</span><strong>{number.format(rows.reduce((sum, row) => sum + row.matches, 0))}</strong></div>
          <div><span>Goals scored</span><strong>{number.format(rows.reduce((sum, row) => sum + row.goals, 0))}</strong></div>
        </div>}
      </section>
      <section id="league-stats" aria-labelledby="league-heading" className="table-panel">
        <h2 id="league-heading">League stats</h2>
        <div className="download-fields">
          <SearchableSelect<number | ''> label="Season start year" value={season ?? ''} disabled={!years.length} onChange={(value) => {
            setLeagueId('all')
            const next = new URLSearchParams(params)
            next.set('season', String(value))
            setParams(next)
          }} options={years.length ? years.map((year) => ({ value: year, label: String(year) }))
            : [{ value: '', label: catalog.isPending ? 'Loading seasons…' : 'No seasons available' }]} />
          <SearchableSelect label="Filter by league" value={selectedLeague ? leagueId : 'all'} disabled={!rows.length} onChange={setLeagueId}
            options={[{ value: 'all', label: 'All leagues' }, ...rows.map((row) => ({ value: String(row.leagueId), label: row.league }))]} />
        </div>
        {catalog.isError && <RequestError title="Could not load imported seasons" error={catalog.error} retry={() => void catalog.refetch()} />}
        {error && <RequestError title="Could not load league statistics." error={error} retry={() => void refetch()} />}
        {isLoading && <p role="status">Loading league statistics…</p>}
        {!isLoading && !catalog.isError && !error && !rows.length && <p role="status">
          {season === undefined ? 'No league data yet.' : 'No league statistics for this season.'} Go to <Link to="/dashboard/downloads">Downloads</Link> to choose a season and league to import.
        </p>}
        {!error && data && <ClientPagedRows label="League stats pages" rows={visibleRows} resetKey={`${season}-${selectedLeague?.leagueId}`}>
          {(pageRows) => !!pageRows.length && <DataTable columns={leagueColumns} rows={pageRows} rowKey={(row) => `${row.leagueId}-${row.season}`} label="League statistics" minWidth={540} />}
        </ClientPagedRows>}
      </section>
    </>
  )
}
