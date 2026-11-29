import { useMutation, useQuery } from '@tanstack/react-query'
import Button from '@mui/material/Button'
import { useLayoutEffect, useRef, useState } from 'react'
import { RequestError } from '../components/common/RequestError'
import { Notice } from '../components/common/Notice'
import { SearchableSelect } from '../components/common/SearchableSelect'
import { useToast } from '../hooks/useToast'
import { TeamLogo } from '../components/TeamLogo'
import { useAuth } from '../hooks/useAuth'
import { useSignOutOnUnauthorized } from '../hooks/useSignOutOnUnauthorized'
import type { PredictionInput, PredictionResponse } from '../schemas/football'
import { footballService } from '../services/football.service'
import { ApiError, errorMessage, isRequestCancelled } from '../services/http'
import { collectPages } from '../utils/collectPages'
import { localKickoff } from '../utils/matchPresentation'

const grantRequired = 'Live football import access is required. Ask an administrator to grant your account access.'
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumSignificantDigits: 15 })

function PredictionResult({ data: { fixture, prediction } }: { data: PredictionResponse }) {
  if (!fixture) return <p>No upcoming fixture was found for these teams.</p>
  const { homeTeam, awayTeam, kickoffAt, leagueName, season } = fixture
  return <section className="table-panel prediction-fixture" aria-labelledby="prediction-fixture-heading">
    <h2 id="prediction-fixture-heading">Next scheduled fixture</h2>
    <p>{leagueName} · Season {season}</p>
    <p>Local kickoff: <time dateTime={kickoffAt}>{localKickoff.format(new Date(kickoffAt))}</time></p>
    <ul className="prediction-teams">
      <li className="team-label"><TeamLogo name={homeTeam.name} url={homeTeam.logoUrl} /> <strong>{homeTeam.name}</strong> (Home)</li>
      <li className="team-label"><TeamLogo name={awayTeam.name} url={awayTeam.logoUrl} /> <strong>{awayTeam.name}</strong> (Away)</li>
    </ul>
    {!prediction ? <Notice severity="info" title="No provider prediction is available for this fixture." /> : <>
      <h3>Provider estimates</h3>
      <p className="muted">API-Football estimates and advice are not guarantees.</p>
      <div className="summary-grid">
        {([
          ['Home win', prediction.homePercent], ['Draw', prediction.drawPercent], ['Away win', prediction.awayPercent],
        ] as const).map(([label, value]) => <div key={label}>
          <span>{label}</span><strong>{value === null ? 'Not available' : percent.format(value / 100)}</strong>
        </div>)}
      </div>
      {prediction.winner && <p><strong>Favored team:</strong> {prediction.winner.name}{prediction.winner.comment && ` — ${prediction.winner.comment}`}</p>}
      {prediction.advice && <p><strong>Provider advice:</strong> {prediction.advice}</p>}
    </>}
  </section>
}

function PredictionError({ error }: { error: Error }) {
  const status = error instanceof ApiError ? error.status : undefined
  const description = status === 400 ? 'Choose two different imported teams.'
    : status === 403 ? grantRequired
    : status === 404 ? 'A selected team is no longer in the imported catalog. Reload the page for current choices.'
    : status === 502 ? 'The football data provider could not return a usable response.'
    : status === 503 ? 'The prediction service is disabled or busy. Check with an administrator or try again later.'
    : null
  return description ? <Notice severity="error" title="Could not get a prediction">{description}</Notice>
    : <RequestError title="Could not get a prediction" error={error} />
}

function PredictionForm() {
  const { sessionId, signOut } = useAuth()
  const message = useToast()
  const [teamA, setTeamA] = useState<number>()
  const [teamB, setTeamB] = useState<number>()
  const active = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => active.current?.abort(), [sessionId])

  const teams = useQuery({
    queryKey: ['private', sessionId, 'football', 'team-options'],
    queryFn: ({ signal }) => collectPages((page) => footballService.teams({ sessionId, signal }, page)),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  // This GET is an action, not a read to refresh on invalidation or reconnect.
  const result = useMutation({
    mutationFn: ({ input, signal }: { input: PredictionInput; signal: AbortSignal }) =>
      footballService.predictions({ sessionId, signal }, input),
    retry: false,
    networkMode: 'always',
    gcTime: 0,
  })
  useSignOutOnUnauthorized(teams.error)

  const choices = (teams.data ?? []).toSorted((a, b) => a.name.localeCompare(b.name)
    || (a.country ?? '').localeCompare(b.country ?? '') || a.id - b.id)
  const ready = teams.isSuccess && choices.length >= 2
  const loading = result.isPending
  const canSubmit = ready && choices.some(({ id }) => id === teamA) && choices.some(({ id }) => id === teamB)
    && teamA !== teamB && !loading

  async function submitPrediction() {
    if (!canSubmit || !sessionId || active.current || teamA === undefined || teamB === undefined) return
    const controller = new AbortController()
    active.current = controller
    try {
      const data = await result.mutateAsync({
        input: { teamA: Math.min(teamA, teamB), teamB: Math.max(teamA, teamB) },
        signal: controller.signal,
      })
      if (!controller.signal.aborted) void message.success(data.message ?? 'Prediction lookup completed.')
    } catch (error) {
      if (isRequestCancelled(error, controller.signal)) return
      void message.error(errorMessage(error))
      if (error instanceof ApiError && error.status === 401) signOut()
    } finally {
      if (active.current === controller) active.current = null
    }
  }

  return <>
    {teams.isPending && <p role="status">Loading imported teams…</p>}
    {teams.isError && <RequestError title="Could not load imported teams" error={teams.error} retry={() => void teams.refetch()} />}
    {teams.isSuccess && !ready && <p role="status">{choices.length ? 'Import at least two teams to get a prediction.' : 'No imported teams are available.'}</p>}
    {ready && <form onSubmit={(event) => {
      event.preventDefault()
      void submitPrediction()
    }}>
      <div className="download-fields">
        {([
          ['prediction-team-a', 'First team', teamA, teamB, setTeamA],
          ['prediction-team-b', 'Second team', teamB, teamA, setTeamB],
        ] as const).map(([id, label, selected, other, setTeam]) => {
          const select = (value: number | undefined) => {
            if (value === selected) return
            active.current?.abort()
            active.current = null
            result.reset()
            setTeam(value)
          }
          return <SearchableSelect<number>
          key={id}
          id={id}
          label={label}
          value={selected ?? null}
          placeholder="Search by name or country"
          noOptionsText="No matching teams"
          options={choices.map(({ id: value, name, country }) => ({
            value,
            label: country ? `${name} — ${country}` : name,
            searchText: `${name} ${country ?? ''}`.toLocaleLowerCase(),
            disabled: value === other,
          }))}
          onChange={select}
          onClear={() => select(undefined)}
        />})}
      </div>
      <Button variant="contained" type="submit" disabled={!canSubmit}>Get prediction</Button>
    </form>}
    <div className="prediction-feedback" aria-live="polite">
      {loading && <p>Looking up the next scheduled fixture and its prediction…</p>}
      {result.isError && !isRequestCancelled(result.error) && <PredictionError error={result.error} />}
      {result.isSuccess && <PredictionResult data={result.data} />}
    </div>
  </>
}

export default function Predictions() {
  const { user, sessionId } = useAuth()
  return <>
    <span className="eyebrow">Match outlook</span>
    <h1>Predictions</h1>
    <p className="muted">Select two imported teams to look up their next scheduled match against each other. Predictions are not available for hypothetical matches.</p>
    {user?.canImportFootball || user?.role === 'admin' ? <PredictionForm key={sessionId} />
      : <Notice severity="info" title="Predictions need live access">{grantRequired}</Notice>}
  </>
}
