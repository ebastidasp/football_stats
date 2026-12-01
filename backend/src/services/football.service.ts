import { cast, col, fn, Op, Transaction, type IncludeOptions, type OrderItem, type WhereOptions } from 'sequelize'
import type { Database } from '../database.js'
import { HttpError } from '../http-error.js'
import { readStatistics } from '../models/match-statistics-v1.js'
import { finishedMatchStatuses } from './elo.service.js'
import { createFootballHistoryService, historyLimit } from './football-history.service.js'
import { readPage, type Pagination } from './read-page.js'

type SeasonFilter = { leagueId?: number; season?: number }
type Filters = SeasonFilter & Pagination
type MatchFilters = SeasonFilter & {
  from?: string; to?: string; playedOnly?: boolean; teamA?: number; teamB?: number
  sort?: keyof typeof matchSortKeys; order?: 'asc' | 'desc'
}
export type FootballDataset = 'matches' | 'teams'
const slugById = new Map([[39, 'epl'], [140, 'laliga'], [78, 'bundesliga'], [135, 'serie-a'], [61, 'ligue-1']])
const nameOf = (row: { get(key: string): unknown }, association: string) => (row.get(association) as { name: string }).name
const bySeason = (leagueId?: number, season?: number) => ({
  ...(leagueId === undefined ? {} : { league_id: leagueId }), ...(season === undefined ? {} : { season }),
})
const completed = { status: finishedMatchStatuses, home_goals: { [Op.ne]: null }, away_goals: { [Op.ne]: null } }
// Match String.trim() in matchListRow, independent of the database's whitespace classification.
const blankVenueName = '^[\t-\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$'

function eligibleElo(column: 'Match.home_elo' | 'Match.away_elo') {
  // Mask stale snapshots on ineligible fixtures: multiply by 1 for a scored result, NULL otherwise.
  return fn('float8mul', col(column), fn('nullif', cast(completed, 'integer'), 0))
}

// These are the aliases of the to-one joins in matchIncludes, not query-supplied identifiers.
const matchSortKeys = {
  kickoffAt: () => 'kickoff_at',
  homeTeam: () => fn('lower', col('home.name')),
  awayTeam: () => fn('lower', col('away.name')),
  venueName: () => fn('lower', fn('nullif', fn('regexp_replace', col('venue.name'), blankVenueName, ''), '')),
  homeElo: () => eligibleElo('Match.home_elo'),
  awayElo: () => eligibleElo('Match.away_elo'),
}

function matchListOrder(sort: NonNullable<MatchFilters['sort']>, order: NonNullable<MatchFilters['order']>): OrderItem[] {
  const keys: OrderItem[] = [[matchSortKeys[sort](), order === 'asc' ? 'ASC NULLS LAST' : 'DESC NULLS LAST']]
  if (sort !== 'kickoffAt') keys.push(['kickoff_at', 'DESC'])
  keys.push(['id', 'DESC'])
  return keys
}

export function createFootballService({ sequelize, models }: Database, providerHistory = createFootballHistoryService()) {
  const { League, LeagueSeason, Membership, Team, Match } = models

  function teamRow(row: InstanceType<typeof Team>) {
    const { id, name, country, logo_url, venue_id, elo } = row.get()
    return { id, name, country, logoUrl: logo_url, venueId: venue_id, elo: Math.round(elo!) }
  }

  async function teamRows(where: ReturnType<typeof bySeason>, options: Partial<Pagination> & { transaction?: Transaction }) {
    const entries = await Team.findAll({
      include: [{ association: 'memberships', attributes: [], where, required: true }],
      subQuery: false, group: [col('Team.id')], order: [['name', 'ASC'], ['id', 'ASC']], ...options,
    })
    return entries.map(teamRow)
  }

  function matchIncludes(view: 'base' | 'list' | 'detail'): IncludeOptions[] {
    const include: IncludeOptions[] = [
      { association: 'league', attributes: view === 'detail' ? ['name', 'country'] : ['name'], required: true },
      { association: 'home', attributes: ['name', 'logo_url'], required: true },
      { association: 'away', attributes: ['name', 'logo_url'], required: true },
    ]
    if (view !== 'base') include.push({ association: 'venue', attributes: view === 'detail' ? ['name', 'city'] : ['name'], required: false })
    return include
  }

  function findMatches(where: WhereOptions, options: Partial<Pagination> & { transaction?: Transaction }) {
    return Match.findAll({
      where,
      include: matchIncludes('base'),
      order: [['kickoff_at', 'DESC'], ['id', 'DESC']], ...options,
    })
  }

  function matchRow(row: InstanceType<typeof Match>) {
    const { id, league_id, season, venue_id, kickoff_at, round, status, home_team_id, away_team_id, home_goals, away_goals } = row.get()
    return { id, leagueId: league_id, leagueName: nameOf(row, 'league'), season, venueId: venue_id, kickoffAt: kickoff_at,
      round, status, homeTeamId: home_team_id, homeTeam: nameOf(row, 'home'), awayTeamId: away_team_id,
      awayTeam: nameOf(row, 'away'), homeGoals: home_goals, awayGoals: away_goals,
      homeLogoUrl: (row.get('home') as { logo_url: string | null }).logo_url,
      awayLogoUrl: (row.get('away') as { logo_url: string | null }).logo_url }
  }

  function matchListRow(row: InstanceType<typeof Match>) {
    const { home_elo, away_elo, status, home_goals, away_goals } = row.get()
    const eligible = finishedMatchStatuses.includes(status) && home_goals != null && away_goals != null
    const venueName = (row.get('venue') as { name: string | null } | null)?.name
    return { ...matchRow(row), venueName: venueName?.trim() ? venueName : null,
      homeElo: eligible && home_elo != null ? Math.round(home_elo) : null,
      awayElo: eligible && away_elo != null ? Math.round(away_elo) : null }
  }

  async function matchDetails(id: number, transaction?: Transaction) {
    // Keep fixture identity, counts, and both sets of rows on one snapshot. The
    // enrichment caller already holds the football write lock in its transaction.
    if (transaction) return readMatchDetails(id, transaction)
    return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ },
      (snapshot) => readMatchDetails(id, snapshot))
  }

  async function readMatchDetails(id: number, transaction: Transaction) {
    const row = await Match.findByPk(id, { include: matchIncludes('detail'), transaction })
    if (!row) throw new HttpError(404, 'Match not found.')
    const { home_shots, away_shots, home_corners, away_corners } = row.get()
    const batches = (await readStatistics(models, [id], transaction)).get(id)
    return { ...matchListRow(row), leagueCountry: (row.get('league') as { country: string }).country,
      venueCity: (row.get('venue') as { city: string | null } | null)?.city ?? null,
      homeShots: home_shots ?? null, awayShots: away_shots ?? null,
      homeCorners: home_corners ?? null, awayCorners: away_corners ?? null,
      homeStatistics: batches?.home ?? [], awayStatistics: batches?.away ?? [] }
  }

  return {
    async overview(season?: number) {
      return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async (transaction) => {
        const selected = season ?? await LeagueSeason.max<number, InstanceType<typeof LeagueSeason>>('season', { transaction })
        if (selected == null) return { sample: false, rows: [] }
        const leagues = await LeagueSeason.findAll({
          where: { season: selected }, include: [{ association: 'league', required: true }],
          order: [[LeagueSeason.associations.league, 'name', 'ASC'], ['league_id', 'ASC']], transaction,
        })
        const clubs = await Membership.findAll({
          attributes: ['league_id', [fn('count', col('team_id')), 'clubs']], where: { season: selected },
          group: ['league_id'], transaction,
        })
        const results = await Match.findAll({
          attributes: ['league_id', [fn('count', col('id')), 'matches'],
            [fn('sum', col('home_goals')), 'home'], [fn('sum', col('away_goals')), 'away']],
          where: { season: selected, status: finishedMatchStatuses }, group: ['league_id'], transaction,
        })
        const clubsByLeague = new Map(clubs.map((row) => [row.get().league_id, Number(row.get('clubs'))]))
        const resultsByLeague = new Map(results.map((row) => [row.get().league_id, {
          matches: Number(row.get('matches')), goals: Number(row.get('home')) + Number(row.get('away')),
        }]))
        return { sample: false, rows: leagues.map((row) => {
          const id = row.get().league_id
          const league = row.get('league') as { name: string; country: string }
          return { id: slugById.get(id) ?? String(id), leagueId: id, season: row.get().season, league: league.name, country: league.country,
            clubs: clubsByLeague.get(id) ?? 0, ...(resultsByLeague.get(id) ?? { matches: 0, goals: 0 }) }
        }) }
      })
    },

    leagues({ leagueId, season, limit, offset }: Filters) {
      const where = bySeason(leagueId, season)
      // Every league-season has exactly one league by FK; count saved seasons, not catalog entries.
      return readPage(sequelize, { limit, offset }, (transaction) => LeagueSeason.count({ where, transaction }), async (transaction) => {
        const entries = await LeagueSeason.findAll({
          where, include: [{ association: 'league', required: true }],
          order: [['season', 'DESC'], [LeagueSeason.associations.league, 'name', 'ASC'], ['league_id', 'ASC']], limit, offset, transaction,
        })
        return entries.map((row) => {
          const league = row.get('league') as { id: number; name: string; country: string; logo_url: string | null }
          const { season, synced_at } = row.get()
          return { id: league.id, name: league.name, country: league.country, logoUrl: league.logo_url, season, syncedAt: synced_at }
        })
      })
    },

    teams({ leagueId, season, limit, offset }: Filters) {
      const where = bySeason(leagueId, season)
      // The membership FK guarantees a team exists for every counted ID.
      return readPage(sequelize, { limit, offset }, (transaction) => Membership.count({ where, distinct: true, col: 'team_id', transaction }),
        (transaction) => teamRows(where, { limit, offset, transaction }))
    },

    matches({ leagueId, season, limit, offset, from, to, playedOnly, teamA, teamB,
      sort = 'kickoffAt', order = 'desc' }: Pagination & MatchFilters) {
      const where = {
        ...bySeason(leagueId, season), ...(playedOnly ? completed : {}),
        ...(from || to ? { kickoff_at: { ...(from ? { [Op.gte]: new Date(from) } : {}), ...(to ? { [Op.lt]: new Date(to) } : {}) } } : {}),
        ...(teamA !== undefined && teamB !== undefined ? { [Op.or]: [
          { home_team_id: teamA, away_team_id: teamB }, { home_team_id: teamB, away_team_id: teamA },
        ] } : {}),
      }
      // Roster and league-season FKs guarantee all three required joins; venue is optional.
      return readPage(sequelize, { limit, offset }, (transaction) => Match.count({ where, transaction }), async (transaction) => {
        // All includes are to-one, so order by the joined values before applying LIMIT/OFFSET.
        const entries = await Match.findAll({
          where, include: matchIncludes('list'), subQuery: false,
          order: matchListOrder(sort, order), limit, offset, transaction,
        })
        return entries.map(matchListRow)
      })
    },

    matchDetails,

    async teamProfile(id: number, canImportFootball: boolean) {
      const { saved, ...summary } = await sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async (transaction) => {
        const team = await Team.findByPk(id, { transaction })
        if (!team) throw new HttpError(404, 'Team not found.')
        async function totalsFor(side: 'home' | 'away') {
          const where = { ...completed, [`${side}_team_id`]: id }
          const totals = await Match.findOne({
            attributes: [[fn('count', col('id')), 'played'], [fn('sum', col('home_goals')), 'home'], [fn('sum', col('away_goals')), 'away']],
            where, transaction,
          })
          const homeGoals = Number(totals?.get('home') ?? 0)
          const awayGoals = Number(totals?.get('away') ?? 0)
          return { played: Number(totals?.get('played') ?? 0),
            goalsFor: side === 'home' ? homeGoals : awayGoals, goalsAgainst: side === 'home' ? awayGoals : homeGoals }
        }
        const home = await totalsFor('home')
        const away = await totalsFor('away')
        const played = home.played + away.played
        const saved = (await findMatches({ ...completed, [Op.or]: [{ home_team_id: id }, { away_team_id: id }] },
          { limit: historyLimit, transaction })).map(matchRow)
        return { team: teamRow(team), played,
          avgGoalsFor: played ? (home.goalsFor + away.goalsFor) / played : null,
          avgGoalsAgainst: played ? (home.goalsAgainst + away.goalsAgainst) / played : null,
           saved }
      })
      // The local snapshot is closed before any provider I/O. No provider rows are persisted.
      const live = await providerHistory(id, canImportFootball)
      const recent = live ?? saved
      return { ...summary, recent, home: recent.filter((row) => row.homeTeamId === id),
        away: recent.filter((row) => row.awayTeamId === id), historySource: live === undefined ? 'saved' as const : 'provider' as const }
    },

    async readDataset(pair: Required<SeasonFilter>, dataset: FootballDataset) {
      // Read the pair marker, league name, and all matching rows from one committed snapshot.
      return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async (transaction) => {
        const entry = await LeagueSeason.findOne({
          where: bySeason(pair.leagueId, pair.season),
          include: [{ association: 'league', attributes: ['name'], required: true }], transaction,
        })
        if (!entry) throw new HttpError(404, 'No saved football data for this league and season.')
        const name = nameOf(entry, 'league')
        return dataset === 'matches'
          ? { dataset, name, rows: (await findMatches(bySeason(pair.leagueId, pair.season), { transaction })).map(matchRow) }
          : { dataset, name, rows: await teamRows(bySeason(pair.leagueId, pair.season), { transaction }) }
      })
    },
  }
}

export type FootballService = ReturnType<typeof createFootballService>
