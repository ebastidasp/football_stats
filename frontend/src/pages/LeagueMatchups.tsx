import { useQuery } from '@tanstack/react-query'
import Button from '@mui/material/Button'
import { Notice } from '../components/common/Notice'
import { useEffect } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { MatchTable } from '../components/MatchTable'
import { TablePagination } from '../components/common/TablePagination'
import { RequestError } from '../components/common/RequestError'
import { SearchableSelect } from '../components/common/SearchableSelect'
import { defaultPageSize, maxPageOffset, pageSizes } from '../constants/pagination'
import { useAuth } from '../hooks/useAuth'
import { keepPageMetadata } from '../hooks/useServerPagination'
import { useSignOutOnUnauthorized } from '../hooks/useSignOutOnUnauthorized'
import { defaultMatchOrdering, readMatchOrdering } from '../schemas/football'
import { footballService } from '../services/football.service'
import { collectPages } from '../utils/collectPages'
import { parsePositiveId } from '../utils/parsePositiveId'

function SeasonMatches({ leagueId, season }: { leagueId: number; season: number }) {
  const { sessionId } = useAuth()
  const { state } = useLocation()
  const [params, setParams] = useSearchParams()
  const teamA = parsePositiveId(params.get('teamA'))
  const teamB = parsePositiveId(params.get('teamB'))
  const a = teamA ? String(teamA) : ''
  const b = teamB && teamB !== teamA ? String(teamB) : ''
  const pair = a && b ? [Number(a), Number(b)].sort((left, right) => left - right) : []
  const size = pageSizes.find((value) => String(value) === params.get('size')) ?? defaultPageSize
  const pageLimit = Math.floor(maxPageOffset / size) + 1
  const page = Math.min(parsePositiveId(params.get('page')) ?? 1, pageLimit)
  const offset = (page - 1) * size
  const { sort: requestedSort, order: requestedOrder } = readMatchOrdering(params)
  const sort = requestedSort ?? defaultMatchOrdering.sort
  const order = requestedOrder ?? defaultMatchOrdering.order
  const queryKey = ['private', sessionId, 'football', 'played-matches', leagueId, season, pair, sort, order, size, offset]
  const teams = useQuery({
    queryKey: ['private', sessionId, 'football', 'team-options', leagueId, season],
    queryFn: ({ signal }) => collectPages((page) => footballService.teams({ sessionId, signal }, { leagueId, season, ...page })),
    retry: false,
  })
  const matches = useQuery({
    queryKey,
    placeholderData: keepPageMetadata(queryKey),
    queryFn: ({ signal }) => {
      const filters = { leagueId, season, limit: size, offset, playedOnly: true, sort: requestedSort, order: requestedOrder } as const
      return footballService.matches({ sessionId, signal }, pair.length === 2 ? { ...filters, teamA: pair[0], teamB: pair[1] } : filters)
    },
    retry: false,
  })
  useSignOutOnUnauthorized(teams.error, matches.error)
  const total = matches.isPlaceholderData ? undefined : matches.data?.total
  useEffect(() => {
    const next = new URLSearchParams(params)
    if (!requestedSort) next.delete('sort')
    if (!requestedOrder) next.delete('order')
    const lastPage = total === undefined ? page : Math.max(1, Math.ceil(total / size))
    if (page > lastPage) {
      if (lastPage === 1) next.delete('page')
      else next.set('page', String(lastPage))
    }
    if (next.toString() !== params.toString()) setParams(next, { replace: true, state })
  }, [page, params, requestedOrder, requestedSort, setParams, size, state, total])

  function updateParams(changes: Record<string, string>) {
    const next = new URLSearchParams(params)
    next.set('season', String(season))
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    setParams(next, { replace: true, state })
  }

  const returnParams = new URLSearchParams(params)
  returnParams.set('season', String(season))
  const detailLinkState = { leagueId, leagueSearch: returnParams.toString(), overview: state?.overview }
  const choices = [...(teams.data ?? [])].sort((left, right) => left.name.localeCompare(right.name))
  const loadingRows = matches.isPending || matches.isPlaceholderData
  return <>
    <div className="download-fields">
      {([[a, b, 'teamA'], [b, a, 'teamB']] as const).map(([value, other, key], i) =>
        <SearchableSelect key={key} label={`Team ${i === 0 ? 'A' : 'B'}`} value={choices.some((team) => String(team.id) === value) ? value : ''}
          disabled={choices.length < 2} onChange={(next) => updateParams({ [key]: next, page: '' })}
          options={[{ value: '', label: 'Any team' }, ...choices.map((team) => ({
            value: String(team.id), label: team.name, disabled: String(team.id) === other,
          }))]} />)}
    </div>
    <p className="muted" role="status">{teams.isPending ? 'Loading team choices…' :
      pair.length === 2 ? 'Showing results between the selected teams.' : 'Showing all played games. Select two different teams to filter.'}</p>
    {(a || b) && <Button onClick={() => updateParams({ teamA: '', teamB: '', page: '' })}>Clear team filters</Button>}
    {teams.isError && <RequestError title="Could not load team choices" error={teams.error} retry={() => void teams.refetch()} />}
    {matches.isError
      ? <RequestError title="Could not load played games" error={matches.error} retry={() => void matches.refetch()} />
      : matches.data && <TablePagination page={page} size={size} pageLimit={pageLimit}
        onPageChange={(value) => updateParams({ page: value === 1 ? '' : String(value) })}
        onSizeChange={(value) => updateParams({ size: value === defaultPageSize ? '' : String(value), page: '' })}
        label="Match pages" total={matches.data.total} rowCount={matches.data.rows.length} loading={matches.isPlaceholderData} />}
    {/* Keep the header buttons mounted (and focused) while the next ordered page loads. */}
    <MatchTable rows={loadingRows || matches.isError ? [] : matches.data?.rows ?? []} leagueResults detailLinkState={detailLinkState}
      sorting={{ sort, order, onChange: (next) => updateParams({ ...next, page: '' }) }}
      emptyText={matches.isError ? null : <span role="status">{loadingRows ? 'Loading results…' : 'No completed games with scores match these filters.'}</span>} />
  </>
}

export default function LeagueMatchups() {
  const { sessionId } = useAuth()
  const { leagueId: routeId } = useParams()
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  const leagueId = parsePositiveId(routeId)
  const requested = params.get('season')
  const requestedYear = parsePositiveId(requested)
  const invalidYear = requested !== null && (!requestedYear || requestedYear < 1900 || requestedYear > 9999)
  const catalog = useQuery({
    queryKey: ['private', sessionId, 'football', 'league-seasons', leagueId],
    queryFn: ({ signal }) => footballService.leagueCatalog({ sessionId, signal }, { leagueId }),
    enabled: !!leagueId,
    retry: false,
  })
  useSignOutOnUnauthorized(catalog.error)
  const imported = catalog.data ?? []
  const years = [...new Set(imported.map((row) => row.season))].sort((a, b) => b - a)
  const season = invalidYear ? undefined : requestedYear ?? years[0]
  const hasSeason = season !== undefined && years.includes(season)
  return <>
    <Link to={{ pathname: '/dashboard', search: state?.overview?.search, hash: state?.overview?.hash }}>Back to Overview</Link>
    <h1>{imported[0] ? `${imported[0].name} matchups` : 'League matchups'}</h1>
    {!leagueId ? <Notice severity="error" title="Invalid league ID." /> : catalog.isPending
      ? <p role="status">Loading league seasons…</p> : catalog.isError
        ? <RequestError title="Could not load league seasons" error={catalog.error} retry={() => void catalog.refetch()} />
        : !years.length ? <p role="status">No imported seasons for this league. Check <Link to="/dashboard/downloads">Downloads</Link> for available data.</p>
        : <section className="table-panel" aria-labelledby="played-heading">
          <h2 id="played-heading">Played games</h2>
          <p className="muted">Elo columns show team ratings before kickoff. A dash means no pre-match rating is available. Select a match date or click its row to see details.</p>
          <div className="download-fields">
            <SearchableSelect<number | ''> label="Season" value={hasSeason ? season : ''} onChange={(value) => setParams({ season: String(value) }, { state })}
              options={[
                ...(!hasSeason ? [{ value: '' as const, label: 'Select an imported season', disabled: true }] : []),
                ...years.map((year) => ({ value: year, label: String(year) })),
              ]} />
          </div>
          {!hasSeason ? <Notice severity="warning" title={invalidYear ? 'Invalid season.' : 'This season has not been imported.'}>Choose an imported season above.</Notice>
            : <SeasonMatches key={`${leagueId}-${season}`} leagueId={leagueId} season={season} />}
        </section>}
  </>
}
