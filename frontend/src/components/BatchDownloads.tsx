import Button from '@mui/material/Button'
import { Notice } from './common/Notice'
import { useToast } from '../hooks/useToast'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DownloadInput, LeagueRow } from '../schemas/football'
import { footballService } from '../services/football.service'
import { ApiError, errorMessage, isRequestCancelled } from '../services/http'
import { saveDownload } from '../utils/saveDownload'
import BatchLeaguePicker, { type BatchLeague } from './BatchLeaguePicker'
import DownloadDatasetField from './DownloadDatasetField'
import { SearchableSelect } from './common/SearchableSelect'

const liveChunkSize = 10
type Dataset = DownloadInput['dataset']
type Source = DownloadInput['source']
type Pair = { league: BatchLeague; season: number }
type CsvFile = Awaited<ReturnType<typeof footballService.download>>
type Batch = {
  pairs: Pair[]
  country: string
  cursor: number
  source: Source
  dataset: Dataset
  files: CsvFile[]
  failures: { pair: Pair; message: string }[]
  cancelled: number
  phase: 'running' | 'paused' | 'finished'
  reason?: string
}

const describePair = ({ league, season }: Pair) => `${league.name} — ${league.country} (#${league.id}), ${season}`

function stopReason(cause: unknown, source: Source) {
  const status = cause instanceof ApiError ? cause.status : undefined
  if (status === 429) return 'Stopped because the service is rate limited. Check quota before starting another batch.'
  if (status === 503) return 'Stopped because the service is unavailable or busy.'
  if (source !== 'provider') return undefined
  if (status === 403) return 'Stopped because live import access was denied. Saved exports are still available.'
  if (status !== undefined && status < 300) return 'Stopped because the server did not return a valid CSV attachment.'
  // The API does not distinguish missing coverage from quota or other upstream failures on 502.
  if (status === undefined || status >= 500) return 'Stopped after a provider or network failure. Check coverage, availability, and quota before starting another live batch.'
}

export default function BatchDownloads({ sessionId, country, leagues, seasons, selectedLeagueIds, onSelectedLeagueIdsChange, catalogRows, providerOptions, dataset, onDatasetChange,
  onBusyChange, onUnauthorized, onLiveFinished, onGrantDenied }: {
  sessionId: string
  country: string
  leagues: BatchLeague[]
  seasons: number[]
  selectedLeagueIds: Set<number>
  onSelectedLeagueIdsChange: (ids: Set<number>) => void
  catalogRows?: LeagueRow[]
  providerOptions?: { canImport: boolean; leagues: BatchLeague[]; seasons: number[] }
  dataset: Dataset
  onDatasetChange: (dataset: Dataset) => void
  onBusyChange: (busy: boolean) => void
  onUnauthorized: () => void
  onLiveFinished: () => void
  onGrantDenied: () => void
}) {
  const message = useToast()
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [all, setAll] = useState(false)
  const [batch, setBatch] = useState<Batch | null>(null)
  const [progress, setProgress] = useState({ ready: 0, failed: 0 })
  const [packing, setPacking] = useState(false)
  const [archiveError, setArchiveError] = useState('')
  const active = useRef<AbortController | null>(null)
  const continued = useRef(new WeakSet<Batch>())
  const mounted = useRef(false)

  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      active.current?.abort()
    }
  }, [sessionId])

  const canImport = providerOptions?.canImport === true
  const first = Number(start)
  const last = Number(end)
  const hasBounds = seasons.includes(first) && seasons.includes(last)
  const validRange = hasBounds && first <= last
  const selectedLeagues = useMemo(() => all ? leagues : leagues.filter(({ id }) => selectedLeagueIds.has(id)), [all, leagues, selectedLeagueIds])
  const savedPairs = useMemo(() => {
    const pairs = new Map<string, Pair>()
    if (validRange && catalogRows) {
      const ids = new Set(selectedLeagues.map(({ id }) => id))
      for (const row of catalogRows) {
        if (ids.has(row.id) && row.season >= first && row.season <= last) {
          pairs.set(`${row.id}:${row.season}`, { league: row, season: row.season })
        }
      }
    }
    return pairs
  }, [catalogRows, first, last, selectedLeagues, validRange])
  const { liveLeagues, liveYears } = useMemo(() => {
    if (!validRange || !providerOptions?.canImport) return { liveLeagues: [], liveYears: [] }
    const providerIds = new Set(providerOptions.leagues.map(({ id }) => id))
    const liveLeagues = selectedLeagues.filter(({ id }) => providerIds.has(id))
    const liveYears = [...new Set(providerOptions.seasons.filter((year) => year >= first && year <= last))].sort((a, b) => a - b)
    return { liveLeagues, liveYears }
  }, [first, last, providerOptions, selectedLeagues, validRange])
  const liveCount = liveLeagues.length * liveYears.length
  const running = batch?.phase === 'running'
  const paused = batch?.phase === 'paused'
  const locked = running || paused || packing
  const remaining = batch ? batch.pairs.length - batch.cursor : 0

  async function run(initial: Batch) {
    if (active.current || packing || (initial.source === 'provider' && !canImport)) return
    // A paused snapshot can be consumed only once, even before React commits the next phase.
    if (initial.phase === 'paused') {
      if (continued.current.has(initial)) return
      continued.current.add(initial)
    }
    const controller = new AbortController()
    active.current = controller
    onBusyChange(true)
    setArchiveError('')
    let current: Batch = { ...initial, phase: 'running' }
    const files = [...current.files]
    const failures = [...current.failures]
    setProgress({ ready: files.length, failed: failures.length })
    const stopAt = initial.source === 'provider' ? Math.min(initial.cursor + liveChunkSize, initial.pairs.length) : initial.pairs.length
    let unauthorized = false
    try {
      while (current.cursor < stopAt && !controller.signal.aborted) {
        const pair = current.pairs[current.cursor]
        current = { ...current, cursor: current.cursor + 1 }
        setBatch(current)
        try {
          const file = await footballService.download({ sessionId, signal: controller.signal }, {
            leagueId: pair.league.id, season: pair.season, dataset: initial.dataset, source: initial.source,
          })
          if (controller.signal.aborted) throw controller.signal.reason
          // The API already validates the attachment name. Prefix with the unique pair key.
          files.push({ ...file, filename: `${pair.league.id}-${pair.season}-${file.filename.slice(0, -4).slice(0, 200)}.csv` })
        } catch (cause) {
          if (isRequestCancelled(cause, controller.signal)) {
            controller.abort()
            current = { ...current, cancelled: 1 }
            break
          }
          if (cause instanceof ApiError && cause.status === 401) {
            unauthorized = true
            void message.error(cause.message)
            onUnauthorized()
            return
          }
          failures.push({ pair, message: errorMessage(cause) })
          const reason = stopReason(cause, initial.source)
          if (reason) {
            current = { ...current, reason }
            if (cause instanceof ApiError && cause.status === 403) onGrantDenied()
            break
          }
        }
        // While running, render only counters; publish the accumulated files at a pause or stop.
        setProgress({ ready: files.length, failed: failures.length })
      }
    } finally {
      active.current = null
      if (mounted.current && !unauthorized) {
        const cancelled = controller.signal.aborted
        const reason = cancelled ? 'Batch cancelled. An import already received by the server may still finish.' : current.reason
        const phase = !cancelled && !reason && current.cursor < current.pairs.length ? 'paused' : 'finished'
        setBatch({ ...current, files, failures, phase, reason })
        onBusyChange(phase === 'paused')
        if (!cancelled) {
          const failure = failures[initial.failures.length]
           // One representative response per start/continue; the inline results retain per-pair detail.
           if (failure) void message.error(failure.message)
           else if (files.length > initial.files.length) {
             const detail = files.find((file, index) => index >= initial.files.length && file.message)?.message
             void message.success(detail ?? 'CSV files ready.')
           }
        }
        if (initial.source === 'provider') onLiveFinished()
      }
    }
  }

  function startBatch(source: Source) {
    if (locked || !validRange) return
    const pairs = source === 'saved' ? [...savedPairs.values()] : liveLeagues.flatMap((league) => liveYears.map((season) => ({ league, season })))
    if (pairs.length) void run({ pairs, country, source, dataset, cursor: 0, files: [], failures: [], cancelled: 0, phase: 'running' })
  }

  async function downloadZip() {
    if (!batch?.files.length || active.current || running || packing) return
    const controller = new AbortController()
    active.current = controller
    setPacking(true)
    onBusyChange(true)
    setArchiveError('')
    try {
      const { createDownloadZip } = await import('../utils/createDownloadZip')
      const blob = await createDownloadZip(batch.files, controller.signal)
      if (mounted.current && !controller.signal.aborted) {
        saveDownload({ blob, filename: `football-${batch.source === 'provider' ? 'live' : 'saved'}-${batch.dataset}.zip` })
      }
    } catch (cause) {
      if (mounted.current && !controller.signal.aborted) {
        setArchiveError(cause instanceof Error ? cause.message : 'Could not build the ZIP. Try again.')
      }
    } finally {
      active.current = null
      if (mounted.current) {
        setPacking(false)
        onBusyChange(paused)
      }
    }
  }

  return <div className="batch-export">
    <p className="muted" id="batch-range-help">Both season start years are included. For one season, choose the same year twice.</p>
    <div className="download-fields">
      {([{ label: 'Start season', value: start, set: setStart }, { label: 'End season', value: end, set: setEnd }]).map(({ label, value, set }) =>
        <SearchableSelect key={label} label={label} describedBy="batch-range-help" invalid={hasBounds && !validRange}
          value={seasons.includes(Number(value)) ? value : ''} disabled={locked || !seasons.length} onChange={set}
          options={[{ value: '', label: 'Select a start year' }, ...seasons.map((year) => ({ value: String(year), label: String(year) }))]} />)}
      <DownloadDatasetField dataset={dataset} disabled={locked} onChange={onDatasetChange} />
    </div>
    {hasBounds && !validRange && <Notice severity="error" title="End season must be the same as or later than start season." />}
    <BatchLeaguePicker key={country} country={country} leagues={leagues} all={all} onAllChange={setAll} selected={selectedLeagueIds} disabled={locked}
      onToggle={(id) => {
        const next = new Set(selectedLeagueIds)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        onSelectedLeagueIdsChange(next)
      }} />
    <div className="batch-sources">
      <p role="status" className="muted">{validRange && selectedLeagues.length && catalogRows
        ? savedPairs.size ? `${savedPairs.size} saved league-season pairs will be requested. Unsaved pairs are not requested.` : 'No saved pairs match this selection.'
        : 'Saved export uses only imported pairs. Choose a range and leagues once the saved catalog is loaded.'}</p>
      <Button variant="contained" disabled={locked || !savedPairs.size} onClick={() => startBatch('saved')}>Prepare saved ZIP</Button>
      {canImport ? <>
        <Notice severity="warning" title={`${liveCount} eligible live league-season pairs`}>{
          `Only provider-listed leagues and supported years in the selection are included. Live imports refresh and save data, including already imported pairs. Coverage varies and each pair can use several provider requests. Check your quota before starting. Requests run one at a time, up to ${liveChunkSize} pairs per chunk; you decide whether to continue.`}</Notice>
        <Button color="error" disabled={locked || !liveCount} onClick={() => startBatch('provider')}>Start live imports ({Math.min(liveChunkSize, liveCount)} pairs)</Button>
      </> : <p className="muted">Live batch export is unavailable unless the server confirms live import access.</p>}
    </div>
    {batch && <section className="batch-result" aria-labelledby="batch-result-title">
      <h3 id="batch-result-title">{batch.source === 'saved' ? 'Saved' : 'Live'} batch results ({batch.dataset})</h3>
      <p className="muted">Country scope: {batch.country || 'All countries'}</p>
      <p role="status" className="muted">
        {running ? `Requesting ${batch.cursor} of ${batch.pairs.length}: ${describePair(batch.pairs[batch.cursor - 1])}. ` : ''}
        {running ? progress.ready : batch.files.length} ready, {running ? progress.failed : batch.failures.length} failed, {batch.cancelled} cancelled, {remaining} {batch.phase === 'finished' ? 'skipped' : 'not yet requested'} (of {batch.pairs.length}).
        {paused && ' Paused between live chunks.'}
      </p>
      {batch.reason && <Notice severity="warning" title={batch.reason} />}
      {batch.failures.length > 0 && !running && <details>
        <summary>Failed pairs ({batch.failures.length})</summary>
        <ul>{batch.failures.map(({ pair, message }) => <li key={`${pair.league.id}:${pair.season}`}>{describePair(pair)}: {message}</li>)}</ul>
      </details>}
      <div className="download-actions">
        {running && <Button onClick={() => active.current?.abort()}>Cancel batch</Button>}
        {paused && <>
          <Button color="error" disabled={!canImport || packing} onClick={() => void run(batch)}>Continue live imports ({Math.min(liveChunkSize, remaining)} pairs)</Button>
          <Button disabled={packing} onClick={() => {
            setBatch({ ...batch, phase: 'finished', reason: 'Batch ended before the remaining pairs were requested.' })
            onBusyChange(false)
          }}>End batch</Button>
        </>}
        {!running && batch.files.length > 0 && <Button variant="contained" loading={packing} onClick={() => void downloadZip()}>Download ZIP ({batch.files.length} files)</Button>}
      </div>
      {archiveError && <Notice severity="error" title="Could not create the ZIP">{archiveError}</Notice>}
      {!running && batch.files.length > 0 && <p className="muted">Download the successful files before starting a new batch or leaving this page.</p>}
    </section>}
  </div>
}
