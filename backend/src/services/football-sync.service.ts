import { z } from 'zod'
import { lockFootballWrites, type Database } from '../database.js'
import type { ApiFootballClient } from './api-football.client.js'
import { fixtureSchema, providerId, seasonYear, teamSchema, venueSchema } from './api-football.schemas.js'
import { rebuildTeamElo } from './elo.service.js'

// CLI defaults only; web imports use the validated catalog.
export const defaultLeagueIds = [39, 140, 78, 135, 61]

const leagueSchema = z.object({
  league: z.object({ id: providerId, name: z.string().min(1), logo: z.string().nullish() }),
  country: z.object({ name: z.string().min(1) }),
  seasons: z.array(z.object({ year: seasonYear })),
})
const rosterSchema = z.object({
  team: teamSchema.extend({ country: z.string().nullish() }),
  venue: venueSchema.nullish(),
})

export function createFootballSyncService(db: Database, api: ApiFootballClient) {
  return async (leagueId: number, season: number) => {
    providerId.parse(leagueId)
    seasonYear.parse(season)
    const filters = { league: String(leagueId), season: String(season) }
    const leagues = z.array(leagueSchema).parse(await api('leagues', { id: filters.league, season: filters.season }))
    const league = leagues.find((entry) => entry.league.id === leagueId && entry.seasons.some(({ year }) => year === season))
    if (!league) throw new Error(`League ${leagueId} is not available for season ${season}.`)
    const roster = z.array(rosterSchema).min(1).parse(await api('teams', filters))
    const fixtures = z.array(fixtureSchema).parse(await api('fixtures', filters))
    if (fixtures.some((item) => item.league.id !== leagueId || item.league.season !== season)) {
      throw new Error('API-Football returned fixtures for an unexpected league or season.')
    }

    const venues = new Map<number, { id: number; name?: string | null; city?: string | null }>()
    const teams = new Map<number, { id: number; name: string; country?: string | null; logo_url?: string | null; venue_id?: number | null }>()
    function addVenue(venue: z.infer<typeof venueSchema> | null | undefined) {
      if (!venue?.id) return null
      const existing = venues.get(venue.id)
      venues.set(venue.id, { id: venue.id, name: venue.name ?? existing?.name, city: venue.city ?? existing?.city })
      return venue.id
    }
    for (const { team, venue } of roster) {
      teams.set(team.id, { id: team.id, name: team.name, country: team.country, logo_url: team.logo, venue_id: addVenue(venue) })
    }
    const matches = fixtures.map(({ fixture, league: competition, teams: participants, goals }) => {
      for (const team of [participants.home, participants.away]) {
        if (!teams.has(team.id)) teams.set(team.id, { id: team.id, name: team.name, logo_url: team.logo })
      }
      return {
        id: fixture.id, league_id: leagueId, season, home_team_id: participants.home.id, away_team_id: participants.away.id,
        kickoff_at: new Date(fixture.date), round: competition.round ?? null, venue_id: addVenue(fixture.venue),
        status: fixture.status.short, home_goals: goals.home, away_goals: goals.away,
      }
    })

    await db.sequelize.transaction(async (transaction) => {
      const { League, LeagueSeason, Venue, Team, Membership, Match } = db.models
      await lockFootballWrites(db, transaction)
      // /leagues provides the provider ID and metadata, not a verified pyramid tier.
      // Leave independently managed league_tiers untouched; the replay reads them by this ID.
      await League.upsert({ id: leagueId, name: league.league.name, country: league.country.name,
        logo_url: league.league.logo ?? null }, { transaction })
      await LeagueSeason.upsert({ league_id: leagueId, season, synced_at: new Date() }, { transaction })

      const previousVenues = new Map((await Venue.findAll({ where: { id: [...venues.keys()] }, transaction }))
        .map((row) => [row.get().id, row.get()]))
      await Venue.bulkCreate([...venues.values()].map((venue) => ({
        id: venue.id, name: venue.name ?? previousVenues.get(venue.id)?.name ?? null,
        city: venue.city ?? previousVenues.get(venue.id)?.city ?? null,
      })), { updateOnDuplicate: ['name', 'city'], returning: false, transaction })

      const previousTeams = new Map((await Team.findAll({ where: { id: [...teams.keys()] }, transaction }))
        .map((row) => [row.get().id, row.get()]))
      await Team.bulkCreate([...teams.values()].map((team) => ({
        ...team, country: team.country ?? previousTeams.get(team.id)?.country ?? null,
        logo_url: team.logo_url ?? previousTeams.get(team.id)?.logo_url ?? null,
        venue_id: team.venue_id ?? previousTeams.get(team.id)?.venue_id ?? null,
      })), { updateOnDuplicate: ['name', 'country', 'logo_url', 'venue_id'], returning: false, transaction })

      await Membership.bulkCreate([...teams.keys()].map((team_id) => ({ league_id: leagueId, season, team_id })),
        { ignoreDuplicates: true, returning: false, transaction })
      const priorMatches = new Map((await Match.findAll({ where: { id: matches.map(({ id }) => id) },
        attributes: ['id', 'league_id', 'season', 'home_team_id', 'away_team_id'], transaction }))
        .map((row) => [row.get().id, row.get()]))
      const corrected = matches.filter((match) => {
        const prior = priorMatches.get(match.id)
        return prior && (prior.league_id !== match.league_id || prior.season !== match.season
          || prior.home_team_id !== match.home_team_id || prior.away_team_id !== match.away_team_id)
      }).map(({ id }) => id)
      // Keep fill-only counts and same-identity batches out of ordinary fixture refreshes.
      await Match.bulkCreate(matches, { transaction, returning: false, updateOnDuplicate: [
        'league_id', 'season', 'home_team_id', 'away_team_id', 'venue_id', 'kickoff_at', 'round', 'status', 'home_goals', 'away_goals',
      ] })
      if (corrected.length) await Match.update({ home_statistics: null, away_statistics: null }, { where: { id: corrected }, transaction })
      await rebuildTeamElo(db, transaction)
    })
    return { leagueId, season, teams: teams.size, matches: matches.length }
  }
}
