import { Op, type CreationAttributes, type Transaction } from 'sequelize'
import type { Database } from '../database.js'

const topDivisionStartingElo = 1500
const tierStep = 150
const kFactor = 32
const snapshotBatchSize = 500
export const finishedMatchStatuses = ['FT', 'AET', 'PEN']

async function tierSeeds({ LeagueTier, Membership }: Database['models'], transaction: Transaction) {
  const tiers = await LeagueTier.findAll({ where: { tier: { [Op.ne]: null } }, transaction })
  const tierByLeagueId = new Map(tiers.map((row) => [row.get().league_id, row.get().tier]))
  const memberships = await Membership.findAll({
    where: { league_id: [...tierByLeagueId.keys()] }, transaction,
  })
  const earliest = new Map<number, { season: number; tier: number }>()
  for (const row of memberships) {
    const { team_id, season, league_id } = row.get()
    const tier = tierByLeagueId.get(league_id)
    if (tier == null) continue
    const current = earliest.get(team_id)
    if (!current || season < current.season || (season === current.season && tier < current.tier)) {
      earliest.set(team_id, { season, tier })
    }
  }
  return new Map([...earliest].map(([id, { tier }]) => [id, topDivisionStartingElo - (tier - 1) * tierStep]))
}

export async function rebuildTeamElo({ models }: Pick<Database, 'models'>, transaction: Transaction,
  seedMode: 'tiered' | 'uniform' = 'tiered') {
  // The historical uniform backfill runs before the league tiers and match snapshots exist.
  const saveSnapshots = seedMode === 'tiered'
  const ratings = seedMode === 'tiered' ? await tierSeeds(models, transaction) : new Map<number, number>()
  // Use the replayed rating or its tier seed. With neither (including uniform mode before a team's first result), start at 1500.
  const ratingForTeam = (teamId: number) => ratings.get(teamId) ?? topDivisionStartingElo
  const { Match, Team } = models
  const matches = await Match.findAll({
    attributes: ['home_team_id', 'away_team_id', 'status', 'home_goals', 'away_goals',
      ...(saveSnapshots ? ['id', 'league_id', 'season', 'kickoff_at', 'home_elo', 'away_elo'] : [])],
    where: { status: { [Op.in]: finishedMatchStatuses }, home_goals: { [Op.ne]: null }, away_goals: { [Op.ne]: null } },
    order: [['kickoff_at', 'ASC'], ['id', 'ASC']], transaction,
  })

  const changed: CreationAttributes<InstanceType<typeof Match>>[] = []
  async function flushSnapshots() {
    if (!changed.length) return
    // Bulk upsert needs the non-null fixture attributes for the INSERT candidate.
    // Rows already exist under the football lock; only the snapshot columns are updated.
    await Match.bulkCreate(changed, { updateOnDuplicate: ['home_elo', 'away_elo'], returning: false, transaction })
    changed.length = 0
  }

  for (const row of matches) {
    const match = row.get()
    if (match.home_goals === null || match.away_goals === null) continue
    const home = ratingForTeam(match.home_team_id)
    const away = ratingForTeam(match.away_team_id)
    if (saveSnapshots && (match.home_elo !== home || match.away_elo !== away)) {
      changed.push({ ...match, home_elo: home, away_elo: away })
      if (changed.length >= snapshotBatchSize) await flushSnapshots()
    }
    const expected = 1 / (1 + 10 ** ((away - home) / 400))
    const result = match.status === 'PEN' || match.home_goals === match.away_goals
      ? 0.5 : Number(match.home_goals > match.away_goals)
    const change = kFactor * (result - expected)
    ratings.set(match.home_team_id, home + change)
    ratings.set(match.away_team_id, away - change)
  }
  if (saveSnapshots) {
    await flushSnapshots()
    await Match.update({ home_elo: null, away_elo: null }, { transaction, where: {
      [Op.and]: [
        { [Op.or]: [{ home_elo: { [Op.ne]: null } }, { away_elo: { [Op.ne]: null } }] },
        { [Op.or]: [{ status: { [Op.notIn]: finishedMatchStatuses } }, { home_goals: null }, { away_goals: null }] },
      ],
    } })
  }

  const teams = await Team.findAll({ attributes: ['id', 'name', 'elo'], transaction })
  const updates = teams.flatMap((row) => {
    const { id, name, elo } = row.get()
    const rating = ratingForTeam(id)
    return rating === elo ? [] : [{ id, name, elo: rating }]
  })
  await Team.bulkCreate(updates, { updateOnDuplicate: ['elo'], returning: false, transaction })
}
