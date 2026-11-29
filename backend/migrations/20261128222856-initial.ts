import { DataTypes as T, Op, col, fn, where, type AddForeignKeyConstraintOptions, type QueryInterface, type Transaction } from 'sequelize'
import { assertDisposableUndo } from '../config/allow-undo.js'
import { withLegacyLock } from '../config/legacy-history.js'

const tables = ['users', 'leagues', 'league_seasons', 'venues', 'teams', 'league_teams', 'matches']

async function createInitialSchema(query: QueryInterface, transaction: Transaction) {
  const options = { transaction }
  const pk = () => ({ type: T.INTEGER, primaryKey: true, allowNull: false })
  const integer = { type: T.INTEGER, allowNull: false }
  const text = { type: T.TEXT, allowNull: false }
  const timestamp = { type: T.DATE, allowNull: false, defaultValue: fn('now') }
  const reference = (model: string) => ({ type: T.INTEGER, references: { model, key: 'id' } })
  // Sequelize v6 supports `fields` here at runtime, but its declaration only lists `field`.
  const compositeReference = (table: string, fields: string[]) =>
    ({ table, fields }) as unknown as NonNullable<AddForeignKeyConstraintOptions['references']>

  await query.createTable('users', {
    id: { type: T.UUID, primaryKey: true, allowNull: false }, name: text, email: { ...text, unique: true },
    password_hash: text, created_at: timestamp,
  }, options)
  await query.addConstraint('users', {
    ...options, name: 'users_name_check', type: 'check', fields: ['name'],
    where: { [Op.and]: where(fn('char_length', col('name')), { [Op.between]: [1, 80] }) },
  })
  await query.addConstraint('users', {
    ...options, name: 'users_email_check', type: 'check', fields: ['email'], where: { email: fn('lower', col('email')) },
  })
  await query.createTable('leagues', { id: pk(), name: text, country: text, logo_url: T.TEXT }, options)
  await query.createTable('league_seasons', {
    league_id: { ...pk(), ...reference('leagues') }, season: pk(), synced_at: timestamp,
  }, options)
  await query.createTable('venues', { id: pk(), name: T.TEXT, city: T.TEXT }, options)
  await query.createTable('teams', { id: pk(), name: text, country: T.TEXT, logo_url: T.TEXT, venue_id: reference('venues') }, options)
  await query.createTable('league_teams', {
    league_id: pk(), season: pk(), team_id: { ...pk(), ...reference('teams') },
  }, options)
  await query.addConstraint('league_teams', {
    ...options, type: 'foreign key', fields: ['league_id', 'season'], onDelete: 'NO ACTION', onUpdate: 'NO ACTION',
    references: compositeReference('league_seasons', ['league_id', 'season']),
  })
  await query.createTable('matches', {
    id: pk(), league_id: integer, season: integer, home_team_id: integer, away_team_id: integer, venue_id: reference('venues'),
    kickoff_at: { type: T.DATE, allowNull: false }, round: T.TEXT, status: text, home_goals: T.INTEGER, away_goals: T.INTEGER,
  }, options)
  for (const side of ['home', 'away']) {
    const team = `${side}_team_id`
    const goals = `${side}_goals`
    await query.addConstraint('matches', {
      ...options, type: 'foreign key', fields: ['league_id', 'season', team], onDelete: 'NO ACTION', onUpdate: 'NO ACTION',
      references: compositeReference('league_teams', ['league_id', 'season', 'team_id']),
    })
    await query.addConstraint('matches', {
      ...options, type: 'check', fields: [goals], where: { [goals]: { [Op.gte]: 0 } },
    })
  }
  await query.addConstraint('matches', {
    ...options, type: 'check', fields: ['home_team_id', 'away_team_id'], where: { home_team_id: { [Op.ne]: col('away_team_id') } },
  })
  await query.addIndex('matches', ['league_id', 'season', 'kickoff_at', 'id'], { ...options, name: 'matches_league_season_kickoff_idx' })
  await query.addIndex('matches', ['kickoff_at', 'id'], { ...options, name: 'matches_kickoff_idx' })
}

export async function up(query: QueryInterface): Promise<void> {
  if (await query.tableExists('schema_migrations')) {
    await withLegacyLock(query, async (_models, transaction) => {
      for (const table of tables) {
        if (!await query.tableExists(table, { transaction })) {
          throw new Error(`Legacy migration 1 is recorded but ${table} is missing.`)
        }
      }
    })
    console.log('Adopted legacy migration 1; schema unchanged.')
    return
  }

  await query.sequelize.transaction(async (transaction) => {
    for (const table of tables) {
      if (await query.tableExists(table, { transaction })) {
        throw new Error(`Unexpected existing table ${table} without migration history.`)
      }
    }
    await createInitialSchema(query, transaction)
    await query.createTable('schema_migrations', {
      version: { type: T.INTEGER, primaryKey: true, allowNull: false },
    }, { transaction })
    // This row is used to lock football writes, including on fresh CLI installations.
    await query.bulkInsert('schema_migrations', [{ version: 1 }], { transaction })
  })
}

export async function down(query: QueryInterface): Promise<void> {
  assertDisposableUndo(query)
  await withLegacyLock(query, async (_models, transaction) => {
    for (const table of [...tables].reverse()) await query.dropTable(table, { transaction })
    await query.dropTable('schema_migrations', { transaction })
  })
}
