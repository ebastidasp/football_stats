import DownloadOutlined from '@mui/icons-material/DownloadOutlined'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import { Notice } from '../components/common/Notice'
import { useToast } from '../hooks/useToast'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import BatchDownloads from '../components/BatchDownloads'
import DownloadDatasetField from '../components/DownloadDatasetField'
import { SearchableSelect } from '../components/common/SearchableSelect'
import { useAuth } from '../hooks/useAuth'
import { saveDownload } from '../utils/saveDownload'
import { footballService } from '../services/football.service'
import { ApiError, errorMessage, isRequestCancelled } from '../services/http'
import { useMockApi } from '../config/env'
import type { DownloadInput } from '../schemas/football'

export default function Downloads() {
  const { user, sessionId, signOut } = useAuth()
  const message = useToast()
  const queryClient = useQueryClient()
  const footballKey = ['private', sessionId, 'football']
  const [country, setCountry] = useState('')
  const [leagueId, setLeagueId] = useState('')
  const [batchLeagueIds, setBatchLeagueIds] = useState(new Set<number>())
  const [season, setSeason] = useState('')
  const [dataset, setDataset] = useState<DownloadInput['dataset']>('matches')
  const [mode, setMode] = useState<'single' | 'batch'>('single')
  const [batchBusy, setBatchBusy] = useState(false)
  const [pendingSource, setPendingSource] = useState<DownloadInput['source'] | null>(null)
  const [error, setError] = useState('')
  const [downloadStarted, setDownloadStarted] = useState(false)
  const active = useRef<AbortController | null>(null)

  const catalog = useQuery({
    queryKey: [...footballKey, 'league-catalog'],
    queryFn: ({ signal }) => footballService.leagueCatalog({ sessionId, signal }),
    enabled: !!sessionId,
    retry: false,
  })
  const options = useQuery({
    queryKey: ['private', sessionId, 'football-import-options'],
    queryFn: ({ signal }) => footballService.importOptions({ sessionId, signal }),
    enabled: !!sessionId,
    retry: false,
  })

  useLayoutEffect(() => () => active.current?.abort(), [sessionId])
  useEffect(() => {
    if ([catalog.error, options.error].some((cause) => cause instanceof ApiError && cause.status === 401)) signOut()
  }, [catalog.error, options.error, signOut])

  const catalogRows = catalog.data ?? []
  const leagues = [...new Map([...(options.data?.leagues ?? []), ...catalogRows].map((row) => [row.id, row])).values()]
    .map(({ id, name, country }) => ({ id, name, country: country.trim() }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.country.localeCompare(b.country))
  const countries = [...new Set(leagues.map((league) => league.country).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const scopedLeagues = country ? leagues.filter((league) => league.country === country) : leagues
  const seasons = [...new Set([...(options.data?.seasons ?? []), ...catalogRows.map((row) => row.season)])].sort((a, b) => b - a)
  const selectedLeague = scopedLeagues.find((row) => String(row.id) === leagueId)
  const selected = season ? selectedLeague : undefined
  const year = Number(season)
  const saved = catalogRows.find((row) => row.id === selected?.id && row.season === year)
  const supported = !!options.data?.leagues.some((row) => row.id === selected?.id) && options.data.seasons.includes(year)
  const canImport = options.isSuccess && options.data.canImport
  const source: DownloadInput['source'] | null = options.isSuccess && supported && (canImport || (!saved && !catalog.isPending))
    ? 'provider'
    : saved && !options.isPending ? 'saved' : null
  const downloading = pendingSource !== null
  const scopeLocked = downloading || batchBusy
  const choicesPending = catalog.isPending || options.isPending
  let pairStatus = 'Select a season start year and league to see how the CSV will be prepared.'
  if (selected) {
    if (source === 'provider') pairStatus = saved
      ? 'Already imported. Download CSV will refresh this league and season from the provider.'
      : canImport
        ? 'Download CSV will fetch and save this league and season from the provider.'
        : user?.canImportFootball
          ? 'Provider imports are currently unavailable on this server. Select Download CSV to see what needs to be fixed.'
          : 'Your account does not have live import access. Ask an administrator to grant access, or choose an already imported pair.'
    else if (source === 'saved') pairStatus = 'Already imported. Download CSV will use saved data.'
    else if (options.isPending) pairStatus = 'Checking import options…'
    else if (catalog.isPending || catalog.isFetching) pairStatus = 'Checking whether this league and season are already imported…'
    else if (catalog.isError) pairStatus = 'Could not check whether this league and season are imported. Retry loading the league catalog.'
    else if (options.isError) pairStatus = 'Not imported. Retry loading import options or choose an already imported pair.'
    else pairStatus = 'This pair is not imported and is not supported for import. Choose another league or season.'
  } else if (country && !scopedLeagues.length && !choicesPending) {
    pairStatus = 'No leagues available for this country. Choose another country or All countries.'
  } else if (catalog.isSuccess && !catalogRows.length && !options.isPending) {
    pairStatus = options.isSuccess && scopedLeagues.length && seasons.length
      ? canImport
        ? 'No league data is saved yet. Select a season and league to fetch and save their data.'
        : 'No league data is saved yet. Select a supported season and league, then select Download CSV to check why provider imports are unavailable.'
      : 'No league data is saved yet and provider imports are unavailable. Ask your administrator to enable imports or save a league and season.'
  }

  async function download(requestedSource: DownloadInput['source'] | null = source) {
    if (!selected || !requestedSource || !sessionId || active.current) return
    const controller = new AbortController()
    active.current = controller
    setPendingSource(requestedSource)
    clearFeedback()
    try {
      const file = await footballService.download({ sessionId, signal: controller.signal }, { leagueId: selected.id, season: year, dataset, source: requestedSource })
      if (controller.signal.aborted) return
      if (requestedSource === 'provider') void queryClient.invalidateQueries({ queryKey: footballKey })
      saveDownload(file)
      setDownloadStarted(true)
      void message.success(file.message ?? 'Download started.')
    } catch (cause) {
      if (isRequestCancelled(cause, controller.signal)) return
      const detail = errorMessage(cause)
      void message.error(detail)
      if (cause instanceof ApiError && cause.status === 401) signOut()
      else {
        let action = 'Try Download CSV again.'
        if (requestedSource === 'provider' && cause instanceof ApiError) {
          if (cause.status === 403) {
            setError('Your account is not allowed to import football data. Ask an administrator to grant your account live import access. You can still download saved CSVs for already imported pairs.')
            void options.refetch()
            return
          } else if (cause.status === 503) {
            action = 'If imports are busy, wait and retry. If the provider is not configured, ask your administrator to check API_FOOTBALL_KEY on the server. You can also choose an already imported pair.'
          }
        }
        setError(`${detail} ${action}`)
      }
    } finally {
      active.current = null
      if (!controller.signal.aborted) setPendingSource(null)
    }
  }

  function clearFeedback() {
    setError('')
    setDownloadStarted(false)
  }

  function changeCountry(value: string) {
    if (scopeLocked || choicesPending) return
    if (value) {
      const ids = new Set(leagues.filter((league) => league.country === value).map((league) => league.id))
      setLeagueId((previous) => ids.has(Number(previous)) ? previous : '')
      setBatchLeagueIds((previous) => new Set([...previous].filter((id) => ids.has(id))))
    }
    setCountry(value)
    clearFeedback()
  }

  return (
    <>
      <span className="eyebrow">Data exports</span>
      <h1>Download league data</h1>
      <p className="muted">Choose a season start year, league, and data type. Live imports fetch and save fresh data before downloading; provider coverage varies by league and season. You can also download data that’s already saved. Team exports include current Elo ratings.</p>
      {useMockApi && <Notice severity="info" title="Sample data">Downloads in demo mode contain illustrative data.</Notice>}
      <section className="table-panel" aria-labelledby="export-options">
        <h2 id="export-options">Export options</h2>
        {choicesPending && <div role="status"><CircularProgress size={16} aria-hidden="true" /> Loading league and season choices…</div>}
        {catalog.isError && <p>Could not load the league catalog. <Button size="small" loading={catalog.isFetching} onClick={() => void catalog.refetch()}>Retry league catalog</Button></p>}
        {options.isError && <p>Could not load import options. Already imported data can still be downloaded. <Button size="small" loading={options.isFetching} onClick={() => void options.refetch()}>Retry import options</Button></p>}
        <div className="download-fields">
          <SearchableSelect<'single' | 'batch'> label="Export mode" value={mode} disabled={scopeLocked} onChange={setMode}
            options={[{ value: 'single', label: 'Single league' }, { value: 'batch', label: 'Batch export' }]} />
          <SearchableSelect label="Country" value={country} disabled={scopeLocked || choicesPending || (!countries.length && !country)} onChange={changeCountry}
            options={[
              { value: '', label: 'All countries' },
              ...(country && !countries.includes(country) ? [{ value: country, label: `${country} (unavailable)` }] : []),
              ...countries.map((name) => ({ value: name, label: name })),
            ]} />
        </div>
        {sessionId && <div hidden={mode !== 'batch'}>
          <BatchDownloads key={sessionId} sessionId={sessionId} country={country} leagues={scopedLeagues} seasons={seasons} dataset={dataset}
            selectedLeagueIds={batchLeagueIds} onSelectedLeagueIdsChange={setBatchLeagueIds}
            catalogRows={catalog.isSuccess ? catalogRows : undefined}
            providerOptions={options.isSuccess && !options.isFetching ? options.data : undefined}
            onDatasetChange={(value) => { setDataset(value); clearFeedback() }} onBusyChange={setBatchBusy}
            onUnauthorized={signOut} onLiveFinished={() => void queryClient.invalidateQueries({ queryKey: footballKey })}
            onGrantDenied={() => void options.refetch()}
          />
        </div>}
        <form hidden={mode !== 'single'} onSubmit={(event) => { event.preventDefault(); void download() }}>
          <div className="download-fields">
            <SearchableSelect label="Season start year" value={seasons.includes(year) ? season : ''} disabled={!seasons.length || downloading}
              onChange={(value) => { setSeason(value); clearFeedback() }}
              options={[{ value: '', label: 'Select a start year' }, ...seasons.map((year) => ({ value: String(year), label: String(year) }))]} />
            <SearchableSelect label="League" value={selectedLeague ? leagueId : ''} disabled={!scopedLeagues.length || downloading}
              onChange={(value) => { setLeagueId(value); clearFeedback() }}
              options={[{ value: '', label: 'Select a league' }, ...scopedLeagues.map((league) => ({
                value: String(league.id), label: league.country ? `${league.name} — ${league.country}` : league.name,
              }))]} />
            <DownloadDatasetField dataset={dataset} disabled={downloading} onChange={(value) => { setDataset(value); clearFeedback() }} />
          </div>
          <p id="download-pair-status" className="muted" role="status" hidden={!pairStatus || downloading}>{pairStatus}</p>
          <div className="download-actions">
            <Button variant="contained" type="submit" aria-describedby={!downloading ? 'download-pair-status' : undefined} startIcon={<DownloadOutlined />} disabled={!source || downloading} loading={pendingSource !== null && pendingSource === source}>Download CSV</Button>
            {saved && source !== 'saved' && <Button disabled={downloading} onClick={() => void download('saved')}>Download saved CSV</Button>}
          </div>
          {pendingSource && <p className="download-status muted" role="status">{pendingSource === 'provider' ? (canImport ? 'Fetching and saving provider data…' : 'Checking provider import availability…') : 'Preparing saved CSV…'}</p>}
          {downloadStarted && <p className="download-status muted" role="status">Download started.</p>}
          {error && <Notice severity="error" title="Download failed">{error}</Notice>}
        </form>
      </section>
    </>
  )
}
