import { DataTypes as T } from 'sequelize'
import { id, integer, text, type DefineModel } from './define.js'
import { defineMatchStatisticsV1 } from './match-statistics-v1.js'

type League = { id: number; name: string; country: string; logo_url?: string | null }
type LeagueTier = { league_id: number; tier: number | null }
type LeagueSeason = { league_id: number; season: number; synced_at?: Date }
type Venue = { id: number; name?: string | null; city?: string | null }
type Team = { id: number; name: string; country?: string | null; logo_url?: string | null; venue_id?: number | null; elo?: number }
type Membership = { league_id: number; season: number; team_id: number }
type Match = { id: number; league_id: number; season: number; home_team_id: number; away_team_id: number;
  venue_id?: number | null; kickoff_at: Date; round?: string | null; status: string; home_goals: number | null; away_goals: number | null;
  home_shots?: number | null; away_shots?: number | null; home_corners?: number | null; away_corners?: number | null;
  home_elo?: number | null; away_elo?: number | null }

const nullableCount = () => ({ type: T.INTEGER, allowNull: true, validate: { isInt: true, min: 0 } })

export function defineFootballModels(define: DefineModel) {
  const League = define<League>('League', 'leagues', { id: id(), name: text(), country: text(), logo_url: T.TEXT })
  const LeagueTier = define<LeagueTier>('LeagueTier', 'league_tiers', {
    league_id: id(), tier: { type: T.INTEGER, allowNull: true, validate: { isInt: true, min: 1 } },
  })
  const LeagueSeason = define<LeagueSeason>('LeagueSeason', 'league_seasons', {
    league_id: id(), season: id(), synced_at: { type: T.DATE, allowNull: false, defaultValue: T.NOW },
  })
  const Venue = define<Venue>('Venue', 'venues', { id: id(), name: T.TEXT, city: T.TEXT })
  const Team = define<Team>('Team', 'teams', {
    id: id(), name: text(), country: T.TEXT, logo_url: T.TEXT, venue_id: T.INTEGER,
    elo: { type: T.DOUBLE, allowNull: false, defaultValue: 1500 },
  })
  const Membership = define<Membership>('Membership', 'league_teams', { league_id: id(), season: id(), team_id: id() })
  const Match = define<Match>('Match', 'matches', {
    id: id(), league_id: integer(), season: integer(), home_team_id: integer(), away_team_id: integer(), venue_id: T.INTEGER,
    kickoff_at: { type: T.DATE, allowNull: false }, round: T.TEXT, status: text(), home_goals: T.INTEGER, away_goals: T.INTEGER,
    home_shots: nullableCount(), away_shots: nullableCount(), home_corners: nullableCount(), away_corners: nullableCount(),
    home_elo: { type: T.DOUBLE, allowNull: true }, away_elo: { type: T.DOUBLE, allowNull: true },
  })
  LeagueSeason.belongsTo(League, { as: 'league', foreignKey: 'league_id', constraints: false })
  Team.hasMany(Membership, { as: 'memberships', foreignKey: 'team_id', constraints: false })
  Match.belongsTo(League, { as: 'league', foreignKey: 'league_id', constraints: false })
  Match.belongsTo(Team, { as: 'home', foreignKey: 'home_team_id', constraints: false })
  Match.belongsTo(Team, { as: 'away', foreignKey: 'away_team_id', constraints: false })
  Match.belongsTo(Venue, { as: 'venue', foreignKey: 'venue_id', constraints: false })
  const statistics = defineMatchStatisticsV1(define)
  // Position zero is the first metric of every nonempty batch. Join at most one
  // row per side when selecting season candidates, without loading any values.
  Match.hasOne(statistics.MatchStatistic, { as: 'homeBatch', foreignKey: 'match_id', constraints: false, scope: { side: 'home', position: 0 } })
  Match.hasOne(statistics.MatchStatistic, { as: 'awayBatch', foreignKey: 'match_id', constraints: false, scope: { side: 'away', position: 0 } })
  return { League, LeagueTier, LeagueSeason, Venue, Team, Membership, Match, ...statistics }
}
