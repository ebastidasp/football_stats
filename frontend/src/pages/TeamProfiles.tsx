import { useQuery } from '@tanstack/react-query'
import { Notice } from '../components/common/Notice'
import { useSearchParams } from 'react-router-dom'
import { MatchResults } from '../components/MatchResults'
import { ClientPagedRows } from '../components/common/ClientPagedRows'
import { RequestError } from '../components/common/RequestError'
import { SearchableSelect } from '../components/common/SearchableSelect'
import { TeamLogo } from '../components/TeamLogo'
import { teamHistoryLimit } from '../constants/teamHistory'
import { useAuth } from '../hooks/useAuth'
import { useSignOutOnUnauthorized } from '../hooks/useSignOutOnUnauthorized'
import { footballService } from '../services/football.service'
import { collectPages } from '../utils/collectPages'
import { parsePositiveId } from '../utils/parsePositiveId'

const number = new Intl.NumberFormat()
const average = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const formatAverage = (value: number | null) => value === null ? '—' : average.format(value)

export default function TeamProfiles() {
  const { sessionId } = useAuth()
  const [params, setParams] = useSearchParams()
  const requested = params.get('teamId')
  const teamId = parsePositiveId(requested)
  const requestedCountry = params.get('country')?.trim() ?? ''
  const teams = useQuery({
    queryKey: ['private', sessionId, 'football', 'team-options'],
    queryFn: ({ signal }) => collectPages((page) => footballService.teams({ sessionId, signal }, page)),
    retry: false,
  })
  const profile = useQuery({
    queryKey: ['private', sessionId, 'football', 'team-profile', teamId],
    queryFn: ({ signal }) => footballService.teamProfile({ sessionId, signal }, teamId!),
    enabled: !!teamId,
    retry: false,
  })
  useSignOutOnUnauthorized(teams.error, profile.error)
  const allChoices = (teams.data ?? [])
    .map((team) => ({ ...team, country: team.country?.trim() ?? '' }))
    .sort((left, right) => left.name.localeCompare(right.name))
  const countries = [...new Set(allChoices.map((team) => team.country).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right))
  const selectedTeam = allChoices.find((team) => team.id === teamId)
  // An explicit team link wins over an incompatible or stale country filter.
  // IDs absent from the options still go through the profile query (including 404s).
  const country = countries.includes(requestedCountry) && (!selectedTeam || selectedTeam.country === requestedCountry)
    ? requestedCountry : ''
  const choices = country ? allChoices.filter((team) => team.country === country) : allChoices
  const data = profile.data

  function updateSelection(nextCountry: string, nextTeam: string) {
    const next = new URLSearchParams(params)
    if (nextCountry) next.set('country', nextCountry)
    else next.delete('country')
    if (nextTeam) next.set('teamId', nextTeam)
    else next.delete('teamId')
    setParams(next)
  }

  return <>
    <span className="eyebrow">Club results</span>
    <h1>Team Profiles</h1>
    <p className="muted">Explore saved team statistics and recent completed games.</p>
    <div className="download-fields">
      <SearchableSelect label="Country" value={country} disabled={!countries.length} onChange={(nextCountry) => {
        const keepTeam = teamId && (!nextCountry || selectedTeam?.country === nextCountry)
        updateSelection(nextCountry, keepTeam ? String(teamId) : '')
      }} options={[{ value: '', label: 'All countries' }, ...countries.map((name) => ({ value: name, label: name }))]} />
      <SearchableSelect label="Team" value={teamId ? String(teamId) : ''} disabled={!choices.length} onChange={(value) => updateSelection(country, value)}
        options={[
          { value: '', label: 'Select a team' },
          ...(teamId && !selectedTeam ? [{ value: String(teamId), label: data?.team.name ?? `Team ${teamId}`, disabled: true }] : []),
          ...choices.map((row) => ({ value: String(row.id), label: row.country ? `${row.name} — ${row.country}` : row.name })),
        ]} />
    </div>
    {teams.isPending && <p role="status">Loading team choices…</p>}
    {teams.isError && <RequestError title="Could not load team choices" error={teams.error} retry={() => void teams.refetch()} />}
    {teams.isSuccess && !allChoices.length && <p role="status">No imported teams are available.</p>}
    {requested !== null && !teamId && <Notice severity="error" title="Invalid team ID.">Choose a team from the list.</Notice>}
    {teamId && (profile.isPending ? <p role="status">Loading team profile…</p> : profile.isError
      ? <RequestError title="Could not load team profile" error={profile.error} retry={() => void profile.refetch()} />
      : data && <>
        <section className="table-panel" aria-labelledby="team-heading">
          <h2 id="team-heading" className="team-label"><TeamLogo name={data.team.name} url={data.team.logoUrl} />{data.team.name}</h2>
          <p className="muted">{data.team.country ? `${data.team.country} · ` : ''}Saved Elo: {number.format(data.team.elo)}</p>
          <p className="muted">Games played and goal averages use all saved completed games with scores.</p>
          <div className="summary-grid">
            <div><span>Games played</span><strong>{number.format(data.played)}</strong></div>
            <div><span>Average goals for</span><strong>{formatAverage(data.avgGoalsFor)}</strong></div>
            <div><span>Average goals against</span><strong>{formatAverage(data.avgGoalsAgainst)}</strong></div>
          </div>
        </section>
        <p className="muted">History source: {data.historySource === 'provider' ? 'Live from API-Football' : 'Saved data'}.</p>
        <p className="muted">Up to {teamHistoryLimit} completed games with scores are shown newest first. The home and away lists split those same games.</p>
        {([
          { key: 'recent', heading: `Last ${teamHistoryLimit} games overall`, empty: data.historySource === 'provider'
            ? 'API-Football returned no completed games with scores for this team.'
            : 'No completed games with scores are saved for this team.' },
          { key: 'home', heading: `Home games from the last ${teamHistoryLimit}`, empty: 'No home games in the recent history shown above.' },
          { key: 'away', heading: `Away games from the last ${teamHistoryLimit}`, empty: 'No away games in the recent history shown above.' },
        ] as const).map(({ key, heading, empty }) => <section className="table-panel" key={key} aria-labelledby={`${key}-results`}>
          <h2 id={`${key}-results`}>{heading}</h2>
          <ClientPagedRows label={`${heading} pages`} rows={data[key]} resetKey={teamId}>
            {(pageRows) => <MatchResults rows={pageRows} empty={empty} />}
          </ClientPagedRows>
        </section>)}
      </>)}
  </>
}
