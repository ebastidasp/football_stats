import Button from '@mui/material/Button'
import { Notice } from '../components/common/Notice'
import { useEffect, useRef } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { MatchStatistics } from '../components/MatchStatistics'
import { TeamLogo } from '../components/TeamLogo'
import { RequestError } from '../components/common/RequestError'
import { useMatchDetails } from '../hooks/useMatchDetails'
import { knownMatchStatistics } from '../schemas/football'
import { ApiError, isRequestCancelled } from '../services/http'
import { localKickoff, matchStatus } from '../utils/matchPresentation'
import { parsePositiveId } from '../utils/parsePositiveId'

function TeamStats({ side, name, id, logo, elo, shots, corners }: {
  side: 'Home' | 'Away'; name: string; id: number; logo: string | null;
  elo?: number | null; shots: number | null; corners: number | null
}) {
  return <section className="match-card" aria-labelledby={`match-${side}`}>
    <p className="eyebrow">{side}</p>
    <h2 id={`match-${side}`} className="team-label">
      <TeamLogo name={name} url={logo} /><Link to={`/dashboard/teams?teamId=${id}`}>{name}</Link>
    </h2>
    <dl className="match-facts">
      <dt>Pre-match Elo</dt><dd>{elo ?? '—'}</dd>
      <dt>Total shots</dt><dd>{shots ?? '—'}</dd>
      <dt>Corners</dt><dd>{corners ?? '—'}</dd>
    </dl>
  </section>
}

export default function MatchDetails() {
  const { matchId: routeId } = useParams()
  const matchId = parsePositiveId(routeId)
  const { state } = useLocation()
  const heading = useRef<HTMLHeadingElement>(null)
  const { match, statistics, canImportStatistics, importStatistics } = useMatchDetails(matchId)
  useEffect(() => {
    window.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [routeId])

  const data = match.data
  const previousSearch = data && state?.leagueId === data.leagueId && typeof state.leagueSearch === 'string'
    ? new URLSearchParams(state.leagueSearch) : new URLSearchParams()
  const fromLeague = data && previousSearch.get('season') === String(data.season)
  const status = match.error instanceof ApiError ? match.error.status : undefined
  const knownStatistics = data ? knownMatchStatistics(data) : 0
  const statisticsStatus = statistics.isFetching ? 'Checking for missing statistics…'
    : statistics.isError && !isRequestCancelled(statistics.error) ? 'Could not check for missing statistics. Showing saved data.'
      : knownStatistics === 4 ? null
        : knownStatistics > 0 ? 'Some shots and corners data is unavailable.' : 'Shots and corners are unavailable.'
  return <div className="match-details">
    <h1 ref={heading} tabIndex={-1}>Match details</h1>
    {data ? <Link to={{ pathname: `/dashboard/leagues/${data.leagueId}`, search: fromLeague ? previousSearch.toString() : `season=${data.season}` }}
      state={fromLeague ? { overview: state.overview } : undefined}>Back to league results</Link>
      : <Link to="/dashboard">Back to Overview</Link>}
    {!matchId || status === 400 ? <Notice severity="error" title="Invalid match ID." />
      : status === 404 ? <Notice severity="warning" title="Match not found.">No saved fixture has this ID.</Notice>
        : match.isPending ? <p role="status">Loading match details…</p>
          : match.isError ? <RequestError title="Could not load match details" error={match.error} retry={() => void match.refetch()} />
            : data && <>
              <section className="match-card" aria-labelledby="match-fixture-heading">
                <h2 id="match-fixture-heading">{data.homeTeam} vs {data.awayTeam}</h2>
                <p className="match-result"><strong>{data.homeGoals == null || data.awayGoals == null ? 'Score unavailable' : `${data.homeGoals}–${data.awayGoals}`}</strong> · {matchStatus(data.status)}</p>
                <dl className="match-facts">
                  <dt>Competition</dt><dd>{data.leagueName}{data.leagueCountry && ` (${data.leagueCountry})`}</dd>
                  <dt>Season start year</dt><dd>{data.season}</dd>
                  <dt>Round</dt><dd>{data.round || '—'}</dd>
                  <dt>Kickoff (local)</dt><dd>{data.status === 'TBD' ? 'To be confirmed' : <time dateTime={data.kickoffAt}>{localKickoff.format(new Date(data.kickoffAt))}</time>}</dd>
                  <dt>Venue</dt><dd>{[data.venueName, data.venueCity].filter(Boolean).join(', ') || 'Unknown venue'}</dd>
                </dl>
              </section>
              <div className="match-teams">
                <TeamStats side="Home" name={data.homeTeam} id={data.homeTeamId} logo={data.homeLogoUrl}
                  elo={data.homeElo} shots={data.homeShots} corners={data.homeCorners} />
                <TeamStats side="Away" name={data.awayTeam} id={data.awayTeamId} logo={data.awayLogoUrl}
                  elo={data.awayElo} shots={data.awayShots} corners={data.awayCorners} />
              </div>
              <MatchStatistics match={data} />
              {statisticsStatus && <p role="status" className="muted">{statisticsStatus}</p>}
              {canImportStatistics && <Button loading={statistics.isFetching} onClick={importStatistics}>Import missing statistics</Button>}
              <p className="muted">A dash means the value is unavailable. Zero is a recorded value.</p>
            </>}
  </div>
}
