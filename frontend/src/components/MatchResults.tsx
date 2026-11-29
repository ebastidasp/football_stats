import type { MatchRow } from '../schemas/football'
import { TeamLogo } from './TeamLogo'

const localKickoff = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function MatchResults({ rows, empty }: { rows: MatchRow[]; empty: string }) {
  if (!rows.length) return <p role="status">{empty}</p>
  return <ul className="match-results" role="list">
    {rows.map((row) => <li key={row.id}>
      <div className="match-meta muted">
        <time dateTime={row.kickoffAt}>{localKickoff.format(new Date(row.kickoffAt))}</time>
        <span>{row.leagueName ?? `League ${row.leagueId}`} · {row.season}</span>
      </div>
      <div className="match-scoreline">
        <span className="team-label"><TeamLogo name={row.homeTeam} url={row.homeLogoUrl} />{row.homeTeam}</span>
        <strong>{row.homeGoals === null || row.awayGoals === null ? '—' : `${row.homeGoals}–${row.awayGoals}`}</strong>
        <span className="team-label"><TeamLogo name={row.awayTeam} url={row.awayLogoUrl} />{row.awayTeam}</span>
      </div>
    </li>)}
  </ul>
}
