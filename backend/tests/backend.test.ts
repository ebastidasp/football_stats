import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import jwt from 'jsonwebtoken'
import { DataTypes, Op } from 'sequelize'
import { createApp } from '../src/app.js'
import { databaseConfig, footballImportConfig } from '../src/config.js'
import { countryTiersV1 } from '../src/data/api-football-league-tiers-v1.js'
import { assertDatabaseReady, createDatabase, databaseError, lockFootballWrites, type Database } from '../src/database.js'
import { id, modelDefiner } from '../src/models/define.js'
import { insertStatistics, readStatistics, type StatisticValue, type TeamStatistic } from '../src/models/match-statistics-v1.js'
import { createApiFootballClient, type ApiFootballClient } from '../src/services/api-football.client.js'
import { createFootballSyncService } from '../src/services/football-sync.service.js'

const cliEntry = createRequire(import.meta.url).resolve('sequelize-cli/lib/sequelize')
const tsxEntry = createRequire(import.meta.url).resolve('tsx/cli')
const run = promisify(execFile)
const backendDir = fileURLToPath(new URL('../', import.meta.url))
const initialMigration = '20261128222856-initial.ts'
const eloMigration = '20261128222858-team-elo.ts'
const accessMigration = '20261128222900-account-access-and-team-history.ts'
const statsMigration = '20261129011110-match-shot-and-corner-counts.ts'
const snapshotsMigration = '20261129014627-add-match-elo-snapshots.ts'
const tiersMigration = '20261129134539-add-league-tiers.ts'
const tierBackfill = '20261129135919-backfill-league-tiers.ts'
const teamStatisticsMigration = '20261129172133-add-match-team-statistics.ts'
const relationalStatisticsMigration = '20261130000152-relational-match-statistics.ts'
const adminSeeder = '20261128222900-administrator.ts'
const leagueSeeder = '20261128225637-football-league-catalog.ts'
const legacyCliMigrations = [initialMigration, eloMigration, accessMigration]
const migrations = [...legacyCliMigrations, statsMigration, snapshotsMigration, tiersMigration, tierBackfill, teamStatisticsMigration, relationalStatisticsMigration]
const cjs = (name: string) => name.replace(/\.ts$/, '.cjs')
const statColumns = ['home_shots', 'away_shots', 'home_corners', 'away_corners'] as const
const unknownStats = { home_shots: null, away_shots: null, home_corners: null, away_corners: null }
const batchColumns = ['home_statistics', 'away_statistics'] as const
const unknownBatches = { home: [], away: [] }
const unknownElo = { home_elo: null, away_elo: null }

const readBatchesFor = (db: Database, id: number) => db.sequelize.transaction(async (transaction) =>
  (await readStatistics(db.models, [id], transaction)).get(id) ?? unknownBatches)

async function apiJson(response: Response) {
  assert.match(response.headers.get('Content-Type') ?? '', /^application\/json/)
  const data = await response.json()
  assert.ok(typeof data?.message === 'string' && data.message.trim().length > 0,
    `Expected a top-level message for ${response.status} ${response.url}`)
  return data
}

async function checkedInCatalog(): Promise<{ id: number; name: string; country: string; logo_url: string | null }[]> {
  return JSON.parse(await readFile(new URL('../seeders/football-league-catalog.json', import.meta.url), 'utf8'))
}

const bundledTiers = Object.entries(countryTiersV1).flatMap(([country, pyramids]) =>
  Object.entries(pyramids).flatMap(([pyramid, levels]) => Object.entries(levels).flatMap(([tier, ids]) =>
    ids.map((league_id: number) => ({ league_id, country, pyramid, tier: Number(tier) })))),
).sort((a, b) => a.league_id - b.league_id)

test('bundled tier IDs belong to their catalog country and cover all non-exempt federations', async () => {
  const catalog = await checkedInCatalog()
  const byId = new Map(catalog.map((entry) => [entry.id, entry]))
  const excludedCountries = {
    Crimea: [870], // Regional competition with no established rank in an eligible pyramid.
    Liechtenstein: [761], // Domestic cup only; the clubs play league football in Switzerland.
  }
  const catalogCountries = new Set(catalog.filter(({ country }) => country !== 'World').map(({ country }) => country))
  for (const [country, ids] of Object.entries(excludedCountries)) {
    assert.deepEqual(catalog.filter((entry) => entry.country === country).map(({ id }) => id), ids)
    assert.ok(catalogCountries.delete(country))
  }
  assert.deepEqual(new Set(Object.keys(countryTiersV1)), catalogCountries)
  assert.equal(catalogCountries.size, 168)
  const seen = new Map<number, number>()
  for (const { league_id, tier, country } of bundledTiers) {
    assert.ok(Number.isSafeInteger(league_id) && league_id > 0)
    assert.ok(Number.isSafeInteger(tier) && tier > 0)
    assert.equal(byId.get(league_id)?.country, country, `Wrong country or missing ID: ${league_id}`)
    assert.ok(!seen.has(league_id), `Duplicate tier ID: ${league_id}`)
    seen.set(league_id, tier)
  }
  for (const country of catalogCountries) assert.ok(bundledTiers.some((row) => row.country === country && row.pyramid === 'men' && row.tier === 1), country)
  assert.equal(bundledTiers.length, 614)
  const women = bundledTiers.filter((row) => row.pyramid === 'women')
  assert.equal(women.length, 38)
  assert.equal(new Set(women.map((row) => row.country)).size, 32)
  assert.ok(women.some(({ league_id, tier }) => league_id === 699 && tier === 2))

  // Absolute ranks, parallel branches, regional groups, separate women's levels and split-season aliases.
  for (const [id, tier] of [[39, 1], [52, 8], [984, 6], [699, 2], [131, 3], [134, 3], [133, 5],
    [76, 4], [74, 1], [946, 3], [213, 4], [875, 4], [439, 5], [1034, 2], [1087, 2], [245, 3],
    [1253, 3], [413, 2], [1196, 2], [923, 3], [1182, 1], [497, 4], [250, 1], [252, 1], [1056, 1], [1130, 1]]) {
    assert.equal(seen.get(id), tier, `Expected tier for ${byId.get(id)?.name} (${id})`)
  }
  for (const id of [1, 2, 45, 528, 702, 906, 77, 761, 870, 503, 258, 189, 437, 992, 1235, 1254, 256, 1117]) {
    assert.ok(byId.has(id) && !seen.has(id), `Expected ${id} to be excluded`)
  }
})

async function embeddedDatabase(t: TestContext) {
  const pg = await PGlite.create()
  const socket = new PGLiteSocketServer({ db: pg, port: 0, host: '127.0.0.1', maxConnections: 2 })
  await socket.start()
  const [host, port] = socket.getServerConn().split(':')
  const env = {
    POSTGRES_HOST: host, POSTGRES_PORT: port, POSTGRES_DB: 'postgres',
    POSTGRES_USER: 'postgres', POSTGRES_PASSWORD: randomUUID(), POSTGRES_SSL: 'false',
  }
  const db = createDatabase(databaseConfig(env), 1)
  const invoke = (args: string[], extraEnv: NodeJS.ProcessEnv = {}) => run(process.execPath, args, {
    cwd: backendDir, timeout: 30_000,
    env: { ...process.env, ADMIN_EMAIL: undefined, ADMIN_PASSWORD: undefined, ADMIN_NAME: undefined,
      API_FOOTBALL_KEY: undefined, JWT_SECRET: undefined, DISPOSABLE_DB_UNDO: '', ...extraEnv, ...env,
      DOTENV_CONFIG_PATH: `${backendDir}tests/.no-env`, DOTENV_CONFIG_OVERRIDE: 'false' },
  })
  const cli = (args: string[], extraEnv?: NodeJS.ProcessEnv) => invoke([cliEntry, ...args], extraEnv)
  const seed = (extraEnv?: NodeJS.ProcessEnv) => process.env.npm_execpath
    ? invoke([process.env.npm_execpath, 'run', 'db:seed'], extraEnv)
    : cli(['db:seed:all'], extraEnv)
  const rebuildElo = () => process.env.npm_execpath
    ? invoke([process.env.npm_execpath, 'run', 'football:rebuild-elo'])
    : invoke([tsxEntry, 'src/commands/rebuild-elo.ts'])
  t.after(async () => {
    await db.close()
    await socket.stop()
    await pg.close()
  })
  return { ...db, cli, seed, rebuildElo }
}

test('PostgreSQL config validates settings and preserves literal passwords', () => {
  const password = ` ${randomUUID()}@:/?#% `
  const env = { POSTGRES_HOST: 'localhost', POSTGRES_DB: 'postgres', POSTGRES_USER: 'postgres', POSTGRES_PASSWORD: password }
  assert.deepEqual(databaseConfig(env), {
    host: 'localhost', port: 5432, database: 'postgres', username: 'postgres', password, ssl: false,
  })
  assert.equal(databaseConfig({ ...env, POSTGRES_SSL: 'true' }).ssl, true)
  assert.throws(() => databaseConfig({ ...env, POSTGRES_HOST: '' }), /POSTGRES_HOST must be set/)
  assert.throws(() => databaseConfig({ ...env, POSTGRES_PASSWORD: '' }), /POSTGRES_PASSWORD must be set/)
  for (const port of ['', 'abc', '5432.5', '0', '65536']) {
    assert.throws(() => databaseConfig({ ...env, POSTGRES_PORT: port }), /POSTGRES_PORT must be an integer/)
  }
  assert.throws(() => databaseConfig({ ...env, POSTGRES_SSL: 'yes' }), /POSTGRES_SSL must be true or false/)
})

test('import config ignores legacy season settings and validates the key without disclosing it', () => {
  assert.deepEqual(footballImportConfig({}), { apiKey: undefined })
  for (const value of ['2024,2023,2022', 'not a season list']) {
    assert.deepEqual(footballImportConfig({ API_FOOTBALL_KEY: ' fake-key ', FOOTBALL_IMPORT_SEASONS: value }), { apiKey: 'fake-key' })
  }
  assert.throws(() => footballImportConfig({ API_FOOTBALL_KEY: 'private\nvalue' }),
    { message: 'API_FOOTBALL_KEY must be a single printable token.' })
})

test('unified seed command requires migrations, preserves catalog data and permits later administrator bootstrap', async (t) => {
  const db = await embeddedDatabase(t)
  const adminEnv = { ADMIN_EMAIL: 'bootstrap@example.test', ADMIN_PASSWORD: randomUUID() }
  await assert.rejects(db.seed(), /npm run db:migrate/)
  await assert.rejects(db.seed(adminEnv), /npm run db:migrate/)
  assert.deepEqual(await db.sequelize.getQueryInterface().showAllTables(), [])
  await db.cli(['db:migrate'])

  const { League, LeagueTier, LeagueSeason, User } = db.models
  for (const invalid of [
    { ADMIN_EMAIL: adminEnv.ADMIN_EMAIL },
    { ADMIN_PASSWORD: adminEnv.ADMIN_PASSWORD },
    { ADMIN_EMAIL: '' },
    { ...adminEnv, ADMIN_EMAIL: 'invalid' },
    { ...adminEnv, ADMIN_PASSWORD: adminEnv.ADMIN_PASSWORD.slice(0, 7) },
    { ...adminEnv, ADMIN_NAME: '' },
  ]) {
    await assert.rejects(db.seed(invalid), /Set a valid ADMIN_EMAIL and ADMIN_PASSWORD/)
  }
  assert.equal(await League.count(), 0)
  assert.equal(await User.count(), 0)

  const catalog = await checkedInCatalog()
  const live = { id: 39, name: 'Live name', country: 'Live country', logo_url: 'https://example.test/live.png' }
  const outsideCatalog = { id: 2_147_483_647, name: 'Other league', country: 'Other country', logo_url: null }
  const season = { league_id: live.id, season: 2023, synced_at: new Date('2023-08-12T14:00:00Z') }
  assert.ok(catalog.some(({ id }) => id === live.id))
  await League.bulkCreate([live, outsideCatalog])
  await LeagueSeason.create(season)

  const leagues = () => League.findAll({ raw: true, order: [['id', 'ASC']] })
  const expected = [...catalog.map((row) => row.id === live.id ? live : row), outsideCatalog].sort((a, b) => a.id - b.id)
  await db.seed()
  assert.deepEqual(await leagues(), expected)
  assert.equal(await User.count(), 0)
  assert.equal(await LeagueTier.count(), bundledTiers.length)

  // Simulate a live import updating a row originally inserted by the catalog.
  const refreshed = expected.find(({ id }) => id !== live.id && id !== outsideCatalog.id)!
  refreshed.name = 'Refreshed name'
  await League.update({ name: refreshed.name }, { where: { id: refreshed.id } })
  const tiers = () => LeagueTier.findAll({ raw: true, order: ['league_id'] })
  await LeagueTier.update({ tier: 4 }, { where: { league_id: live.id } })
  const beforeSeed = await tiers()
  await db.seed({ ADMIN_EMAIL: '', ADMIN_PASSWORD: '' })
  assert.deepEqual(await leagues(), expected)
  assert.equal(await User.count(), 0)
  assert.deepEqual(await tiers(), beforeSeed)
  await LeagueTier.update({ tier: null }, { where: { league_id: live.id } })

  const regular = (await User.create({ id: randomUUID(), name: 'Regular', email: 'regular@example.test',
    password_hash: randomUUID(), role: 'user' })).get()
  await assert.rejects(db.seed({ ...adminEnv, ADMIN_EMAIL: regular.email }), /refusing to elevate or overwrite/)
  assert.deepEqual((await User.findByPk(regular.id))!.get(), regular)

  const missing = catalog.find(({ id }) => id !== live.id && id !== refreshed.id)!
  await League.destroy({ where: { id: missing.id } })
  assert.match((await db.seed(adminEnv)).stdout, /Administrator created/)
  assert.deepEqual(await League.findByPk(missing.id, { raw: true }), missing)
  const admin = (await User.findOne({ where: { email: adminEnv.ADMIN_EMAIL } }))!.get()
  assert.match((await db.seed({ ...adminEnv, ADMIN_NAME: 'Replacement', ADMIN_PASSWORD: randomUUID() })).stdout, /no changes made/)
  await assert.rejects(db.cli(['db:seed:undo', '--seed', adminSeeder], adminEnv), /cannot be undone automatically/)
  assert.deepEqual((await User.findByPk(admin.id))!.get(), admin)

  assert.match((await db.seed({ ...adminEnv, ADMIN_EMAIL: 'second@example.test', ADMIN_NAME: 'Second Admin' })).stdout,
    /Administrator created/)
  const admins = await User.findAll({ attributes: ['email', 'name', 'role'], where: { role: 'admin' }, raw: true, order: ['email'] })
  assert.deepEqual(admins, [
    { email: adminEnv.ADMIN_EMAIL, name: 'Administrator', role: 'admin' },
    { email: 'second@example.test', name: 'Second Admin', role: 'admin' },
  ])

  await assert.rejects(db.cli(['db:seed:undo', '--seed', leagueSeeder]), /cannot be undone automatically/)
  assert.deepEqual(await leagues(), expected)
  assert.deepEqual(await LeagueSeason.findAll({ raw: true }), [season])
  assert.deepEqual(await tiers(), beforeSeed.map((row) => row.league_id === live.id ? { ...row, tier: null } : row))
})

test('CLI adopts legacy v1 and backfills existing teams in kickoff order', async (t) => {
  const db = await embeddedDatabase(t)
  await db.cli(['db:migrate', '--to', initialMigration])
  // Version 1 used the same schema and lock row but did not have CLI history.
  const query = db.sequelize.getQueryInterface()
  await query.dropTable('SequelizeMeta')
  const { League, LeagueSeason, Team, Membership, Match } = db.models
  const existingId = randomUUID()
  await query.bulkInsert('users', [{
    id: existingId, name: 'Existing', email: 'existing@example.test', password_hash: randomUUID(),
  }])
  const season = { league_id: 40, season: 2023 }
  await League.create({ id: 40, name: 'Championship', country: 'England' })
  await LeagueSeason.create(season)
  await Team.bulkCreate([{ id: 1, name: 'Home' }, { id: 2, name: 'Away' }, { id: 3, name: 'Unrated' }],
    { fields: ['id', 'name'], returning: false })
  await Membership.bulkCreate([1, 2, 3].map((team_id) => ({ ...season, team_id })))
  const fixture = { ...season, home_team_id: 1, away_team_id: 2, home_goals: 1, away_goals: 0 }
  await Match.bulkCreate([
    { ...fixture, id: 1, kickoff_at: new Date('2023-08-19T12:00:00Z'), status: 'PEN' },
    { ...fixture, id: 2, kickoff_at: new Date('2023-08-12T12:00:00Z'), status: 'FT' },
    { ...fixture, id: 3, away_team_id: 3, kickoff_at: new Date('2023-08-26T12:00:00Z'), status: 'AWD', home_goals: 3 },
  ], { fields: ['id', 'league_id', 'season', 'home_team_id', 'away_team_id', 'kickoff_at', 'status', 'home_goals', 'away_goals'], returning: false })
  await assert.rejects(assertDatabaseReady(db), /db:migrate/)
  // A history entry on its own must not mark a mismatched schema as applied.
  await db.models.SchemaMigration.create({ version: 2 })
  await assert.rejects(db.cli(['db:migrate']), /Legacy migration 2 is recorded but teams\.elo is missing/)
  assert.ok(await db.models.Migration.findByPk(initialMigration))
  assert.equal(await db.models.Migration.findByPk(eloMigration), null)
  await db.models.SchemaMigration.destroy({ where: { version: 2 } })
  await db.cli(['db:migrate'])
  await assertDatabaseReady(db)
  const teams = await Team.findAll({ order: [['id', 'ASC']] })
  assert.deepEqual(teams.map((team) => Math.round(team.get().elo!)), [1515, 1485, 1500])
  assert.deepEqual(await Match.findByPk(2, { attributes: Object.keys(unknownElo), raw: true }), unknownElo)
  const existing = (await db.models.User.findByPk(existingId))!.get()
  assert.equal(existing.role, 'user')
  assert.equal(existing.can_import_football, false)
  await assert.rejects(db.models.User.update({ role: 'other' as 'user' }, { where: { id: existingId } }),
      (error) => databaseError(error).code === '23514')
})

test('CLI adopts all recorded legacy versions without changing stored data', async (t) => {
  const db = await embeddedDatabase(t)
  await db.cli(['db:migrate', '--to', accessMigration])
  await db.models.SchemaMigration.bulkCreate([{ version: 2 }, { version: 3 }])
  await db.sequelize.getQueryInterface().dropTable('SequelizeMeta')
  await db.models.Team.create({ id: 1, name: 'Existing team', elo: 1666 })
  const admin = await db.models.User.create({
    id: randomUUID(), name: 'Existing', email: 'existing@example.test', password_hash: randomUUID(), role: 'admin', can_import_football: true,
  })
  const { stdout } = await db.cli(['db:migrate'])
  for (const version of [1, 2, 3]) assert.match(stdout, new RegExp(`Adopted legacy migration ${version}`))
  assert.equal((await db.models.Team.findByPk(1))!.get().elo, 1666)
  assert.deepEqual((await db.models.User.findByPk(admin.get().id))!.get(), admin.get())
  assert.equal(await db.models.SchemaMigration.count(), 3)
  const status = (await db.cli(['db:migrate:status'])).stdout
  for (const migration of migrations) assert.ok(status.includes(`up ${migration}`))
  assert.match((await db.cli(['db:migrate'])).stdout, /No migrations were executed/)
})

test('CLI upgrades .cjs history, match schema and tiers without replay or replacing stored data', async (t) => {
  const db = await embeddedDatabase(t)
  const { Migration, SchemaMigration, League, LeagueTier, LeagueSeason, Membership, Match, Team, User } = db.models
  await db.cli(['db:migrate', '--to', accessMigration])
  // The old CLI applied the same DDL but recorded these filenames instead.
  for (const name of legacyCliMigrations) await Migration.update({ name: cjs(name) }, { where: { name } })
  const team = (await Team.create({ id: 1, name: 'Stored team', elo: 1666 })).get()
  const user = (await User.create({ id: randomUUID(), name: 'Operator', email: 'operator@example.test',
    password_hash: randomUUID(), role: 'user', can_import_football: true })).get()
  const query = db.sequelize.getQueryInterface()
  const pair = { league_id: 40, season: 2023 }
  const fixture = { ...pair, id: 10, kickoff_at: new Date('2023-08-12T12:00:00Z'), status: 'FT',
    home_team_id: 1, away_team_id: 2, home_goals: 2, away_goals: 1, venue_id: null, round: null }
  const storedLeague = { id: 40, name: 'Stored Championship', country: 'England', logo_url: 'https://example.test/40.png' }
  await League.create(storedLeague)
  await LeagueSeason.create(pair)
  await Team.create({ id: 2, name: 'Away' })
  await Membership.bulkCreate([1, 2].map((team_id) => ({ ...pair, team_id })))
  await query.bulkInsert('matches', [fixture])

  await assert.rejects(assertDatabaseReady(db), /db:migrate/)
  await assert.rejects(db.rebuildElo(), /db:migrate/)
  await assert.rejects(db.seed(), /npm run db:migrate/i)
  const oldHistory = { where: { name: legacyCliMigrations.map(cjs) } }
  assert.equal(await Migration.count(oldHistory), 3)

  // Force the second rename to fail and verify the first rename rolled back too.
  const constraint = 'test_block_elo_rename'
  await query.addConstraint('SequelizeMeta', {
    type: 'check', fields: ['name'], name: constraint, where: { name: { [Op.ne]: eloMigration } },
  })
  await assert.rejects(db.cli(['db:migrate']), new RegExp(constraint))
  assert.equal(await Migration.count(oldHistory), 3)
  assert.equal(await Migration.count(), 3)
  await query.removeConstraint('SequelizeMeta', constraint)

  const migrated = (await db.cli(['db:migrate', '--to', statsMigration])).stdout
  assert.match(migrated, /match-shot-and-corner-counts: migrated/)
  assert.doesNotMatch(migrated, /initial: migrating|team-elo: migrating|account-access-and-team-history: migrating/)
  assert.match((await db.cli(['db:migrate:status'])).stdout, new RegExp(`down ${snapshotsMigration}`))
  await assert.rejects(assertDatabaseReady(db), /db:migrate/)
  await assert.rejects(db.rebuildElo(), /db:migrate/)
  assert.deepEqual((await Team.findByPk(team.id))!.get(), team)
  assert.deepEqual((await User.findByPk(user.id))!.get(), user)
  assert.deepEqual(await Match.findByPk(fixture.id, { attributes: [...statColumns], raw: true }), unknownStats)
  assert.ok(await SchemaMigration.findByPk(1))

  const columns = await query.describeTable('matches')
  for (const column of statColumns) {
    assert.equal(columns[column].type, 'INTEGER')
    assert.equal(columns[column].allowNull, true)
    await assert.rejects(query.bulkUpdate('matches', { [column]: -1 }, { id: fixture.id }),
      (error) => databaseError(error).code === '23514')
  }
  await assert.rejects(Match.update({ home_shots: 1.5 }, { where: { id: fixture.id } }), /Validation isInt/)
  const stats = { home_shots: 0, away_shots: 7, home_corners: 2, away_corners: 0 }
  await Match.update(stats, { where: { id: fixture.id } })
  assert.match((await db.cli(['db:migrate', '--to', snapshotsMigration])).stdout, /add-match-elo-snapshots: migrated/)
  await assert.rejects(assertDatabaseReady(db), /db:migrate/)
  assert.match((await db.cli(['db:migrate', '--to', tiersMigration])).stdout, /add-league-tiers: migrated/)
  assert.equal(await LeagueTier.count(), 0)
  await assert.rejects(assertDatabaseReady(db), /db:migrate/)
  const priorTiers = [{ league_id: 39, tier: null }, { league_id: pair.league_id, tier: 4 }, { league_id: 45, tier: 2 }]
  await LeagueTier.bulkCreate(priorTiers)
  const upgrade = (await db.cli(['db:migrate', '--to', tierBackfill])).stdout
  assert.match(upgrade, /backfill-league-tiers: migrated/)
  assert.doesNotMatch(upgrade, /add-league-tiers: migrating/)
  await assert.rejects(assertDatabaseReady(db), /db:migrate/)
  assert.match((await db.cli(['db:migrate', '--to', teamStatisticsMigration])).stdout, /add-match-team-statistics: migrated/)
  await assert.rejects(assertDatabaseReady(db), /db:migrate/)
  const withJsonb = await query.describeTable('matches')
  for (const column of batchColumns) {
    assert.equal(withJsonb[column].type, 'JSONB')
    assert.equal(withJsonb[column].allowNull, true)
  }
  const LegacyMatch = modelDefiner(db.sequelize)<{ id: number; home_statistics: unknown; away_statistics: unknown }>(
    'TestLegacyMatch', 'matches', { id: id(), home_statistics: DataTypes.JSONB, away_statistics: DataTypes.JSONB })
  const home: TeamStatistic[] = [{ type: 'Repeated label', value: 0 }, { type: 'Repeated label', value: '0' },
    { type: '__proto__', value: Object.fromEntries<StatisticValue>([
      ['__proto__', [null, false, {}, [], 2.125, Number.MIN_VALUE, Number.MAX_VALUE]], ['', true]]) },
    { type: 'null metric', value: null }]
  const away = [{ type: 'Other side', value: false }]
  await Match.create({ ...fixture, id: 11 })
  await LegacyMatch.update({ home_statistics: home, away_statistics: away }, { where: { id: fixture.id } })
  await LegacyMatch.update({ home_statistics: [], away_statistics: { invalid: true } }, { where: { id: 11 } })
  assert.deepEqual((await LegacyMatch.findByPk(11))!.get(), { id: 11, home_statistics: [], away_statistics: { invalid: true } })
  await assert.rejects(db.cli(['db:migrate']), /Invalid legacy statistics for match 11/)
  assert.equal(await query.tableExists('match_statistics'), false)
  assert.equal(await Migration.findByPk(relationalStatisticsMigration), null)
  assert.deepEqual((await LegacyMatch.findByPk(fixture.id))!.get(), { id: fixture.id, home_statistics: home, away_statistics: away })
  await LegacyMatch.update({ away_statistics: null }, { where: { id: 11 } })
  const converted = (await db.cli(['db:migrate'])).stdout
  assert.match(converted, /relational-match-statistics: migrated/)
  assert.doesNotMatch(converted, /add-match-team-statistics: migrating/)
  assert.deepEqual(await readBatchesFor(db, fixture.id), { home, away })
  assert.deepEqual(await readBatchesFor(db, 11), unknownBatches)
  await Match.destroy({ where: { id: 11 } })
  const { stdout } = await db.cli(['db:migrate:status'])
  for (const name of migrations) assert.ok(stdout.includes(`up ${name}`))
  assert.deepEqual((await Migration.findAll({ order: ['name'] })).map((row) => row.get().name), migrations)
  await assertDatabaseReady(db)
  assert.deepEqual(await League.findAll({ raw: true }), [storedLeague])
  assert.equal(await LeagueTier.count(), bundledTiers.length + 1)
  assert.equal((await LeagueTier.findByPk(41))!.get().tier, 3)
  async function assertPriorTiers() {
    assert.deepEqual(await LeagueTier.findAll({ where: { league_id: [39, 40, 45] }, raw: true, order: ['league_id'] }), priorTiers)
  }
  await assertPriorTiers()
  assert.deepEqual(await Match.findByPk(fixture.id, { raw: true }), { ...fixture, ...stats, ...unknownElo })
  assert.deepEqual((await Team.findByPk(team.id))!.get(), team)
  const withSnapshots = await query.describeTable('matches')
  for (const column of batchColumns) {
    assert.equal(withSnapshots[column], undefined)
  }
  for (const column of Object.keys(unknownElo)) {
    assert.equal(withSnapshots[column].type, 'DOUBLE PRECISION')
    assert.equal(withSnapshots[column].allowNull, true)
  }
  assert.match((await db.cli(['db:migrate'])).stdout, /No migrations were executed/)
  await assertPriorTiers()
  await db.rebuildElo()
  assert.deepEqual(await Match.findByPk(fixture.id, { raw: true }), { ...fixture, ...stats, home_elo: 1050, away_elo: 1050 })
  const newHome = [...home, { type: 'New metric', value: 42 }]
  await db.sequelize.transaction(async (transaction) => {
    await db.models.MatchStatistic.destroy({ where: { match_id: fixture.id, side: 'home' }, transaction })
    await insertStatistics(db.models, [{ matchId: fixture.id, side: 'home', entries: newHome }], transaction)
  })
  await assert.rejects(db.cli(['db:migrate:undo']), /DISPOSABLE_DB_UNDO/)
  const undoEnv = { DISPOSABLE_DB_UNDO: db.sequelize.getDatabaseName() }
  await db.cli(['db:migrate:undo'], undoEnv)
  assert.ok((await db.cli(['db:migrate:status'])).stdout.includes(`down ${relationalStatisticsMigration}`))
  await assert.rejects(assertDatabaseReady(db), /db:migrate/)
  assert.equal(await query.tableExists('match_statistics'), false)
  assert.equal(await query.tableExists('match_statistic_value_nodes'), false)
  assert.deepEqual((await LegacyMatch.findByPk(fixture.id))!.get(), { id: fixture.id, home_statistics: newHome, away_statistics: away })
  await db.cli(['db:migrate'])
  assert.deepEqual(await readBatchesFor(db, fixture.id), { home: newHome, away })
  await db.cli(['db:migrate:undo'], undoEnv)
  await db.cli(['db:migrate:undo'], undoEnv)
  assert.ok((await db.cli(['db:migrate:status'])).stdout.includes(`down ${teamStatisticsMigration}`))
  await assert.rejects(assertDatabaseReady(db), /db:migrate/)
  const withoutBatches = await query.describeTable('matches')
  for (const column of batchColumns) assert.equal(withoutBatches[column], undefined)
  assert.deepEqual(await Match.findByPk(fixture.id, { attributes: [...statColumns], raw: true }), stats)
  await db.cli(['db:migrate:undo'], undoEnv)
  assert.ok((await db.cli(['db:migrate:status'])).stdout.includes(`down ${tierBackfill}`))
  assert.equal(await LeagueTier.count(), bundledTiers.length + 1)
  await assertPriorTiers()
  await db.cli(['db:migrate'])
  await assertPriorTiers()
  await db.cli(['db:migrate:undo'], undoEnv)
  await db.cli(['db:migrate:undo'], undoEnv)
  await db.cli(['db:migrate:undo'], undoEnv)
  await db.cli(['db:migrate:undo'], undoEnv)
  assert.ok((await db.cli(['db:migrate:status'])).stdout.includes(`down ${tiersMigration}`))
  assert.equal(await query.tableExists('league_tiers'), false)
  assert.deepEqual(await League.findAll({ raw: true }), [storedLeague])
  assert.deepEqual(await Match.findByPk(fixture.id, { raw: true }),
    { ...fixture, ...stats, home_elo: 1050, away_elo: 1050 })
  await db.cli(['db:migrate:undo'], undoEnv)
  assert.ok((await db.cli(['db:migrate:status'])).stdout.includes(`down ${snapshotsMigration}`))
  const afterSnapshotsUndo = await query.describeTable('matches')
  for (const column of Object.keys(unknownElo)) assert.equal(afterSnapshotsUndo[column], undefined)
  assert.deepEqual(await Match.findByPk(fixture.id, { attributes: [...statColumns], raw: true }), stats)
  await assert.rejects(assertDatabaseReady(db), /db:migrate/)
  await db.cli(['db:migrate:undo'], undoEnv)
  assert.ok((await db.cli(['db:migrate:status'])).stdout.includes(`down ${statsMigration}`))
  const columnsAfterUndo = await query.describeTable('matches')
  for (const column of statColumns) assert.equal(columnsAfterUndo[column], undefined)
  await assert.rejects(db.rebuildElo(), /db:migrate/)
  await db.cli(['db:migrate'])
  assert.equal(await LeagueTier.count(), bundledTiers.length)
  assert.deepEqual(await Match.findByPk(fixture.id, { raw: true }), { ...fixture, ...unknownStats, ...unknownElo })
  assert.deepEqual(await readBatchesFor(db, fixture.id), unknownBatches)
})

test('CLI status normalizes mixed partial history and rejects gaps without rewriting it', async (t) => {
  const db = await embeddedDatabase(t)
  const { Migration, Team } = db.models
  const unrelated = '19990101000000-unrelated.cjs'
  await db.cli(['db:migrate', '--to', eloMigration])
  await Migration.update({ name: cjs(eloMigration) }, { where: { name: eloMigration } })
  await Migration.bulkCreate([{ name: cjs(initialMigration) }, { name: unrelated }, { name: accessMigration }])
  await Migration.destroy({ where: { name: cjs(eloMigration) } })
  const history = async () => (await Migration.findAll({ order: ['name'] })).map((row) => row.get().name)
  const before = await history()
  await assert.rejects(db.cli(['db:migrate:status']), /gap in app migration history/)
  assert.deepEqual(await history(), before)

  // Remove the deliberately invalid fixture and restore the actual applied prefix.
  await Migration.destroy({ where: { name: accessMigration } })
  await Migration.create({ name: cjs(eloMigration) })
  const { stdout } = await db.cli(['db:migrate:status'])
  assert.ok(stdout.includes(`up ${initialMigration}`))
  assert.ok(stdout.includes(`up ${eloMigration}`))
  assert.ok(stdout.includes(`down ${accessMigration}`))
  assert.deepEqual(await history(), [unrelated, initialMigration, eloMigration])

  const team = (await Team.create({ id: 1, name: 'Stored team', elo: 1666 })).get()
  const migrated = (await db.cli(['db:migrate'])).stdout
  assert.match(migrated, /account-access-and-team-history: migrated/)
  assert.doesNotMatch(migrated, /initial: migrating|team-elo: migrating/)
  assert.deepEqual((await Team.findByPk(team.id))!.get(), team)
  assert.deepEqual(await history(), [unrelated, ...migrations])
  await assertDatabaseReady(db)
})

test('CLI can undo converted history and reapply migrations on a disposable database', async (t) => {
  const db = await embeddedDatabase(t)
  const query = db.sequelize.getQueryInterface()
  const undoEnv = { DISPOSABLE_DB_UNDO: db.sequelize.getDatabaseName() }
  await db.cli(['db:migrate', '--to', accessMigration])
  // An undo invoked directly against old filenames should still select the latest migration.
  await db.models.Migration.update({ name: cjs(accessMigration) }, { where: { name: accessMigration } })
  await db.cli(['db:migrate:undo'], undoEnv)
  assert.ok((await db.cli(['db:migrate:status'])).stdout.includes(`down ${accessMigration}`))
  assert.equal((await query.describeTable('users')).role, undefined)
  assert.equal((await query.showIndex('matches') as { name: string }[]).some(({ name }) => name.endsWith('_team_history_idx')), false)
  await assert.rejects(assertDatabaseReady(db), /db:migrate/)
  await db.cli(['db:migrate:undo:all'], undoEnv)
  assert.equal((await query.showAllTables()).includes('users'), false)
  assert.equal((await query.showAllTables()).includes('schema_migrations'), false)
  await db.cli(['db:migrate'])
  await assertDatabaseReady(db)
})

test('fresh migrations load exactly the bundled tiers before league import and accept operator tiers', async (t) => {
  const db = await embeddedDatabase(t)
  await db.cli(['db:migrate'])
  const { League, LeagueTier } = db.models
  assert.equal(await League.count(), 0)
  assert.deepEqual(await LeagueTier.findAll({ raw: true, order: ['league_id'] }),
    bundledTiers.map(({ league_id, tier }) => ({ league_id, tier })))
  const managedTier = { league_id: 2_147_483_647, tier: 2 }
  await LeagueTier.create(managedTier)
  await assert.rejects(db.sequelize.getQueryInterface().bulkUpdate('league_tiers', { tier: 0 }, { league_id: managedTier.league_id }),
    (error) => databaseError(error).code === '23514')
  assert.deepEqual(await LeagueTier.findByPk(managedTier.league_id, { raw: true }), managedTier)
})

test('offline Elo rebuild starts a promoted club at its earlier database tier', async (t) => {
  const db = await embeddedDatabase(t)
  await db.cli(['db:migrate'])
  const { League, LeagueTier, LeagueSeason, Team, Membership, Match } = db.models
  const top = { league_id: 2_000_000_001, season: 2024 }
  const second = { league_id: 2_000_000_002, season: 2023 }
  await LeagueTier.bulkCreate([{ league_id: top.league_id, tier: 1 }, { league_id: second.league_id, tier: 2 }])
  await League.bulkCreate([top, second].map(({ league_id: id }) => ({ id, name: `Test league ${id}`, country: 'Test country' })))
  await LeagueSeason.bulkCreate([top, second])
  await Team.bulkCreate([{ id: 1, name: 'Home' }, { id: 2, name: 'Away' }])
  await Membership.bulkCreate([{ ...top, team_id: 1 }, { ...second, team_id: 1 }, { ...top, team_id: 2 }])
  await Match.create({ ...top, id: 1, kickoff_at: new Date('2024-08-12T12:00:00Z'), status: 'FT',
    home_team_id: 1, away_team_id: 2, home_goals: 1, away_goals: 0 })

  await db.rebuildElo()
  const snapshot = await Match.findByPk(1, { attributes: ['home_elo', 'away_elo'], raw: true })
  assert.deepEqual(snapshot, { home_elo: 1350, away_elo: 1500 })
})

test('sync and the offline command replay tiers from earliest recognized memberships without promotion resets', async (t) => {
  const db = await embeddedDatabase(t)
  await db.cli(['db:migrate'])
  const { Team, Match } = db.models
  const team = (id: number) => ({ id, name: `Club ${id}` })
  const [home, away] = [team(1), team(2)]
  const pairs = [
    { leagueId: 45, season: 2021, clubs: [1, 7] }, // cup before a recognized season
    { leagueId: 2, season: 2022, clubs: [2, 7] }, // international
    { leagueId: 2_147_483_647, season: 2020, clubs: [1, 7] }, // unmapped, even with a familiar name
    { leagueId: 39, season: 2024, clubs: [1, 2, 8], games: [[11, 'PEN', 4, 3], [10, 'FT', 0, 2]] as const },
    { leagueId: 41, season: 2023, clubs: [1, 3], games: [[30, 'FT', null, 0]] as const },
    { leagueId: 42, season: 2023, clubs: [4] },
    { leagueId: 43, season: 2023, clubs: [5] },
    { leagueId: 50, season: 2023, clubs: [6] },
    { leagueId: 40, season: 2023, clubs: [1, 2, 9], games: [[90, 'AET', 1, 0]] as const },
  ]
  for (const { leagueId, season, clubs, games = [] } of pairs) {
    const api: ApiFootballClient = async (endpoint) => {
      switch (endpoint) {
        case 'leagues': return [{ league: { id: leagueId, name: 'Premier League' }, country: { name: 'England' }, seasons: [{ year: season }] }]
        case 'teams': return clubs.map((id) => ({ team: team(id) }))
        case 'fixtures': return games.map(([id, short, h, a]) => ({
          fixture: { id, date: `${season}-08-12T12:00:00Z`, status: { short } }, league: { id: leagueId, season },
          teams: { home, away }, goals: { home: h, away: a },
        }))
        default: throw new Error(`Unexpected standalone sync endpoint: ${endpoint}`)
      }
    }
    await createFootballSyncService(db, api)(leagueId, season)
  }
  const readRatings = async () => (await Team.findAll({ order: ['id'] })).map((row) => row.get().elo)
  // 2023 AET win takes the tier-2 seeds to 1366/1334. 2024 then replays the loss and PEN draw in ID order.
  const afterLoss = 1366 - 32 / (1 + 10 ** ((1334 - 1366) / 400))
  const finalHome = afterLoss + 32 * (0.5 - 1 / (1 + 10 ** ((2700 - 2 * afterLoss) / 400)))
  const expected = [finalHome, 2700 - finalHome, 1200, 1050, 900, 750, 1500, 1500, 1350]
  const synced = await readRatings()
  assert.deepEqual(synced.map((rating) => Math.round(rating! * 1000)), expected.map((rating) => Math.round(rating * 1000)))

  await Match.update({ home_shots: 0, away_corners: 3 }, { where: { id: 90 } })
  const fixtures = await Match.findAll({ raw: true, order: ['id'] })
  assert.deepEqual(fixtures.map(({ id, home_elo, away_elo }) => [id, home_elo, away_elo]), [
    [10, 1366, 1334], [11, afterLoss, 1334 + (1366 - afterLoss)], [30, null, null], [90, 1350, 1350],
  ])
  await Match.update(unknownElo, { where: { id: [10, 11, 90] } })
  await Match.update({ home_elo: 1600 }, { where: { id: 30 } }) // stale snapshot on an incomplete result
  await Team.create({ ...team(10), elo: 444 }) // no membership or fixture
  await Team.update({ elo: 999 }, { where: { id: [1, 4, 7] } })
  assert.match((await db.rebuildElo()).stdout, /Team Elo rebuilt/)
  const rebuilt = await readRatings()
  assert.deepEqual(rebuilt, [...synced, 1500])
  assert.deepEqual(await Match.findAll({ raw: true, order: ['id'] }), fixtures)
  assert.match((await db.rebuildElo()).stdout, /Team Elo rebuilt/)
  assert.deepEqual(await readRatings(), rebuilt)
  assert.deepEqual(await Match.findAll({ raw: true, order: ['id'] }), fixtures)
})

test('sync links tiers by provider ID and replay picks up database edits and cleared tiers', async (t) => {
  const db = await embeddedDatabase(t)
  await db.cli(['db:migrate'])
  const { League, LeagueTier, Match, Team } = db.models
  const leagueId = 40
  const season = 2023
  const home = { id: 1, name: 'Home' }
  const away = { id: 2, name: 'Away' }
  let name = 'Championship' // Name, country and league type don't establish a tier either.
  const sync = createFootballSyncService(db, async (endpoint) => {
    switch (endpoint) {
      case 'leagues': return [{ league: { id: leagueId, name, type: 'League' }, country: { name: 'England' }, seasons: [{ year: season }] }]
      case 'teams': return [{ team: home }, { team: away }]
      case 'fixtures': return [{ fixture: { id: 1, date: '2023-08-12T12:00:00Z', status: { short: 'FT' } },
        league: { id: leagueId, season }, teams: { home, away }, goals: { home: 1, away: 0 } }]
      default: throw new Error(`Unexpected endpoint: ${endpoint}`)
    }
  })
  async function assertRatings(startingElo: number) {
    assert.deepEqual(await Match.findByPk(1, { attributes: ['home_elo', 'away_elo'], raw: true }),
      { home_elo: startingElo, away_elo: startingElo })
    assert.equal((await Team.findByPk(home.id))!.get().elo, startingElo + 16)
  }

  await sync(leagueId, season)
  assert.equal((await LeagueTier.findByPk(leagueId))!.get().tier, 2)
  await assertRatings(1350)
  await LeagueTier.update({ tier: 3 }, { where: { league_id: leagueId } })
  await db.rebuildElo()
  await assertRatings(1200)

  await LeagueTier.update({ tier: 4 }, { where: { league_id: leagueId } })
  name = 'Renamed competition'
  await sync(leagueId, season)
  assert.equal((await League.findByPk(leagueId))!.get().name, name)
  assert.equal((await LeagueTier.findByPk(leagueId))!.get().tier, 4)
  await assertRatings(1050)

  await LeagueTier.update({ tier: null }, { where: { league_id: leagueId } })
  await sync(leagueId, season)
  assert.equal((await LeagueTier.findByPk(leagueId))!.get().tier, null)
  await assertRatings(1500)
})

test('migration, JWT-protected HTTP routes, import updates and SQL rollback', async (t) => {
  const db = await embeddedDatabase(t)
  await db.cli(['db:migrate'])

  const secret = randomUUID()
  const origin = 'http://localhost:5173'
  const server = (await createApp(db, { secret, origin })).listen(0, '127.0.0.1')
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())))
  await once(server, 'listening')
  const serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const base = `${serverUrl}/api/v1`
  async function request(path: string, body?: unknown, token?: string) {
    const headers = new Headers()
    if (token) headers.set('Authorization', `Bearer ${token}`)
    if (body) headers.set('Content-Type', 'application/json')
    const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined })
    return { status: response.status, data: await apiJson(response) }
  }

  let token: string
  await t.test('signup requires exact password confirmation, stores a salted hash, and protects data with JWTs', async () => {
    assert.equal((await request('/football/overview')).status, 401)
    const phrase = randomUUID()
    const credentials = { email: '  FAN@example.com ', password: ` ${phrase} ` }
    const signup = { ...credentials, name: 'Fan' }
    for (const invalid of [
      signup,
      { ...signup, confirmPassword: 12345678 },
      { ...signup, confirmPassword: ` ${phrase}` },
      { ...signup, confirmPassword: ` ${phrase.toUpperCase()} ` },
    ]) {
      assert.deepEqual(await request('/auth/signup', invalid), {
        status: 400, data: { message: 'Check your account details.' },
      })
      assert.equal(await db.models.User.count(), 0)
    }
    const validSignup = { ...signup, confirmPassword: credentials.password }
    const signedUp = await request('/auth/signup', { ...validSignup, role: 'admin', canImportFootball: true, can_import_football: true })
    assert.equal(signedUp.status, 201)
    assert.deepEqual(Object.keys(signedUp.data).sort(), ['message', 'token'])
    assert.equal(signedUp.data.message, 'Account created successfully.')
    token = signedUp.data.token
    const stored = (await db.models.User.findOne())!.get()
    assert.match(stored.password_hash, /^scrypt-v1:[0-9a-f]{32}:[0-9a-f]{128}$/)
    assert.equal(stored.email, 'fan@example.com')
    assert.deepEqual(await request('/auth/signup', { ...validSignup, name: 'Duplicate' }), {
      status: 409, data: { message: 'An account with that email already exists.' },
    })
    assert.deepEqual(await request('/auth/login', { ...credentials, password: randomUUID() }), {
      status: 401, data: { message: 'Incorrect email or password.' },
    })
    const signedIn = await request('/auth/login', credentials)
    assert.equal(signedIn.status, 200)
    assert.deepEqual(Object.keys(signedIn.data).sort(), ['message', 'token'])
    assert.equal(signedIn.data.message, 'Signed in successfully.')
    const claims = { issuer: 'football-stats-api', audience: 'football-stats-web', subject: stored.id }
    for (const issuedToken of [token, signedIn.data.token]) {
      assert.equal(typeof issuedToken, 'string')
      const payload = jwt.verify(issuedToken, secret, { ...claims, algorithms: ['HS256'] })
      assert.ok(typeof payload !== 'string' && typeof payload.iat === 'number' && typeof payload.exp === 'number')
      assert.equal(payload.exp - payload.iat, 3600)
      assert.deepEqual(await request('/auth/me', undefined, issuedToken), {
        status: 200,
        data: {
          id: stored.id, name: 'Fan', email: 'fan@example.com', role: 'user', canImportFootball: false,
          message: 'Account details loaded.',
        },
      })
    }
    // A previously issued 30-minute token is expired at 45 minutes, even under the new issuance policy.
    const expired = jwt.sign({ iat: Math.floor(Date.now() / 1000) - 45 * 60 }, secret, { ...claims, expiresIn: '30m' })
    for (const rejectedToken of [expired, 'invalid-token']) {
      assert.deepEqual(await request('/auth/me', undefined, rejectedToken), {
        status: 401, data: { message: 'Your session is no longer valid.' },
      })
    }
    assert.deepEqual(await request('/unknown'), { status: 404, data: { message: 'Endpoint not found.' } })
    assert.deepEqual((await request('/football/overview', undefined, token)).data, { sample: false, rows: [], message: 'Football overview loaded.' })
    for (const [list, message] of [['leagues', 'Leagues loaded.'], ['teams', 'Teams loaded.'], ['matches', 'Matches loaded.']]) {
      const path = `/football/${list}`
      assert.equal((await request(path)).status, 401)
      assert.deepEqual(await request(path, undefined, token), {
        status: 200, data: { rows: [], limit: 25, offset: 0, total: 0, message },
      })
      for (const query of ['limit=0', 'limit=101', 'offset=-1', 'offset=100001', 'leagueId=0', 'season=nope']) {
        assert.equal((await request(`${path}?${query}`, undefined, token)).status, 400, `${list}: ${query}`)
      }
    }
  })

  await t.test('unversioned URLs are not aliases and do not run API middleware', async () => {
    const headers = { Authorization: `Bearer ${token}`, Origin: origin }
    for (const path of ['/api/auth/me', '/api/admin/users', '/api/football/overview']) {
      const response = await fetch(serverUrl + path, { headers })
      assert.equal(response.status, 404, path)
      assert.deepEqual(await apiJson(response), { message: 'Endpoint not found.' })
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), null)
      assert.equal(response.headers.get('Cache-Control'), null)
    }

    const response = await fetch(`${serverUrl}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
    })
    assert.equal(response.status, 404)
    assert.deepEqual(await apiJson(response), { message: 'Endpoint not found.' })
  })

  await t.test('preflight, implicit HEAD and conditional GET keep HTTP semantics and carry a result message', async () => {
    const preflight = await fetch(`${base}/football/download`, { method: 'OPTIONS', headers: {
      Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Authorization, Content-Type',
    } })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('Content-Length'), '0')
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin)
    assert.equal(preflight.headers.get('Access-Control-Allow-Methods'), 'GET,POST')
    assert.equal(preflight.headers.get('Access-Control-Allow-Headers'), 'Authorization,Content-Type')
    assert.equal(preflight.headers.get('X-Result-Message'), 'CORS preflight completed.')
    assert.equal(await preflight.text(), '')

    const headers = { Authorization: `Bearer ${token}`, Origin: origin }
    const path = `${base}/football/overview`
    const get = await fetch(path, { headers })
    assert.equal(get.status, 200)
    assert.equal(get.headers.get('X-Result-Message'), null)
    const { message } = await apiJson(get)
    const etag = get.headers.get('ETag')
    assert.ok(etag)
    const head = await fetch(path, { method: 'HEAD', headers })
    assert.equal(head.status, 200)
    for (const name of ['Content-Type', 'Content-Length', 'Cache-Control', 'ETag', 'Access-Control-Expose-Headers']) {
      assert.equal(head.headers.get(name), get.headers.get(name), name)
    }
    assert.match(head.headers.get('Access-Control-Expose-Headers') ?? '', /\bX-Result-Message\b/i)
    assert.equal(head.headers.get('X-Result-Message'), message)
    assert.equal(await head.text(), '')

    const denied = await fetch(path, { method: 'HEAD' })
    assert.equal(denied.status, 401)
    assert.equal(denied.headers.get('WWW-Authenticate'), 'Bearer')
    assert.equal(denied.headers.get('X-Result-Message'), (await request('/football/overview')).data.message)
    assert.equal(await denied.text(), '')

    const missing = await fetch(`${base}/unknown`, { method: 'HEAD' })
    assert.equal(missing.status, 404)
    assert.equal(missing.headers.get('X-Result-Message'), 'Endpoint not found.')
    assert.equal(await missing.text(), '')

    const unchanged = await fetch(path, { headers: { ...headers, 'If-None-Match': etag, 'Cache-Control': 'max-age=0' } })
    assert.equal(unchanged.status, 304)
    assert.equal(unchanged.headers.get('ETag'), etag)
    assert.equal(unchanged.headers.get('Content-Type'), null)
    assert.equal(unchanged.headers.get('X-Result-Message'), message)
    assert.equal(await unchanged.text(), '')
  })

  await t.test('parser failures and the auth rate limiter return safe JSON messages', async () => {
    for (const [body, jsonHeaders, status, message] of [
      ['{', { 'Content-Type': 'application/json' }, 400, 'Invalid JSON body.'],
      [JSON.stringify('x'.repeat(17_000)), { 'Content-Type': 'application/json' }, 413, 'Request body is too large.'],
      ['{}', { 'Content-Type': 'application/json; charset=us-ascii' }, 415, 'Unsupported request body encoding.'],
    ] as const) {
      const response = await fetch(`${base}/auth/login`, { method: 'POST', headers: jsonHeaders, body })
      assert.equal(response.status, status)
      assert.deepEqual(await apiJson(response), { message })
    }
    assert.deepEqual(await request('/football/matches/%ZZ', undefined, token), {
      status: 400, data: { message: 'Invalid URL parameter.' },
    })

    // An invalid payload reaches the limiter without a database lookup or password hashing.
    let limited = false
    for (let attempt = 0; attempt < 31; attempt += 1) {
      const response = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const data = await apiJson(response)
      if (response.status === 429) {
        assert.ok(Number(response.headers.get('Retry-After')) > 0)
        assert.deepEqual(data, { message: 'Too many authentication requests. Please try again later.' })
        limited = true
        break
      }
      assert.equal(response.status, 400)
    }
    assert.equal(limited, true)
  })

  await t.test('imports by league and season, updates scores, and preserves rows on failure', async () => {
    const home = { id: 1, name: 'Home' }
    const away = { id: 2, name: 'Away' }
    const venue = { id: 100, name: 'Stadium', city: 'London' }
    const date = '2023-08-12T12:00:00+00:00'
    let goals = 1
    let status = 'FT'
    let invalidFixture = false
    let swapTeams = false
    let providerError = false
    let omitUnplayedFixture = false
    const api = createApiFootballClient('test-provider-key', async (input, init) => {
      const url = new URL(String(input))
      assert.equal(url.origin, 'https://v3.football.api-sports.io')
      assert.equal(new Headers(init?.headers).get('x-apisports-key'), 'test-provider-key')
      assert.equal(url.searchParams.get('season'), '2023')
      assert.equal(url.searchParams.get(url.pathname === '/leagues' ? 'id' : 'league'), '39')
      const responses = {
        '/leagues': [{ league: { id: 39, name: 'Premier League' }, country: { name: 'England' }, seasons: [{ year: 2023 }] }],
        '/teams': [{ team: home, venue }, { team: away, venue: null }],
        '/fixtures': [
          { fixture: { id: 10, date, venue, status: { short: status } }, league: { id: 39, season: 2023 },
            teams: invalidFixture ? { home, away: home } : swapTeams ? { home: away, away: home } : { home, away },
            goals: { home: goals, away: 0 } },
          { fixture: { id: 11, date, venue: null, status: { short: 'NS' } }, league: { id: 39, season: 2023 },
            teams: { home: away, away: home }, goals: { home: null, away: null } },
        ],
      }
      const response = responses[url.pathname as keyof typeof responses]
      return Response.json({ errors: providerError ? { requests: 'quota exceeded' } : [], paging: { total: 1 },
        response: omitUnplayedFixture && url.pathname === '/fixtures' ? response.slice(0, 1) : response })
    })
    const sync = createFootballSyncService(db, api)
    assert.deepEqual(await sync(39, 2023), { leagueId: 39, season: 2023, teams: 2, matches: 2 })
    async function ratings() {
      const { data } = await request('/football/teams?leagueId=39', undefined, token)
      return Object.fromEntries(data.rows.map(({ name, elo }: { name: string; elo: number }) => [name, elo]))
    }
    assert.deepEqual(await ratings(), { Home: 1516, Away: 1484 })
    const stats = { home_shots: 0, away_shots: 9, home_corners: 4, away_corners: null }
    const readStats = async (id: number) => db.models.Match.findByPk(id, { attributes: [...statColumns], raw: true })
    assert.deepEqual(await readStats(10), unknownStats)
    const batches = { home: [{ type: 'Home metric', value: { shots: [0] } }], away: [{ type: 'Away metric', value: 5 }] }
    const readBatches = (id: number) => readBatchesFor(db, id)
    await db.sequelize.transaction(async (transaction) => {
      await db.models.Match.update(stats, { where: { id: [10, 11] }, transaction })
      await insertStatistics(db.models, [10, 11].flatMap((matchId) => (['home', 'away'] as const)
        .map((side) => ({ matchId, side, entries: batches[side] }))), transaction)
    })
    omitUnplayedFixture = true
    goals = 3
    await sync(39, 2023)
    assert.deepEqual(await readStats(10), stats) // upserted
    assert.deepEqual(await readStats(11), stats) // omitted, not deleted
    assert.deepEqual(await readBatches(10), batches)
    assert.deepEqual(await readBatches(11), batches)
    assert.deepEqual(await ratings(), { Home: 1516, Away: 1484 })
    const overview = await request('/football/overview', undefined, token)
    assert.deepEqual(overview.data, { sample: false, rows: [{ id: 'epl', leagueId: 39, season: 2023, league: 'Premier League', country: 'England', clubs: 2, matches: 1, goals: 3 }], message: 'Football overview loaded.' })
    assert.deepEqual((await request('/football/overview?season=2024', undefined, token)).data.rows, [])
    await db.models.LeagueSeason.create({ league_id: 39, season: 2022 })
    await db.models.Membership.create({ league_id: 39, season: 2022, team_id: away.id })
    const leaguePage = await request('/football/leagues?leagueId=39&limit=1&offset=1', undefined, token)
    assert.equal(leaguePage.status, 200)
    const { rows: leagueRows, ...leaguePagination } = leaguePage.data
    assert.deepEqual(leaguePagination, { limit: 1, offset: 1, total: 2, message: 'Leagues loaded.' })
    assert.deepEqual(leagueRows.map(({ id, season }: { id: number; season: number }) => [id, season]), [[39, 2022]])
    const leaguesBySeason = await request('/football/leagues?season=2023', undefined, token)
    assert.equal(leaguesBySeason.data.total, 1)
    assert.equal(leaguesBySeason.data.rows[0].id, 39)
    assert.deepEqual(await request('/football/leagues?leagueId=39&season=2023&offset=100000&limit=100', undefined, token), {
      status: 200, data: { rows: [], limit: 100, offset: 100000, total: 1, message: 'Leagues loaded.' },
    })

    // Three membership rows for this league across seasons still yield only two teams.
    const teamPage = await request('/football/teams?leagueId=39&limit=1&offset=1', undefined, token)
    assert.equal(teamPage.status, 200)
    const { rows: teamRows, ...teamPagination } = teamPage.data
    assert.deepEqual(teamPagination, { limit: 1, offset: 1, total: 2, message: 'Teams loaded.' })
    assert.deepEqual(teamRows.map(({ id }: { id: number }) => id), [home.id])
    const teamsBySeason = await request('/football/teams?season=2022&leagueId=39', undefined, token)
    assert.equal(teamsBySeason.data.total, 1)
    assert.deepEqual(teamsBySeason.data.rows.map(({ id }: { id: number }) => id), [away.id])
    assert.deepEqual(await request('/football/teams?leagueId=39&limit=1&offset=100', undefined, token), {
      status: 200, data: { rows: [], limit: 1, offset: 100, total: 2, message: 'Teams loaded.' },
    })
    const matches = await request('/football/matches?leagueId=39&season=2023&limit=1&offset=1', undefined, token)
    assert.equal(matches.data.rows.length, 1)
    assert.equal(matches.data.total, 2)
    assert.equal(matches.data.rows[0].homeGoals, 3)
    assert.equal(matches.data.rows[0].leagueName, 'Premier League')
    assert.equal(matches.data.rows[0].homeElo, 1500) // current rating is 1516
    assert.equal(matches.data.rows[0].awayElo, 1500)
    const detailPath = '/football/matches/10'
    assert.deepEqual(await request(detailPath, undefined, token), { status: 200, data: {
      id: 10, leagueId: 39, leagueName: 'Premier League', leagueCountry: 'England', season: 2023,
      venueId: 100, venueName: 'Stadium', venueCity: 'London', kickoffAt: '2023-08-12T12:00:00.000Z', round: null, status: 'FT',
      homeTeamId: 1, homeTeam: 'Home', homeLogoUrl: null, awayTeamId: 2, awayTeam: 'Away', awayLogoUrl: null,
      homeGoals: 3, awayGoals: 0, homeElo: 1500, awayElo: 1500, homeShots: 0, awayShots: 9, homeCorners: 4, awayCorners: null,
      homeStatistics: batches.home, awayStatistics: batches.away,
      message: 'Match details loaded.',
    } })
    assert.equal((await request(detailPath)).status, 401)
    assert.equal((await request(detailPath, undefined, 'invalid')).status, 401)
    assert.equal((await request('/football/matches/2147483647', undefined, token)).status, 404)
    for (const invalid of ['0', '-1', '1.5', 'abc', '2147483648', '10?limit=1', '10?unknown=']) {
      assert.equal((await request(`/football/matches/${invalid}`, undefined, token)).status, 400)
    }
    const from = encodeURIComponent('2023-08-12T14:00:00+02:00')
    const to = encodeURIComponent('2023-08-12T14:01:00+02:00')
    assert.equal((await request(`/football/matches?from=${from}&to=${to}`, undefined, token)).data.rows.length, 2)
    assert.deepEqual((await request(`/football/matches?to=${from}`, undefined, token)).data.rows, [])
    assert.equal((await request(`/football/matches?from=${to}&to=${from}`, undefined, token)).status, 400)
    assert.equal((await request('/football/matches?from=yesterday', undefined, token)).status, 400)
    assert.equal((await request('/football/matches?limit=101', undefined, token)).status, 400)

    const syncedAt = async () => (await db.models.LeagueSeason.findOne({ where: { league_id: 39, season: 2023 } }))?.get().synced_at
    const before = await syncedAt()
    invalidFixture = true
    await assert.rejects(sync(39, 2023), (error) => databaseError(error).code === '23514')
    assert.deepEqual(await syncedAt(), before)
    providerError = true
    await assert.rejects(sync(39, 2023), /rejected \/leagues/)
    assert.deepEqual((await request('/football/overview', undefined, token)).data, overview.data)

    invalidFixture = false
    providerError = false
    goals = 0
    await sync(39, 2023)
    assert.deepEqual(await ratings(), { Home: 1500, Away: 1500 })
    status = 'PST' // ineligible even with scores still present
    await sync(39, 2023)
    assert.deepEqual(await db.models.Match.findByPk(10, { attributes: Object.keys(unknownElo), raw: true }), unknownElo)
    const postponed = await request(detailPath, undefined, token)
    assert.equal(postponed.status, 200)
    assert.deepEqual([postponed.data.status, postponed.data.homeElo, postponed.data.awayElo], ['PST', null, null])
    assert.deepEqual(await readStats(10), stats)
    status = 'FT'
    await sync(39, 2023)
    assert.deepEqual(await db.models.Match.findByPk(10, { attributes: Object.keys(unknownElo), raw: true }), { home_elo: 1500, away_elo: 1500 })
    swapTeams = true
    await sync(39, 2023)
    assert.equal((await db.models.Match.findByPk(10))!.get().home_team_id, away.id)
    assert.deepEqual(await readBatches(10), unknownBatches)
    assert.equal(await db.models.MatchStatistic.count({ where: { match_id: 10 } }), 0)
    assert.equal(await db.models.MatchStatisticValue.count({ where: { match_id: 10 } }), 0)
    assert.deepEqual(await readStats(10), stats) // Legacy columns retain their existing fill-only behavior.
    assert.deepEqual(await readBatches(11), batches)
  })
})

test('Football API supports delegated imports, downloads and team profile history', async (t) => {
  const previousSeasons = process.env.FOOTBALL_IMPORT_SEASONS
  process.env.FOOTBALL_IMPORT_SEASONS = '2024,2023,2022'
  t.after(() => {
    if (previousSeasons === undefined) delete process.env.FOOTBALL_IMPORT_SEASONS
    else process.env.FOOTBALL_IMPORT_SEASONS = previousSeasons
  })
  const db = await embeddedDatabase(t)
  await db.cli(['db:migrate'])
  const secret = randomUUID()
  const origin = 'http://localhost:5173'

  async function start(footballImport?: NonNullable<Parameters<typeof createApp>[1]['footballImport']>) {
    const server = (await createApp(db, { secret, origin, footballImport })).listen(0, '127.0.0.1')
    t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())))
    await once(server, 'listening')
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`
    function raw(path: string, token?: string, init?: RequestInit) {
      const headers = new Headers(init?.headers)
      if (token) headers.set('Authorization', `Bearer ${token}`)
      return fetch(base + path, { ...init, headers })
    }
    async function request(path: string, token?: string, init?: RequestInit) {
      const response = await raw(path, token, init)
      return { status: response.status, data: await apiJson(response) }
    }
    return {
      get: request,
      post: (path: string, token?: string, body?: unknown) => request(path, token, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }),
      download: (token?: string, body?: unknown) => raw('/football/download', token, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
      }),
    }
  }

  const disabled = await start()
  async function signup(email: string) {
    const password = randomUUID()
    const { status, data } = await disabled.post('/auth/signup', undefined, { name: 'Fan', email, password, confirmPassword: password })
    assert.equal(status, 201)
    return data.token as string
  }
  const token = await signup('importer@example.test')
  const otherToken = await signup('reader@example.test')
  const { data: { message: accountMessage, ...me } } = await disabled.get('/auth/me', token)
  assert.equal(accountMessage, 'Account details loaded.')
  const adminEnv = { ADMIN_EMAIL: '  ADMIN@example.test ', ADMIN_PASSWORD: ` ${randomUUID()} ` }
  // Bootstrap just the account fixture so the API tests start without league metadata.
  await db.cli(['db:seed', '--seed', adminSeeder], adminEnv)
  const adminLogin = await disabled.post('/auth/login', undefined, { email: adminEnv.ADMIN_EMAIL, password: adminEnv.ADMIN_PASSWORD })
  assert.equal(adminLogin.status, 200)
  const adminToken = adminLogin.data.token as string
  const { data: { message: adminMessage, ...admin } } = await disabled.get('/auth/me', adminToken)
  assert.equal(adminMessage, accountMessage)
  assert.deepEqual(admin, { id: admin.id, name: 'Administrator', email: 'admin@example.test', role: 'admin', canImportFootball: true })
  assert.equal((await db.models.User.findByPk(admin.id))!.get().can_import_football, false)
  const access = `/admin/users/${me.id}/import-access`

  const calls: [string, string, string][] = []
  const statisticsCalls: string[] = []
  const statistic = (id: number, shots: number | null, corners: number) => ({ team: { id }, statistics: [
    { type: 'Shots on Goal', value: 1 }, { type: 'Total Shots', value: shots }, { type: 'Corner Kicks', value: corners },
  ] })
  const statisticsBatch = (fixture: string, response: unknown[], errors: unknown = []) => Response.json({
    get: 'fixtures/statistics', parameters: { fixture }, response, errors, results: response.length, paging: { current: 1, total: 1 },
  })
  const completeStatistics = [statistic(4, 21, 7), statistic(3, 14, 0)]
  let statisticsResponse = (id: string): Response | Promise<Response> => statisticsBatch(id, completeStatistics)
  const statisticsApi = createApiFootballClient('test-provider-key', async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin + url.pathname, 'https://v3.football.api-sports.io/fixtures/statistics')
    assert.equal(init?.method ?? 'GET', 'GET')
    assert.deepEqual([...url.searchParams.keys()], ['fixture'])
    const id = url.searchParams.get('fixture')!
    statisticsCalls.push(id)
    return statisticsResponse(id)
  })
  const profileCalls: string[] = []
  let profileResponse: () => Response | Promise<Response> = () => Response.json({ errors: [], paging: { current: 1, total: 1 }, results: 0, response: [] })
  const profileApi = createApiFootballClient('test-provider-key', async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://v3.football.api-sports.io')
    assert.equal(init?.method ?? 'GET', 'GET')
    profileCalls.push(url.pathname + url.search)
    return profileResponse()
  })
  let upstreamFailure = true
  let invalidFixture = false
  let exportLeagueName = 'Líga, "Élite"'
  let exportGoals = 2
  let exportVenueId: unknown = 0
  let exportFailure = false
  let exportGate: { reached: () => void; release: Promise<void> } | undefined
  const providerReached = Promise.withResolvers<void>()
  const releaseProvider = Promise.withResolvers<void>()
  t.after(() => releaseProvider.resolve())
  const home = { id: 1, name: 'Home' }
  const away = { id: 2, name: 'Away' }
  const cupId = 2 // UEFA Champions League, not one of the CLI defaults.
  const api: ApiFootballClient = async (endpoint, params, timeoutMs) => {
    if (endpoint === 'fixtures/statistics') return statisticsApi(endpoint, params, timeoutMs)
    if (params.team) return profileApi(endpoint, params, timeoutMs)
    const id = params.id ?? params.league
    calls.push([endpoint, id, params.season])
    if (upstreamFailure) throw new Error('sensitive fake upstream response')
    if (id === String(cupId)) {
      if (endpoint === 'leagues') {
        return [{ league: { id: cupId, name: 'UEFA Champions League' }, country: { name: 'World' }, seasons: [{ year: Number(params.season) }] }]
      }
      return endpoint === 'teams' ? [{ team: home }, { team: away }] : []
    }
    if (id === '140') {
      const exportHome = { id: 3, name: 'Club "Élite", FC', country: ' \t=1+1' }
      const exportAway = { id: 4, name: 'Visitors' }
      if (endpoint === 'leagues') {
        exportGate?.reached()
        await exportGate?.release
        return [{ league: { id: 140, name: exportLeagueName }, country: { name: 'Spain' }, seasons: [{ year: 2023 }] }]
      }
      if (endpoint === 'teams') return [{ team: exportHome }, { team: exportAway, venue: { id: 0 } }]
      if (exportFailure) throw new Error('sensitive fake upstream response')
      return [
        { fixture: { id: 20, date: '2023-08-12T14:00:00+02:00', venue: { id: 200, name: 'Stadium', city: 'Madrid' }, status: { short: 'FT' } },
          league: { id: 140, season: 2023, round: 'Round "A",\r\nSecond line' },
          teams: { home: exportHome, away: invalidFixture ? exportHome : exportAway }, goals: { home: exportGoals, away: 1 } },
        { fixture: { id: 21, date: '2023-08-12T15:00:00+02:00', venue: { id: exportVenueId }, status: { short: 'NS' } },
          league: { id: 140, season: 2023 }, teams: { home: exportAway, away: exportHome }, goals: { home: null, away: null } },
      ]
    }
    if (endpoint === 'leagues') {
      if (params.season === '2023') {
        providerReached.resolve()
        await releaseProvider.promise
      }
      return [{ league: { id: Number(id), name: 'Premier League' }, country: { name: 'England' }, seasons: [{ year: Number(params.season) }] }]
    }
    if (endpoint === 'teams') return [{ team: home }, { team: away }]
    return params.season === '2021' && !invalidFixture ? [] : [{
      fixture: { id: 10, date: `${params.season}-08-12T12:00:00Z`, status: { short: 'FT' } },
      league: { id: Number(id), season: Number(params.season) },
      teams: { home, away: invalidFixture ? home : away }, goals: { home: 2, away: 1 },
    }]
  }
  const app = await start({ api })
  const currentYear = new Date().getUTCFullYear()
  const seasons = Array.from({ length: currentYear - 2019 + 1 }, (_, index) => currentYear - index)
  const outsideSeasons = [2018, currentYear + 1]
  const options = '/football/import-options'
  const endpoint = '/football/import'
  const pair = { leagueId: 39, season: 2023 }
  const selection = '?leagueId=39&season=2023&limit=1&offset=0'
  const leagues = (await checkedInCatalog()).map(({ id, name, country }) => ({ id, name, country })).sort((a, b) => a.id - b.id)
  const customLeagueId = 2_147_483_647
  assert.ok(!leagues.some(({ id }) => id === customLeagueId))
  await t.test('admin routes enforce DB-backed authorization and changes apply to the same bearer token', async () => {
    const forgedClaims = jwt.sign({ role: 'admin', canImportFootball: true }, secret, {
      expiresIn: '5m', issuer: 'football-stats-api', audience: 'football-stats-web', subject: me.id,
    })
    assert.equal((await app.get('/admin/users')).status, 401)
    assert.equal((await app.post(access, undefined, { enabled: true })).status, 401)
    assert.deepEqual(await app.get('/admin/users', forgedClaims), { status: 403, data: { message: 'Administrator access is required.' } })
    assert.equal((await app.post(access, forgedClaims, { enabled: true })).status, 403)
    assert.deepEqual((await app.get('/auth/me', forgedClaims)).data, { ...me, message: accountMessage })
    assert.equal((await app.post(endpoint, forgedClaims, pair)).status, 403)
    const { data: { message: readerMessage, ...reader } } = await app.get('/auth/me', otherToken)
    assert.equal(readerMessage, accountMessage)
    assert.deepEqual(await app.get('/admin/users', adminToken), { status: 200, data: { rows: [admin, me, reader], limit: 25, offset: 0, total: 3, message: 'Users loaded.' } })
    assert.deepEqual(await app.get('/admin/users?limit=1&offset=1', adminToken), {
      status: 200, data: { rows: [me], limit: 1, offset: 1, total: 3, message: 'Users loaded.' },
    })
    assert.deepEqual(await app.get('/admin/users?offset=100000', adminToken), {
      status: 200, data: { rows: [], limit: 25, offset: 100000, total: 3, message: 'Users loaded.' },
    })
    for (const query of ['limit=101', 'limit=0', 'offset=-1', 'limit=1&limit=2']) {
      assert.equal((await app.get(`/admin/users?${query}`, adminToken)).status, 400)
    }
    for (const body of [{}, { enabled: 'true' }, { enabled: true, role: 'admin' }]) {
      assert.equal((await app.post(access, adminToken, body)).status, 400)
    }
    assert.equal((await app.post('/admin/users/nope/import-access', adminToken, { enabled: true })).status, 400)
    assert.equal((await app.post('/admin/users/%ZZ/import-access', adminToken, { enabled: true })).status, 400)
    assert.equal((await app.post(`/admin/users/${randomUUID()}/import-access`, adminToken, { enabled: true })).status, 404)
    assert.equal((await app.post(`/admin/users/${admin.id}/import-access`, adminToken, { enabled: false })).status, 409)
    assert.equal((await app.get(options, adminToken)).data.canImport, true)
    assert.equal((await disabled.get(options, adminToken)).data.canImport, false)
    assert.equal((await disabled.post(endpoint, adminToken, pair)).status, 503)
    assert.equal((await app.get(options, token)).data.canImport, false)
    const granted = { ...me, canImportFootball: true }
    assert.deepEqual(await app.post(access, adminToken, { enabled: true }), { status: 200, data: { ...granted, message: 'Football import access granted.' } })
    assert.deepEqual((await app.get('/auth/me', token)).data, { ...granted, message: accountMessage })
    assert.equal((await app.get(options, token)).data.canImport, true)
  })
  await t.test('import options return the complete ordered catalog before seeding, even without a key or grant', async () => {
    assert.equal(await db.models.League.count(), 0)
    assert.equal((await app.get(options)).status, 401)
    assert.equal((await app.get(options, 'invalid')).status, 401)
    const catalog = { leagues, seasons, message: 'Football import options loaded.' }
    assert.deepEqual(await app.get(options, token), { status: 200, data: { canImport: true, ...catalog } })
    assert.deepEqual(await app.get(options, otherToken), { status: 200, data: { canImport: false, ...catalog } })
    assert.deepEqual(await disabled.get(options, token), { status: 200, data: { canImport: false, ...catalog } })
    assert.deepEqual(await disabled.get(options, otherToken), { status: 200, data: { canImport: false, ...catalog } })
    assert.deepEqual(calls, [])
  })
  assert.equal((await app.post(endpoint, undefined, pair)).status, 401)
  assert.equal((await app.post(endpoint, 'invalid', pair)).status, 401)
  assert.equal((await app.post(endpoint, otherToken, pair)).status, 403)
  assert.equal((await disabled.post(endpoint, otherToken, pair)).status, 403)
  const unavailable = await disabled.post(endpoint, token, pair)
  assert.equal(unavailable.status, 503)
  assert.match(unavailable.data.message, /ask the administrator/i)
  for (const body of [undefined, null, [], {}, { leagueId: 39 }, { season: 2023 }, { ...pair, refresh: true },
    { ...pair, leagueId: '39' }, { ...pair, season: '2023' }, { ...pair, season: 2023.5 },
    { ...pair, leagueId: customLeagueId }, ...outsideSeasons.map((season) => ({ ...pair, season }))]) {
    const response = await app.post(endpoint, token, body)
    assert.equal(response.status, 400, JSON.stringify(body))
    assert.deepEqual(Object.keys(response.data), ['message'])
  }
  assert.deepEqual(await app.get(endpoint, token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' }),
    { status: 400, data: { message: 'Invalid JSON body.' } })
  assert.equal(calls.length, 0)
  assert.deepEqual((await app.get('/football/leagues', token)).data.rows, [])
  assert.deepEqual((await app.get('/football/overview', token)).data, { sample: false, rows: [], message: 'Football overview loaded.' })

  const failed = await app.post(endpoint, token, pair)
  assert.equal(failed.status, 502)
  assert.deepEqual(Object.keys(failed.data), ['message'])
  assert.doesNotMatch(failed.data.message, /sensitive fake upstream response/)
  assert.equal(await db.models.LeagueSeason.count(), 0)

  upstreamFailure = false
  calls.length = 0
  const first = app.post(endpoint, token, pair)
  await Promise.race([providerReached.promise, first.then((response) => { throw new Error(`Import did not reach provider: ${response.status}`) })])
  const duplicate = app.post(endpoint, token, pair)
  try {
    const busy = await app.post(endpoint, token, { ...pair, season: 2021 })
    assert.equal(busy.status, 503)
    assert.match(busy.data.message, /wait .* then try again/i)
    const refresh = await app.download(token, { ...pair, dataset: 'matches', source: 'provider' })
    assert.equal(refresh.status, 503)
    assert.equal(refresh.headers.get('Content-Disposition'), null)
    assert.equal(refresh.headers.get('X-Result-Message'), null)
    await apiJson(refresh)
    assert.deepEqual((await app.get('/football/matches' + selection, token)).data.rows, [])
  } finally {
    releaseProvider.resolve()
  }
  const importedMessage = 'Football data imported successfully.'
  const alreadySavedMessage = 'Football data is already saved for this league and season.'
  assert.deepEqual(await first, { status: 200, data: { ...pair, imported: true, message: importedMessage } })
  // A duplicate dispatched during the first request can either join it or observe the committed row.
  const joined = await duplicate
  assert.deepEqual(joined, { status: 200, data: { ...pair, imported: joined.data.imported, message: joined.data.imported ? importedMessage : alreadySavedMessage } })
  assert.equal(typeof joined.data.imported, 'boolean')
  assert.deepEqual(await app.post(endpoint, token, pair), { status: 200, data: { ...pair, imported: false, message: alreadySavedMessage } })
  assert.deepEqual(calls, [['leagues', '39', '2023'], ['teams', '39', '2023'], ['fixtures', '39', '2023']])
  assert.deepEqual(statisticsCalls, []) // Legacy web import never enriches fixtures.

  // Reads work for a non-importer, even on an API instance with no provider configured.
  const matches = await disabled.get('/football/matches' + selection, otherToken)
  assert.equal(matches.status, 200)
  assert.equal(matches.data.limit, 1)
  assert.deepEqual(matches.data.rows.map(({ id, homeGoals, awayGoals }: { id: number; homeGoals: number; awayGoals: number }) =>
    [id, homeGoals, awayGoals]), [[10, 2, 1]])
  assert.deepEqual((await disabled.get('/football/teams' + selection, otherToken)).data.rows.map(({ name }: { name: string }) => name), ['Away'])
  assert.deepEqual((await disabled.get('/football/leagues' + selection, otherToken)).data.rows.map(({ id, season }: { id: number; season: number }) =>
    [id, season]), [[39, 2023]])
  assert.deepEqual((await disabled.get('/football/overview', otherToken)).data, {
    sample: false, rows: [{ id: 'epl', leagueId: 39, season: 2023, league: 'Premier League', country: 'England', clubs: 2, matches: 1, goals: 3 }],
    message: 'Football overview loaded.',
  })

  const zeroFixtures = { ...pair, season: 2021 }
  invalidFixture = true
  assert.deepEqual(await app.post(endpoint, token, zeroFixtures), { status: 500, data: { message: 'Internal server error.' } })
  assert.deepEqual((await app.get('/football/leagues?leagueId=39&season=2021', token)).data.rows, [])
  invalidFixture = false
  assert.deepEqual(await app.post(endpoint, token, zeroFixtures), { status: 200, data: { ...zeroFixtures, imported: true, message: importedMessage } })
  assert.deepEqual((await app.get('/football/matches?leagueId=39&season=2021', token)).data.rows, [])
  assert.equal((await app.get('/football/leagues?leagueId=39&season=2021', token)).data.rows.length, 1)
  assert.deepEqual(await app.post(endpoint, token, zeroFixtures), { status: 200, data: { ...zeroFixtures, imported: false, message: alreadySavedMessage } })
  assert.equal(calls.length, 9)

  const download = { leagueId: 140, season: 2023, dataset: 'matches', source: 'provider' }
  const saved = { ...download, source: 'saved' }
  const matchHeader = 'id,leagueId,season,kickoffAt,round,status,venueId,homeTeamId,homeTeam,awayTeamId,awayTeam,homeGoals,awayGoals'
  const teamHeader = 'id,name,country,logoUrl,venueId,elo'
  const { League, LeagueSeason, Match, Membership, Team, Venue } = db.models
  async function jsonError(response: Response, status: number) {
    assert.equal(response.status, status)
    assert.equal(response.headers.get('Content-Disposition'), null)
    assert.equal(response.headers.get('X-Result-Message'), null)
    const data = await apiJson(response)
    assert.deepEqual(Object.keys(data), ['message'])
    return data.message as string
  }
  async function csvFile(response: Response, filename: string) {
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Content-Type'), 'text/csv; charset=utf-8')
    assert.equal(response.headers.get('Content-Disposition'), `attachment; filename="${filename}"`)
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin)
    assert.equal(response.headers.get('X-Result-Message'), 'CSV download is ready.')
    assert.deepEqual(response.headers.get('Access-Control-Expose-Headers')?.toLowerCase().split(',').map((name) => name.trim()).sort(),
      ['content-disposition', 'x-result-message'])
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(bytes.subarray(0, 3).toString('hex'), 'efbbbf')
    return bytes.subarray(3).toString('utf8')
  }

  await t.test('validates a strict download body and authorizes each source before any provider access', async () => {
    calls.length = 0
    await jsonError(await app.download(undefined, download), 401)
    await jsonError(await app.download('invalid', saved), 401)
    await jsonError(await app.download(otherToken, download), 403)
    await jsonError(await disabled.download(token, download), 503)
    await jsonError(await app.download(otherToken, saved), 404)
    for (const body of [undefined, null, [], pair, { ...download, source: undefined }, { ...download, dataset: undefined },
      { ...download, dataset: 'all' }, { ...download, source: 'cache' }, { ...download, extra: true },
      { ...download, leagueId: '140' }, { ...download, leagueId: 0 }, { ...download, leagueId: 1.5 },
      { ...download, leagueId: 2_147_483_648 }, { ...download, leagueId: customLeagueId },
      ...outsideSeasons.map((season) => ({ ...download, season })),
      { ...saved, season: '2023' }, { ...saved, season: 1899 }, { ...saved, season: 10000 }]) {
      await jsonError(await app.download(token, body), 400)
    }
    assert.deepEqual(calls, [])
    assert.equal(await League.findByPk(140), null)
  })

  const filename = 'liga-elite-2023-matches.csv'
  const expected = (goals: number) => `${matchHeader}\r\n` +
    '"21","140","2023","2023-08-12T13:00:00.000Z","","NS","","4","Visitors","3","Club ""Élite"", FC","",""\r\n' +
    `"20","140","2023","2023-08-12T12:00:00.000Z","Round ""A"",\r\nSecond line","FT","200","3","Club ""Élite"", FC","4","Visitors","${goals}","1"\r\n`

  await t.test('provider download preserves fixtures with known and zero venue IDs in the database and CSV', async () => {
    assert.equal(await csvFile(await app.download(adminToken, download), filename), expected(2))
    assert.deepEqual(calls, [['leagues', '140', '2023'], ['teams', '140', '2023'], ['fixtures', '140', '2023']])
    assert.deepEqual(statisticsCalls, ['20'])
    const { status, data } = await app.get('/football/matches/20', otherToken)
    assert.equal(status, 200)
    assert.deepEqual([data.homeShots, data.awayShots, data.homeCorners, data.awayCorners], [14, 21, 0, 7])
    assert.equal(await LeagueSeason.count({ where: { league_id: 140, season: 2023 } }), 1)
    assert.equal((await Match.findByPk(20))?.get().home_goals, 2)
    assert.equal((await Match.findByPk(20))?.get().venue_id, 200)
    assert.equal((await Match.findByPk(21))?.get().venue_id, null)
    assert.equal((await Venue.findByPk(200))?.get().name, 'Stadium')
    assert.equal(await Venue.findByPk(0), null)
    assert.equal((await Team.findByPk(4))?.get().venue_id, null)
    assert.equal(Math.round((await Team.findByPk(3))!.get().elo!), 1516)
  })

  await t.test('invalid provider venue IDs reject a refresh without changing saved data', async () => {
    const syncedAt = async () => (await LeagueSeason.findOne({ where: { league_id: 140, season: 2023 } }))?.get().synced_at
    const before = await syncedAt()
    exportLeagueName = 'Uncommitted name'
    exportGoals = 4
    try {
      for (const id of [-1, 1.5, '0', '200', 2_147_483_648]) {
        exportVenueId = id
        await jsonError(await app.download(adminToken, download), 502)
        assert.deepEqual(await syncedAt(), before)
        assert.equal(await csvFile(await app.download(otherToken, saved), filename), expected(2))
      }
    } finally {
      exportVenueId = 0
      exportLeagueName = 'Líga, "Élite"'
      exportGoals = 2
    }
  })

  await t.test('provider refresh never falls back to old CSV; saved reads do not wait for or call the provider', async () => {
    calls.length = 0
    exportGoals = 0
    const reached = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    exportGate = { reached: reached.resolve, release: release.promise }
    const refresh = app.download(token, download)
    try {
      await Promise.race([reached.promise, refresh.then((response) => { throw new Error(`Refresh did not reach provider: ${response.status}`) })])
      await jsonError(await app.download(token, { ...download, leagueId: 39 }), 503)
      assert.equal((await app.post(endpoint, token, { leagueId: 140, season: 2023 })).status, 503)
      assert.equal(await csvFile(await app.download(otherToken, saved), filename), expected(2))
      assert.equal((await app.get('/football/teams/3/profile', adminToken)).data.historySource, 'saved')
      assert.deepEqual(profileCalls, [])
      assert.deepEqual(calls, [['leagues', '140', '2023']])
    } finally {
      exportGate = undefined
      release.resolve()
    }
    assert.equal(await csvFile(await refresh, filename), expected(0))
    assert.equal(calls.length, 3)
    assert.equal((await Match.findByPk(20))?.get().home_goals, 0)
    const before = (await LeagueSeason.findOne({ where: { league_id: 140, season: 2023 } }))?.get().synced_at

    exportLeagueName = 'Uncommitted name'
    exportFailure = true
    assert.doesNotMatch(await jsonError(await app.download(token, download), 502), /sensitive fake upstream response/)
    exportFailure = false
    invalidFixture = true
    await jsonError(await app.download(token, download), 500)
    invalidFixture = false
    assert.deepEqual((await LeagueSeason.findOne({ where: { league_id: 140, season: 2023 } }))?.get().synced_at, before)
    assert.equal((await League.findByPk(140))?.get().name, 'Líga, "Élite"')
    exportLeagueName = 'Líga, "Élite"'
    assert.equal(await csvFile(await disabled.download(otherToken, saved), filename), expected(0))
    const teams = await csvFile(await app.download(otherToken, { ...saved, dataset: 'teams' }), 'liga-elite-2023-teams.csv')
    assert.equal(teams, `${teamHeader}\r\n"3","Club ""Élite"", FC","' \t=1+1","","","1484"\r\n"4","Visitors","","","","1516"\r\n`)
    assert.equal(calls.length, 9)
    assert.deepEqual(statisticsCalls, ['20']) // Complete fixture, saved downloads, and failed base syncs make no calls.
  })

  await t.test('provider downloads coalesce across datasets, enrich retained fixtures, and stop on a quota envelope', async () => {
    const otherSeason = { league_id: 140, season: 2022 }
    await LeagueSeason.create(otherSeason)
    await Membership.bulkCreate([3, 4].map((team_id) => ({ ...otherSeason, team_id })))
    // These fixtures are omitted from the next provider /fixtures batch but still saved.
    const retained = { ...otherSeason, season: 2023, home_team_id: 3, away_team_id: 4,
      kickoff_at: new Date('2023-08-12T14:00:00Z'), home_goals: null, away_goals: null }
    const added = [19, 22, 23, 24, 25, 26]
    await Match.bulkCreate([
      { ...retained, id: 19, status: 'FT', home_shots: 0, away_shots: 1, home_corners: 2, away_corners: 3 },
      { ...retained, id: 22, status: 'AET', home_corners: 0 },
      { ...retained, id: 23, status: 'PEN' },
      { ...retained, id: 24, status: 'FT' },
      { ...retained, id: 25, status: 'FT' },
      { ...retained, ...otherSeason, id: 26, status: 'FT' },
    ])
    const snapshot = (id: number) => Match.findByPk(id, { attributes: [...statColumns], raw: true })
    const reached = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const before = calls.length
    const beforeStats = statisticsCalls.length
    statisticsResponse = async (id) => {
      if (id === '19') return statisticsBatch(id, [statistic(4, 9, 4), statistic(3, 10, 9)])
      if (id === '22') {
        reached.resolve()
        await release.promise
        return statisticsBatch(id, [statistic(3, 10, 9), statistic(4, null, 4)])
      }
      if (id === '23') return statisticsBatch(id, [])
      if (id === '24') return statisticsBatch(id, [], { requests: 'Daily quota exceeded' })
      return statisticsBatch(id, completeStatistics)
    }
    const teams = app.download(token, { ...download, dataset: 'teams' })
    let matches: Promise<Response> | undefined
    try {
      await Promise.race([reached.promise, teams.then(({ status }) => { throw new Error(`No statistics call: ${status}`) })])
      matches = app.download(adminToken, download)
      await jsonError(await app.download(adminToken, { ...download, leagueId: 39 }), 503)
      const postStats = (id: number) => app.get(`/football/matches/${id}/statistics`, adminToken, { method: 'POST' })
      assert.equal((await postStats(22)).status, 503)
      assert.equal((await postStats(10)).status, 503)
      assert.equal((await postStats(20)).data.outcome, 'complete')
      assert.match(await csvFile(await app.download(otherToken, saved), filename), /^id,leagueId,season,/)
      assert.deepEqual(statisticsCalls.slice(beforeStats), ['19', '22'])
      await db.sequelize.transaction(async (transaction) => {
        await lockFootballWrites(db, transaction)
        await Match.update({ home_shots: 18 }, { where: { id: 22 }, transaction })
      })
      release.resolve()
      assert.match(await csvFile(await teams, 'liga-elite-2023-teams.csv'), /^id,name,country,logoUrl,venueId,elo\r\n/)
      assert.match(await csvFile(await matches, filename), /^id,leagueId,season,/)
      assert.deepEqual(calls.slice(before), [['leagues', '140', '2023'], ['teams', '140', '2023'], ['fixtures', '140', '2023']])
      assert.deepEqual(statisticsCalls.slice(beforeStats), ['19', '22', '23', '24'])
      assert.deepEqual(await snapshot(19), { home_shots: 0, away_shots: 1, home_corners: 2, away_corners: 3 })
      const captured = await readBatchesFor(db, 19)
      assert.deepEqual(captured, { home: statistic(3, 10, 9).statistics, away: statistic(4, 9, 4).statistics })
      assert.deepEqual(await snapshot(22), { home_shots: 18, away_shots: null, home_corners: 0, away_corners: 4 })
      for (const id of [10, 21, 23, 24, 25, 26]) assert.deepEqual(await snapshot(id), unknownStats)
      assert.deepEqual(await snapshot(20), { home_shots: 14, away_shots: 21, home_corners: 0, away_corners: 7 })
      assert.match(await csvFile(await app.download(adminToken, download), filename), /^id,leagueId,season,/)
      assert.deepEqual(statisticsCalls.slice(beforeStats + 4), ['22', '23', '24']) // Captured fixture skipped on reimport.
    } finally {
      release.resolve()
      await Promise.allSettled([teams, matches])
      statisticsResponse = (id) => statisticsBatch(id, completeStatistics)
      await Match.destroy({ where: { id: added } })
      await Membership.destroy({ where: otherSeason })
      await LeagueSeason.destroy({ where: otherSeason })
    }
  })

  await t.test('revoking access blocks provider requests but not saved CSV on the same token', async () => {
    const before = calls.length
    assert.deepEqual(await app.post(access, adminToken, { enabled: false }), { status: 200, data: { ...me, message: 'Football import access revoked.' } })
    assert.deepEqual((await app.get('/auth/me', token)).data, { ...me, message: accountMessage })
    assert.equal((await app.get(options, token)).data.canImport, false)
    assert.equal((await app.post(endpoint, token, pair)).status, 403)
    await jsonError(await app.download(token, download), 403)
    assert.equal(await csvFile(await app.download(token, saved), filename), expected(0))
    assert.equal(calls.length, before)
  })

  await t.test('saved CSV supports custom pairs, empty datasets and more rows than a list page', async () => {
    const custom = { league_id: customLeagueId, season: 1999 }
    await League.create({ id: custom.league_id, name: '東京', country: 'Japan' })
    await LeagueSeason.create(custom)
    await LeagueSeason.create({ ...custom, season: 1998 })
    await Membership.bulkCreate([1, 2].map((team_id) => ({ ...custom, team_id })))
    await Match.bulkCreate(Array.from({ length: 105 }, (_, index) => ({
      ...custom, id: index + 1000, home_team_id: 1, away_team_id: 2,
      kickoff_at: new Date('1999-08-12T12:00:00Z'), status: 'NS', home_goals: null, away_goals: null,
    })))
    const customDownload = { ...saved, leagueId: custom.league_id, season: custom.season }
    const lastPage = await disabled.get(`/football/matches?leagueId=${custom.league_id}&season=1999&limit=25&offset=100`, otherToken)
    assert.equal(lastPage.status, 200)
    assert.equal(lastPage.data.total, 105)
    assert.deepEqual(lastPage.data.rows.map(({ id }: { id: number }) => id), [1004, 1003, 1002, 1001, 1000])
    const body = await csvFile(await disabled.download(otherToken, customDownload), `league-${customLeagueId}-1999-matches.csv`)
    const [header, ...rows] = body.trimEnd().split('\r\n')
    assert.equal(header, matchHeader)
    assert.deepEqual(rows.map((row) => row.split(',').slice(0, 3).join(',')),
      Array.from({ length: 105 }, (_, index) => `"${1104 - index}","${customLeagueId}","1999"`))
    assert.equal(await csvFile(await disabled.download(otherToken, { ...customDownload, season: 1998, dataset: 'teams' }),
      `league-${customLeagueId}-1998-teams.csv`), `${teamHeader}\r\n`)
    assert.equal(await csvFile(await disabled.download(otherToken, { ...zeroFixtures, dataset: 'matches', source: 'saved' }),
      'premier-league-2021-matches.csv'), `${matchHeader}\r\n`)
  })

  const a = 201, b = 202, empty = 203
  const ids = (rows: { id: number }[]) => rows.map(({ id }) => id)
  const profilePath = (id: number | string) => `/football/teams/${id}/profile`

  await t.test('matches and team profiles share scored completion rules, logos and stable history ordering', async () => {
    const logo = 'https://example.test/home.png'
    await League.bulkCreate([{ id: 901, name: 'League A', country: 'England' }, { id: 902, name: 'League B', country: 'France' }])
    await Venue.bulkCreate([{ id: 901, name: 'Example Stadium' }, { id: 902, name: null }, { id: 903, name: 'Club Ground' }])
    await Team.bulkCreate([{ id: a, name: 'A', logo_url: logo, elo: 1519.5 },
      { id: b, name: 'B', elo: 1492.49, venue_id: 903 }, { id: empty, name: 'Empty' }])
    const current = { league_id: 901, season: 2023 }
    const older = { league_id: 901, season: 2022 }
    const other = { league_id: 902, season: 2023 }
    await LeagueSeason.bulkCreate([current, older, other])
    await Membership.bulkCreate([current, older, other].flatMap((pair) => [a, b, empty].map((team_id) => ({ ...pair, team_id }))))
    const kickoff_at = new Date('2023-08-12T14:00:00+02:00')
    const home = { home_team_id: a, away_team_id: b, home_goals: 3, away_goals: 1 }
    const away = { home_team_id: b, away_team_id: a, home_goals: 4, away_goals: 2 }
    await Match.bulkCreate([
      ...Array.from({ length: 51 }, (_, i) => ({ ...older, ...home, kickoff_at, status: 'FT', id: 2000 + i })),
      ...Array.from({ length: 9 }, (_, i) => ({ ...other, ...away, kickoff_at, status: 'FT', id: 2100 + i })),
      { ...current, ...home, kickoff_at, status: 'AET', id: 2200, venue_id: 902, home_elo: 1544.5, away_elo: 1455.49 },
      { ...current, ...away, kickoff_at, status: 'PEN', id: 2201 },
      { ...current, ...away, kickoff_at: new Date('2023-08-13T14:00:00+02:00'), status: 'FT', id: 2199, venue_id: 901 },
      { ...current, ...home, kickoff_at, status: 'FT', id: 2203, home_goals: null },
      { ...current, ...away, kickoff_at: new Date('2099-01-01T00:00:00Z'), status: 'NS', id: 2204 },
      { ...current, ...away, home_team_id: empty, kickoff_at, status: 'AWD', id: 2205 },
    ])
    const matchPath = '/football/matches?leagueId=901&season=2023'
    const filtered = await app.get(`${matchPath}&teamA=${a}&teamB=${b}&playedOnly=true`, otherToken)
    assert.equal(filtered.status, 200)
    assert.equal(filtered.data.total, 3)
    assert.deepEqual(ids(filtered.data.rows), [2199, 2201, 2200])
    assert.deepEqual((await app.get(`${matchPath}&teamA=${b}&teamB=${a}&playedOnly=true`, otherToken)).data, filtered.data)
    const unplayedIncluded = await app.get(`${matchPath}&teamA=${a}&teamB=${b}&playedOnly=false`, otherToken)
    assert.equal(unplayedIncluded.data.total, 5)
    assert.deepEqual(ids(unplayedIncluded.data.rows), [2204, 2199, 2203, 2201, 2200])
    assert.equal((await app.get(matchPath, otherToken)).data.total, 6)
    const window = `from=${encodeURIComponent('2023-08-12T14:00:00+02:00')}&to=2023-08-13T12:00:00Z`
    assert.deepEqual(await app.get(`${matchPath}&teamA=${a}&teamB=${b}&playedOnly=true&${window}&limit=1&offset=1`, otherToken), {
      status: 200, data: { rows: [filtered.data.rows[2]], limit: 1, offset: 1, total: 2, message: 'Matches loaded.' },
    })
    for (const invalid of ['playedOnly=1', 'playedOnly=TRUE', 'playedOnly=true&playedOnly=false', `teamA=${a}`, `teamB=${b}`,
      `teamA=${a}&teamB=${a}`, `teamA=2147483648&teamB=${b}`]) {
      assert.equal((await app.get(`${matchPath}&${invalid}`, otherToken)).status, 400)
    }
    assert.deepEqual(filtered.data.rows[0], {
      id: 2199, leagueId: 901, leagueName: 'League A', season: 2023, venueId: 901, venueName: 'Example Stadium',
      kickoffAt: '2023-08-13T12:00:00.000Z', round: null, status: 'FT',
      homeTeamId: b, homeTeam: 'B', homeLogoUrl: null, homeGoals: 4, homeElo: null,
      awayTeamId: a, awayTeam: 'A', awayLogoUrl: logo, awayGoals: 2, awayElo: null,
    })
    assert.equal(filtered.data.rows[1].venueId, null)
    assert.equal(filtered.data.rows[1].venueName, null)
    assert.equal(filtered.data.rows[2].venueId, 902)
    assert.equal(filtered.data.rows[2].venueName, null)
    assert.equal(filtered.data.rows[2].homeElo, 1545)
    assert.equal(filtered.data.rows[2].awayElo, 1455)
    assert.deepEqual(await app.get('/football/matches/2201', adminToken), { status: 200, data: {
      ...filtered.data.rows[1], leagueCountry: 'England', venueCity: null,
      homeShots: null, awayShots: null, homeCorners: null, awayCorners: null,
      homeStatistics: [], awayStatistics: [],
      message: 'Match details loaded.',
    } })
    const playedPath = `${matchPath}&playedOnly=true`
    assert.equal((await app.get(playedPath)).status, 401)
    assert.deepEqual(await app.get(playedPath, otherToken), {
      status: 200, data: { rows: filtered.data.rows, limit: 25, offset: 0, total: 3, message: 'Matches loaded.' },
    })
    for (const [offset, rows] of [[0, filtered.data.rows.slice(0, 2)], [2, filtered.data.rows.slice(2)], [4, []]] as const) {
      assert.deepEqual(await app.get(`${playedPath}&limit=2&offset=${offset}`, otherToken), {
        status: 200, data: { rows, limit: 2, offset, total: 3, message: 'Matches loaded.' },
      })
    }
    assert.deepEqual(await app.get('/football/matches?leagueId=902&season=2022', otherToken), {
      status: 200, data: { rows: [], limit: 25, offset: 0, total: 0, message: 'Matches loaded.' },
    })
    assert.equal((await app.get(profilePath(a))).status, 401)
    assert.equal((await app.get(profilePath(a), 'invalid')).status, 401)
    assert.equal((await app.get(profilePath('1.5'), adminToken)).status, 400)
    assert.equal((await app.get(profilePath(2147483648), adminToken)).status, 400)
    assert.equal((await app.get(`${profilePath(a)}?limit=10`, adminToken)).status, 400)
    assert.equal((await app.get(profilePath(999999), adminToken)).status, 404)
    const profile = await app.get(profilePath(a), otherToken)
    assert.equal(profile.status, 200)
    const { team, played, avgGoalsFor, avgGoalsAgainst, recent, home: homeRows, away: awayRows, historySource } = profile.data
    assert.deepEqual(team, { id: a, name: 'A', country: null, logoUrl: logo, venueId: null, elo: 1520 })
    assert.equal(played, 63)
    assert.equal(avgGoalsFor, (52 * 3 + 11 * 2) / 63)
    assert.equal(avgGoalsAgainst, (52 + 11 * 4) / 63)
    assert.equal(historySource, 'saved')
    assert.deepEqual(ids(recent), [2199, 2201, 2200, ...Array.from({ length: 9 }, (_, i) => 2108 - i),
      ...Array.from({ length: 38 }, (_, i) => 2050 - i)])
    assert.deepEqual(homeRows, recent.filter((row: { homeTeamId: number }) => row.homeTeamId === a))
    assert.deepEqual(awayRows, recent.filter((row: { awayTeamId: number }) => row.awayTeamId === a))
    assert.deepEqual(recent.slice(0, 3), filtered.data.rows.map(({ venueName, homeElo, awayElo, ...row }: Record<string, unknown>) => row))
    const emptyProfile = await app.get(profilePath(empty), otherToken)
    assert.deepEqual(emptyProfile, { status: 200, data: {
      team: { id: empty, name: 'Empty', country: null, logoUrl: null, venueId: null, elo: 1500 },
      played: 0, avgGoalsFor: null, avgGoalsAgainst: null, recent: [], home: [], away: [], historySource: 'saved',
      message: 'Team profile loaded.',
    } })
    assert.deepEqual(await disabled.get(profilePath(a), adminToken), profile)
    assert.deepEqual(profileCalls, [])
  })

  await t.test('saved matches sort by each allowed column before paging, with stable ties and missing values last', async () => {
    const pair = { league_id: 366, season: 2026 }
    const [alpha, upperAlpha, bravo, zulu] = [231, 232, 233, 234]
    const [zebraVenue, alphaVenue, upperAlphaVenue, blankVenue, unnamedVenue] = [931, 932, 933, 934, 935]
    await League.create({ id: pair.league_id, name: 'Sorting League', country: 'Faroe Islands' })
    await LeagueSeason.create(pair)
    await Team.bulkCreate([{ id: alpha, name: 'alpha' }, { id: upperAlpha, name: 'ALPHA' },
      { id: bravo, name: 'Bravo' }, { id: zulu, name: 'Zulu' }])
    await Membership.bulkCreate([alpha, upperAlpha, bravo, zulu].map((team_id) => ({ ...pair, team_id })))
    await Venue.bulkCreate([{ id: zebraVenue, name: 'zebra' }, { id: alphaVenue, name: 'alpha' },
      { id: upperAlphaVenue, name: 'ALPHA' }, { id: blankVenue, name: ' \t\u00a0 ' }, { id: unnamedVenue, name: null }])
    const early = new Date('2026-02-01T01:00:00+02:00') // Jan 31, 23:00 UTC
    const middle = new Date('2026-01-31T23:30:00Z')
    const late = new Date('2026-02-01T02:00:00Z')
    const result = { ...pair, status: 'FT', home_goals: 2, away_goals: 1 }
    await Match.bulkCreate([
      { ...result, id: 2301, kickoff_at: early, home_team_id: alpha, away_team_id: zulu, venue_id: zebraVenue, home_elo: 1500.1, away_elo: 1200.4 },
      { ...result, id: 2302, kickoff_at: middle, home_team_id: bravo, away_team_id: alpha, venue_id: alphaVenue, home_elo: 1500.4, away_elo: 1200.1, status: 'AET' },
      { ...result, id: 2303, kickoff_at: middle, home_team_id: upperAlpha, away_team_id: bravo, venue_id: upperAlphaVenue, home_elo: 1500.4, away_elo: 1200.1, status: 'PEN' },
      { ...result, id: 2304, kickoff_at: late, home_team_id: zulu, away_team_id: upperAlpha, venue_id: blankVenue, away_elo: 900 },
      { ...result, id: 2305, kickoff_at: late, home_team_id: bravo, away_team_id: zulu, home_elo: 500, away_elo: 3000, status: 'NS' },
      { ...result, id: 2306, kickoff_at: middle, home_team_id: upperAlpha, away_team_id: bravo, venue_id: unnamedVenue, home_elo: 3000, away_elo: 500, away_goals: null },
      { ...result, id: 2307, kickoff_at: early, home_team_id: bravo, away_team_id: zulu, home_elo: 900 },
    ])

    const path = '/football/matches?leagueId=366&season=2026'
    const baseline = await app.get(path, otherToken)
    assert.equal(baseline.status, 200)
    assert.deepEqual(ids(baseline.data.rows), [2305, 2304, 2306, 2303, 2302, 2307, 2301])
    const rows = new Map<number, unknown>(baseline.data.rows.map((row: { id: number }) => [row.id, row]))
    const cases = [
      ['kickoffAt', [7, 1, 6, 3, 2, 5, 4], [5, 4, 6, 3, 2, 7, 1]],
      ['homeTeam', [6, 3, 1, 5, 2, 7, 4], [4, 5, 2, 7, 6, 3, 1]],
      ['awayTeam', [4, 2, 6, 3, 5, 7, 1], [5, 7, 1, 6, 3, 4, 2]],
      ['venueName', [3, 2, 1, 5, 4, 6, 7], [1, 3, 2, 5, 4, 6, 7]],
      ['homeElo', [7, 1, 3, 2, 5, 4, 6], [3, 2, 1, 7, 5, 4, 6]],
      ['awayElo', [4, 3, 2, 1, 5, 6, 7], [1, 3, 2, 4, 5, 6, 7]],
    ] as const
    for (const [sort, asc, desc] of cases) {
      for (const [order, expected] of [['asc', asc], ['desc', desc]] as const) {
        for (const offset of [0, 3, 6]) {
          assert.deepEqual(await app.get(`${path}&sort=${sort}&order=${order}&limit=3&offset=${offset}`, otherToken), {
            status: 200, data: { rows: expected.slice(offset, offset + 3).map((n) => rows.get(2300 + n)), limit: 3, offset, total: 7, message: 'Matches loaded.' },
          }, `${sort} ${order}, offset ${offset}`)
        }
      }
    }
    assert.deepEqual(await app.get(`${path}&sort=kickoffAt&order=desc`, otherToken), baseline)
    assert.deepEqual(ids((await app.get(`${path}&order=asc`, otherToken)).data.rows), [2307, 2301, 2306, 2303, 2302, 2305, 2304])
    assert.deepEqual(ids((await app.get(`${path}&sort=homeElo`, otherToken)).data.rows), [2303, 2302, 2301, 2307, 2305, 2304, 2306])
    assert.deepEqual(await app.get(`${path}&playedOnly=true&sort=homeElo&order=asc&limit=3&offset=3`, otherToken), {
      status: 200, data: { rows: [rows.get(2302), rows.get(2304)], limit: 3, offset: 3, total: 5, message: 'Matches loaded.' },
    })
    for (const invalid of ['sort=score', 'sort=', 'order=ASC', 'order=', 'sort=homeTeam&sort=homeTeam', 'order=asc&order=desc']) {
      assert.deepEqual(await app.get(`${path}&${invalid}`, otherToken), { status: 400, data: { message: 'Invalid football filters.' } })
    }
    assert.equal((await app.get(`${path}&sort=score`)).status, 401)
  })

  const batch = (response: unknown[], total = 1) => Response.json({
    get: 'fixtures', errors: [], results: response.length, paging: { current: 1, total }, response,
  })
  const historyQuery = (team: number) => `/fixtures?team=${team}&last=50&status=FT-AET-PEN`
  const liveTeam = { id: a, name: 'Live A', logo: 'https://example.test/live-a.png', winner: true }
  const liveOpponent = { id: 403, name: 'Unsaved opponent', logo: 'https://example.test/opponent.png', winner: false }
  function liveFixture(i: number) {
    return {
      fixture: { id: 4000 + i, date: i === 0 ? '2025-08-13T14:00:00+02:00' : '2025-08-12T14:00:00+02:00',
        venue: { id: i === 51 ? 0 : 402 }, status: { short: ['FT', 'AET', 'PEN'][i % 3] } },
      league: { id: 401, name: 'Unsaved league', season: 2025, round: 'Round 1' },
      teams: i % 2 ? { home: liveOpponent, away: liveTeam } : { home: liveTeam, away: liveOpponent },
      goals: { home: 6, away: 0 },
    }
  }

  await t.test('provider failures use saved history, without retries or follow-up requests', async () => {
    const expected = await app.get(profilePath(a), otherToken)
    const sample = liveFixture(0)
    for (const failure of [
      () => { throw new Error('Network unavailable') },
      () => new Response(null, { status: 429 }),
      () => Response.json({ errors: { requests: 'quota exceeded' }, paging: { total: 1 }, response: [] }),
      () => Response.json({ errors: [], paging: { total: 1 }, response: null }),
      () => batch([sample], 2),
      () => batch([sample, { ...sample, teams: { home: liveOpponent, away: { ...liveTeam, id: b } } }]),
      () => batch([{ ...sample, teams: { home: liveTeam, away: liveTeam } }]),
      () => batch([{ ...sample, fixture: { ...sample.fixture, status: { short: 'NS' } } }]),
      () => batch([{ ...sample, fixture: { ...sample.fixture, venue: { id: '0' } } }]),
      () => batch([{ ...sample, fixture: { ...sample.fixture, id: 0 } }]),
      () => batch([{ ...sample, goals: { home: null, away: 0 } }]),
      () => batch([{ ...sample, goals: { home: -1, away: 0 } }]),
    ]) {
      profileCalls.length = 0
      profileResponse = failure
      assert.deepEqual(await app.get(profilePath(a), adminToken), expected)
      assert.deepEqual(profileCalls, [historyQuery(a)])
    }
  })

  await t.test('live history uses one capped, sorted, deduplicated batch; authorization applies even to cached rows', async () => {
    profileCalls.length = 0
    const savedA = await app.get(profilePath(a), token)
    const savedB = await app.get(profilePath(b), token)
    const savedEmpty = await app.get(profilePath(empty), token)
    assert.deepEqual(profileCalls, [])
    assert.equal(savedA.data.historySource, 'saved')
    await app.post(access, adminToken, { enabled: true })

    const reached = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const fixtures = Array.from({ length: 52 }, (_, i) => liveFixture(i))
    profileResponse = async () => {
      reached.resolve()
      await release.promise
      return batch([...fixtures, liveFixture(51)])
    }
    const first = app.get(profilePath(a), token)
    try {
      await Promise.race([reached.promise, first.then(({ status }) => { throw new Error(`Profile did not reach provider: ${status}`) })])
      const second = app.get(profilePath(a), adminToken)
      assert.deepEqual(await app.get(profilePath(b), adminToken), savedB)
      assert.deepEqual(profileCalls, [historyQuery(a)])
      // An in-flight profile neither owns the import slot nor keeps a DB transaction open.
      assert.equal(await csvFile(await app.download(adminToken, download), filename), expected(0))
      release.resolve()
      const live = await first
      const concurrent = await second
      assert.equal(concurrent.status, 200)
      assert.equal(concurrent.data.historySource, 'provider')
      assert.deepEqual(concurrent.data.recent, live.data.recent)
      assert.equal(live.status, 200)
      const { historySource, recent, home, away, ...summary } = live.data
      const { team, played, avgGoalsFor, avgGoalsAgainst } = savedA.data
      assert.deepEqual(summary, { team, played, avgGoalsFor, avgGoalsAgainst, message: 'Team profile loaded.' })
      assert.equal(historySource, 'provider')
      assert.deepEqual(ids(recent), [4000, ...Array.from({ length: 49 }, (_, i) => 4051 - i)])
      assert.deepEqual(home, recent.filter((row: { homeTeamId: number }) => row.homeTeamId === a))
      assert.deepEqual(away, recent.filter((row: { awayTeamId: number }) => row.awayTeamId === a))
      assert.deepEqual(recent[0], {
        id: 4000, leagueId: 401, leagueName: 'Unsaved league', season: 2025, venueId: 402,
        kickoffAt: '2025-08-13T12:00:00.000Z', round: 'Round 1', status: 'FT',
        homeTeamId: a, homeTeam: liveTeam.name, homeLogoUrl: liveTeam.logo, homeGoals: 6,
        awayTeamId: liveOpponent.id, awayTeam: liveOpponent.name, awayLogoUrl: liveOpponent.logo, awayGoals: 0,
      })
      assert.equal(recent[1].venueId, null)
      assert.equal(await Match.findByPk(4000), null)
      assert.equal(await League.findByPk(401), null)
      assert.equal(await Team.findByPk(liveOpponent.id), null)
      // Downloads recalculates saved Elo for all teams; only the live history is cached.
      const afterDownload = await app.get(profilePath(a), otherToken)
      assert.deepEqual(await app.get(profilePath(a), adminToken), { status: 200, data: { ...live.data, team: afterDownload.data.team } })
      await app.post(access, adminToken, { enabled: false })
      assert.deepEqual(await app.get(profilePath(a), token), afterDownload)
      assert.deepEqual(profileCalls, [historyQuery(a)])
    } finally {
      release.resolve()
    }

    profileResponse = () => batch([])
    const latestSavedB = await app.get(profilePath(b), token)
    assert.deepEqual(await app.get(profilePath(b), adminToken), { status: 200, data: {
      ...latestSavedB.data, recent: [], home: [], away: [], historySource: 'provider',
    } })

    const sample = liveFixture(0)
    profileResponse = () => batch([{ ...sample, league: { ...sample.league, name: undefined },
      teams: { ...sample.teams, home: { ...liveTeam, id: empty, winner: false } } }])
    const oneSided = await app.get(profilePath(empty), adminToken)
    assert.deepEqual(oneSided, { status: 200, data: { ...savedEmpty.data, recent: oneSided.data.recent,
      home: oneSided.data.recent, away: [], historySource: 'provider' } })
    assert.deepEqual(ids(oneSided.data.home), [4000])
    assert.equal('leagueName' in oneSided.data.home[0], false)
    assert.deepEqual(profileCalls, [historyQuery(a), historyQuery(b), historyQuery(empty)])
  })

  await t.test('both provider actions accept a catalog cup outside the top five at the season boundaries and after rollover', async (t) => {
    async function importAndRefresh(season: number) {
      const pair = { leagueId: cupId, season }
      calls.length = 0
      assert.deepEqual(await app.post(endpoint, adminToken, pair), { status: 200, data: { ...pair, imported: true, message: importedMessage } })
      assert.equal(await csvFile(await app.download(adminToken, { ...download, ...pair }), `uefa-champions-league-${season}-matches.csv`),
        `${matchHeader}\r\n`)
      const expectedCalls = ['leagues', 'teams', 'fixtures'].map((endpoint) => [endpoint, String(cupId), String(season)])
      assert.deepEqual(calls, [...expectedCalls, ...expectedCalls])
    }
    await importAndRefresh(2019)
    await importAndRefresh(currentYear)

    // Simulate the next UTC year without advancing the clock used to verify bearer token expiry.
    t.mock.method(Date.prototype, 'getUTCFullYear', () => currentYear + 1)
    assert.deepEqual(await app.get(options, adminToken), {
      status: 200, data: { canImport: true, leagues, seasons: [currentYear + 1, ...seasons], message: 'Football import options loaded.' },
    })
    await importAndRefresh(currentYear + 1)
  })
})

test('Predictions GET validates access and returns only matching provider forecasts', async (t) => {
  const db = await embeddedDatabase(t)
  await db.cli(['db:migrate'])
  const { Team, Match, User } = db.models
  await Team.bulkCreate([{ id: 45, name: 'Everton' }, { id: 40, name: 'Liverpool' }, { id: 50, name: 'Other' }])
  const secret = randomUUID()
  async function account(name: string, role: 'admin' | 'user') {
    const id = randomUUID()
    await User.create({ id, email: `${name}@example.test`, name, role, password_hash: randomUUID() })
    const token = jwt.sign({}, secret, { subject: id, issuer: 'football-stats-api', audience: 'football-stats-web', expiresIn: '30m' })
    return { id, token }
  }
  const admin = await account('predictions-admin', 'admin')
  const operator = await account('predictions-operator', 'user')
  const setGrant = (enabled: boolean) => User.update({ can_import_football: enabled }, { where: { id: operator.id } })
  const calls: string[] = []
  const now = Date.now()
  const kickoff = new Date(now + 86_400_000).toISOString()
  const later = new Date(now + 172_800_000).toISOString()
  const everton = { id: 45, name: 'Everton', logo: null }
  const liverpool = { id: 40, name: 'Liverpool', logo: 'https://media.api-sports.io/football/teams/40.png' }
  const other = { id: 50, name: 'Other' }
  const makeFixture = (id: number, date: string | null, short = 'NS', away = liverpool) => ({
    fixture: { id, date, status: { short } }, league: { id: 39, name: 'Premier League', season: 2026 },
    teams: { home: everton, away }, goals: { home: null, away: null },
  })
  const candidate = makeFixture(1557480, kickoff.replace('Z', '+00:00'), 'TBD')
  const forecast = {
    teams: { home: everton, away: liverpool },
    predictions: { percent: { home: '10%', draw: '45%', away: '45%' },
      winner: { id: 40, name: 'Liverpool', comment: 'Win or draw' }, advice: 'Double chance : draw or Liverpool' },
  }
  const batch = (url: URL, response: unknown[], parameters = Object.fromEntries(url.searchParams)) => Response.json({
    get: url.pathname.slice(1), parameters, errors: [], results: response.length, paging: { current: 1, total: 1 }, response,
  })
  let reply: (url: URL) => Response | Promise<Response> = (url) => batch(url, [])
  const api = createApiFootballClient('test-provider-key', async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://v3.football.api-sports.io')
    assert.equal(init?.method ?? 'GET', 'GET')
    assert.equal(new Headers(init?.headers).get('x-apisports-key'), 'test-provider-key')
    calls.push(url.pathname + url.search)
    return reply(url)
  })
  async function start(provider?: ApiFootballClient) {
    const app = await createApp(db, { secret, origin: 'http://localhost:5173', footballImport: { api: provider } })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())))
    return async (path: string, token = admin.token, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      if (token) headers.set('Authorization', `Bearer ${token}`)
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/football${path}`, { ...init, headers })
      return { status: res.status, data: await apiJson(res) }
    }
  }
  const get = await start(api)
  const path = (a = 45, b = 40) => `/predictions?teamA=${a}&teamB=${b}`
  const h2h = '/fixtures/headtohead?h2h=40-45&next=10'
  const predictionCall = '/predictions?fixture=1557480'
  const fixture = { id: 1557480, leagueId: 39, leagueName: 'Premier League', season: 2026, kickoffAt: kickoff,
    homeTeam: { id: 45, name: 'Everton', logoUrl: null }, awayTeam: { id: 40, name: 'Liverpool', logoUrl: liverpool.logo } }

  await t.test('rejects unauthorized requests, extra or invalid inputs, unsaved teams and missing configuration without provider calls', async () => {
    assert.equal((await get(path(), '')).status, 401)
    assert.equal((await get(path(), 'invalid')).status, 401)
    assert.equal((await get(path(), operator.token)).status, 403)
    for (const query of ['', '?teamA=45', '?teamB=40', '?teamA=040&teamB=40', '?teamA=45&teamB=40&limit=1',
      '?teamA=45&teamA=45&teamB=40', ...['0', '-1', '1.5', '4e1', '2147483648'].map((id) => `?teamA=45&teamB=${id}`)]) {
      assert.equal((await get(`/predictions${query}`)).status, 400)
    }
    assert.equal((await get(path(45, 999999))).status, 404)
    assert.equal((await get(path(999999, 999998))).status, 404)
    assert.equal((await (await start())(path())).status, 503)
    assert.deepEqual(calls, [])
  })

  await t.test('sorts eligible fixtures by kickoff then ID and shares reverse requests without swapping home and away', async () => {
    // This batch is unsorted and includes an ineligible status, an invalid date, a past date and an unrelated team.
    const reached = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    reply = async (url) => {
      if (url.pathname === '/predictions') {
        reached.resolve()
        await release.promise
        return batch(url, [forecast])
      }
      return batch(url, [makeFixture(1, later), makeFixture(1557481, kickoff), makeFixture(2, kickoff, 'PST'),
        makeFixture(3, '2030-02-30T00:00:00Z'), makeFixture(4, '2000-01-01T00:00:00Z'), makeFixture(5, kickoff, 'NS', { ...liverpool, ...other }),
        makeFixture(6, null, 'TBD'), candidate])
    }
    await setGrant(true)
    const first = get(path(), operator.token)
    try {
      await Promise.race([reached.promise, first.then(({ status }) => { throw new Error(`Lookup ended early: ${status}`) })])
      const reversed = get(path(40, 45))
      assert.equal((await get(path(45, 50))).status, 503)
      assert.deepEqual(calls, [h2h, predictionCall])
      release.resolve()
      const expected = { status: 200, data: { fixture, prediction: { homePercent: 10, drawPercent: 45, awayPercent: 45,
        winner: forecast.predictions.winner, advice: forecast.predictions.advice }, message: 'Football prediction loaded.' } }
      assert.deepEqual(await first, expected)
      assert.deepEqual(await reversed, expected)
      assert.deepEqual(await get(path(40, 45)), expected)
      await setGrant(false)
      assert.equal((await get(path(), operator.token)).status, 403)
      assert.deepEqual(calls, [h2h, predictionCall])
      assert.equal(await Match.count(), 0)
    } finally {
      release.resolve()
    }
  })

  await t.test('caches both no-fixture and no-prediction outcomes and preserves nullable and unnormalized values', async () => {
    const request = await start(api)
    calls.length = 0
    reply = (url) => batch(url, [])
    const empty = { status: 200, data: { fixture: null, prediction: null, message: 'No upcoming fixture found for these teams.' } }
    assert.deepEqual(await request(path(40, 50)), empty)
    assert.deepEqual(await request(path(50, 40)), empty)
    assert.deepEqual(calls, ['/fixtures/headtohead?h2h=40-50&next=10'])

    reply = (url) => batch(url, url.pathname === '/predictions' ? [] : [candidate])
    const withoutPrediction = { status: 200, data: { fixture, prediction: null, message: 'No prediction is available for the next fixture.' } }
    assert.deepEqual(await request(path()), withoutPrediction)
    assert.deepEqual(await request(path(40, 45)), withoutPrediction)
    assert.deepEqual(calls.slice(1), [h2h, predictionCall])

    reply = (url) => batch(url, url.pathname === '/predictions' ? [{ ...forecast, predictions: {
      percent: { home: '0%', draw: null, away: '88.5%' }, winner: { id: null, name: null, comment: null }, advice: null,
    } }] : [candidate])
    assert.deepEqual(await (await start(api))(path()), { status: 200, data: { fixture, prediction: {
      homePercent: 0, drawPercent: null, awayPercent: 88.5, winner: null, advice: null,
    }, message: 'Football prediction loaded.' } })
  })

  await t.test('maps invalid provider responses and mismatches to safe 502s without retries or negative caching', async () => {
    const request = await start(api)
    for (const fail of [
      () => new Response(null, { status: 429 }),
      () => Response.json({ errors: { quota: 'provider detail' }, paging: { total: 1 }, response: [] }),
      () => Response.json({ errors: [], paging: { total: 2 }, response: [] }),
      (url: URL) => batch(url, [{}]),
    ]) {
      calls.length = 0
      reply = fail
      assert.equal((await request(path())).status, 502)
      assert.deepEqual(calls, [h2h])
    }
    for (const fail of [
      (url: URL) => batch(url, [forecast], { fixture: '99' }),
      (url: URL) => batch(url, [{ ...forecast, teams: { home: liverpool, away: everton } }]),
      (url: URL) => batch(url, [{ ...forecast, predictions: { ...forecast.predictions, winner: { id: 50, name: 'Other' } } }]),
      (url: URL) => batch(url, [{ ...forecast, predictions: { ...forecast.predictions, percent: { home: '101%' } } }]),
      (url: URL) => batch(url, [forecast, forecast]),
    ]) {
      calls.length = 0
      reply = (url) => url.pathname === '/predictions' ? fail(url) : batch(url, [candidate])
      assert.deepEqual(await request(path()), { status: 502, data: { message: 'Football predictions are temporarily unavailable from the provider.' } })
      assert.deepEqual(calls, [h2h, predictionCall])
    }
  })

  await t.test('an active import blocks new provider predictions', async () => {
    calls.length = 0
    const reached = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    reply = async () => {
      reached.resolve()
      await release.promise
      return new Response(null, { status: 429 })
    }
    const importing = get('/import', admin.token, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leagueId: 39, season: 2024 }) })
    try {
      await Promise.race([reached.promise, importing.then(({ status }) => { throw new Error(`Import ended early: ${status}`) })])
      assert.equal((await get(path(45, 50))).status, 503)
      assert.deepEqual(calls, ['/leagues?id=39&season=2024'])
    } finally {
      release.resolve()
      assert.equal((await importing).status, 502)
    }
  })
})

test('Match statistics POST retains team metrics, fills missing counts and guards provider quota', async (t) => {
  const db = await embeddedDatabase(t)
  await db.cli(['db:migrate'])
  const { League, LeagueSeason, Team, Membership, Match, MatchStatistic, MatchStatisticValue, User } = db.models
  const query = db.sequelize.getQueryInterface()
  const matchColumns = await query.describeTable('matches')
  for (const column of batchColumns) assert.equal(matchColumns[column], undefined)
  const statisticColumns = await query.describeTable('match_statistics')
  assert.deepEqual(['number_value', 'string_value', 'boolean_value'].map((column) => statisticColumns[column].type),
    ['DOUBLE PRECISION', 'TEXT', 'BOOLEAN'])
  for (const column of ['match_id', 'side', 'position']) assert.equal(statisticColumns[column].primaryKey, true)
  assert.equal(await MatchStatistic.count(), 0)
  assert.equal(await MatchStatisticValue.count(), 0)
  const secret = randomUUID()
  const pair = { league_id: 39, season: 2023 }
  await League.create({ id: pair.league_id, name: 'Premier League', country: 'England' })
  await LeagueSeason.create(pair)
  await Team.bulkCreate([{ id: 1, name: 'Home' }, { id: 2, name: 'Away' }, { id: 3, name: 'Other' }])
  await Membership.bulkCreate([1, 2, 3].map((team_id) => ({ ...pair, team_id })))
  const fixture = { ...pair, home_team_id: 1, away_team_id: 2, kickoff_at: new Date('2023-08-12T14:00:00Z'),
    home_goals: 1, away_goals: 0, status: 'FT' }
  await Match.bulkCreate([
    { ...fixture, id: 10 },
    { ...fixture, id: 11, status: 'AET', home_corners: 0 },
    { ...fixture, id: 12, status: 'PEN' },
    { ...fixture, id: 13, status: 'PST' },
    ...Array.from({ length: 11 }, (_, i) => ({ ...fixture, id: 14 + i })),
    { ...fixture, id: 25, home_shots: 0, away_shots: 1, home_corners: 2, away_corners: 3 },
    ...[26, 27, 28, 29].map((id) => ({ ...fixture, id })),
  ])

  async function account(name: string, role: 'user' | 'admin') {
    const id = randomUUID()
    await User.create({ id, name, email: `${name}@example.test`, password_hash: randomUUID(), role })
    return { id, token: jwt.sign({}, secret, {
      issuer: 'football-stats-api', audience: 'football-stats-web', subject: id, expiresIn: '30m',
    }) }
  }
  const operator = await account('operator', 'user')
  const admin = await account('admin', 'admin')

  const calls: string[] = []
  const batch = (id: string, response: unknown[]) => Response.json({
    get: 'fixtures/statistics', parameters: { fixture: id }, errors: [], results: response.length,
    paging: { current: 1, total: 1 }, response,
  })
  const stats = (id: number, shots: unknown, corners: unknown) => ({ team: { id }, statistics: [
    { type: 'Shots on Goal', value: 1 }, { type: 'Ball Possession', value: '51%' },
    { type: 'Total Shots', value: shots }, { type: 'Corner Kicks', value: corners },
  ] })
  const complete = [stats(2, 7, 4), stats(1, 10, 0)] // Deliberately reversed provider order.
  let reply = (id: string): Response | Promise<Response> => batch(id, complete)
  let importGate: { reached: () => void; release: Promise<void> } | undefined
  const api = createApiFootballClient('test-provider-key', async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://v3.football.api-sports.io')
    assert.equal(init?.method ?? 'GET', 'GET')
    calls.push(url.pathname + url.search)
    if (url.pathname === '/leagues' && importGate) {
      importGate.reached()
      await importGate.release
      return new Response(null, { status: 429 })
    }
    assert.equal(url.pathname, '/fixtures/statistics')
    assert.deepEqual([...url.searchParams.keys()], ['fixture'])
    return reply(url.searchParams.get('fixture')!)
  })

  async function start(api?: ApiFootballClient) {
    const app = await createApp(db, { secret, origin: 'http://localhost:5173', footballImport: { api } })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`
    async function request(path: string, token?: string, init?: RequestInit) {
      const headers = new Headers(init?.headers)
      if (token !== undefined) headers.set('Authorization', `Bearer ${token}`)
      const res = await fetch(base + path, { ...init, headers })
      return { status: res.status, data: await apiJson(res) }
    }
    return {
      request,
      details: (id: number, token = operator.token) => request(`/football/matches/${id}`, token),
      post: (id: number | string, token: string | null = admin.token, query = '', body?: string, type = 'application/json') =>
        request(`/football/matches/${id}/statistics${query}`, token ?? undefined, {
          method: 'POST', body, headers: body === undefined ? undefined : { 'Content-Type': type },
        }),
    }
  }
  const app = await start(api)
  const disabled = await start()
  const snapshot = (id: number) => Match.findByPk(id, { attributes: [...statColumns], raw: true })
  const readBatches = (id: number) => readBatchesFor(db, id)
  const statisticsCall = (id: number) => `/fixtures/statistics?fixture=${id}`
  const setGrant = (enabled: boolean) => User.update({ can_import_football: enabled }, { where: { id: operator.id } })

  await t.test('GET stays DB-only; POST validates input, authentication, fresh grants, status and saved identity', async () => {
    const saved = await app.details(10)
    assert.equal(saved.status, 200)
    assert.deepEqual([saved.data.homeShots, saved.data.awayShots, saved.data.homeCorners, saved.data.awayCorners], [null, null, null, null])
    assert.deepEqual([saved.data.homeStatistics, saved.data.awayStatistics], [[], []])
    assert.equal((await app.post(10, null)).status, 401)
    assert.equal((await app.post(10, 'bad-token')).status, 401)
    assert.equal((await app.post(10, operator.token)).status, 403)
    assert.equal((await app.post(13)).status, 409) // Postponed, even though both scores are populated.
    assert.equal((await app.post(2147483647)).status, 404)
    for (const id of ['0', '-1', '1.5', '1e1', 'abc', '2147483648']) assert.equal((await app.post(id)).status, 400)
    assert.equal((await app.post(10, admin.token, '?unknown=')).status, 400)
    for (const body of ['{}', 'null', '{']) assert.equal((await app.post(10, admin.token, '', body)).status, 400)
    assert.equal((await app.post(10, admin.token, '', 'text', 'text/plain')).status, 400)
    assert.equal((await disabled.post(10)).status, 503)
    assert.equal((await disabled.post(13)).status, 409)
    assert.equal((await disabled.post(100)).status, 404)
    assert.deepEqual(calls, [])

    await setGrant(true)
    const { message, ...match } = saved.data
    assert.equal(message, 'Match details loaded.')
    const updated = { ...match, homeShots: 10, awayShots: 7, homeCorners: 0, awayCorners: 4,
      homeStatistics: complete[1].statistics, awayStatistics: complete[0].statistics }
    const expected = { status: 200, data: { match: updated, outcome: 'complete', message: 'Match statistics are complete.' } }
    assert.deepEqual(await app.post(10, operator.token), expected)
    assert.deepEqual(await snapshot(10), { home_shots: 10, away_shots: 7, home_corners: 0, away_corners: 4 })
    assert.deepEqual(await readBatches(10), { home: complete[1].statistics, away: complete[0].statistics })
    assert.deepEqual(await app.details(10), { status: 200, data: { ...updated, message } })
    assert.deepEqual(await app.post(10), expected)
    assert.deepEqual(await disabled.post(10), expected)
    await setGrant(false)
    assert.equal((await app.post(10, operator.token)).status, 403)
    assert.deepEqual(calls, [statisticsCall(10)])
  })

  await t.test('partial and empty batches are cached without losing nulls or known zeros', async (t) => {
    reply = (id) => batch(id, id === '11' ? [stats(2, null, 4), stats(1, 10, 3)] : [])
    for (const [id, expectedStats] of [[11, [10, null, 0, 4]], [12, [null, null, null, null]]] as const) {
      const response = await app.post(id)
      assert.equal(response.status, 200)
      assert.equal(response.data.outcome, 'unavailable')
      assert.equal(response.data.message, 'Some match statistics are unavailable.')
      const { homeShots, awayShots, homeCorners, awayCorners } = response.data.match
      assert.deepEqual([homeShots, awayShots, homeCorners, awayCorners], expectedStats)
      if (id === 12) assert.deepEqual([response.data.match.homeStatistics, response.data.match.awayStatistics], [[], []])
      assert.deepEqual({ ...response.data.match, message: 'Match details loaded.' }, (await app.details(id)).data)
      assert.equal('message' in response.data.match, false)
      assert.deepEqual(await app.post(id), response)
    }
    assert.deepEqual(calls.slice(1), [statisticsCall(11), statisticsCall(12)])
    const now = Date.now()
    t.mock.method(Date, 'now', () => now + 301_000)
    reply = (id) => batch(id, [stats(2, 7, 9)]) // An omitted team is allowed, and saved counts win.
    const retry = await app.post(11)
    assert.equal(retry.data.outcome, 'complete')
    assert.deepEqual(await snapshot(11), { home_shots: 10, away_shots: 7, home_corners: 0, away_corners: 4 })
    assert.deepEqual(await readBatches(11), { home: stats(1, 10, 3).statistics, away: stats(2, 7, 9).statistics })
    assert.equal(calls.at(-1), statisticsCall(11))
  })

  await t.test('backfills legacy-complete fixtures and merges partial teams, nulls and duplicate labels', async (t) => {
    const home = [
      { type: 'Direct Free Kicks', value: 0 }, { type: 'Ball Possession', value: '56%' },
      { type: 'expected_goals', value: 1.25 }, { type: 'expected_goals', value: 0.5 },
      { type: '__proto__', value: null }, { type: '  Provider label  ', value: { nested: [true, null, '⚽'] } },
    ]
    const away = [{ type: 'Direct Free Kicks', value: null }]
    const before = calls.length
    const { message, ...match } = (await app.details(25)).data
    const saved = await disabled.post(25)
    assert.deepEqual(saved, { status: 200, data: { match, outcome: 'complete',
      message: 'Shots and corners are saved, but no team statistics are available.' } })
    assert.deepEqual([match.homeStatistics, match.awayStatistics], [[], []])
    assert.deepEqual(await readBatches(25), unknownBatches)
    assert.equal(calls.length, before)
    reply = (id) => batch(id, [{ team: { id: 1 }, statistics: home }, { team: { id: 2 }, statistics: [] }])
    const partial = { status: 200, data: { match: { ...match, homeStatistics: home }, outcome: 'complete',
      message: 'Some match statistics are unavailable.' } }
    assert.deepEqual(await app.post(25), partial)
    assert.deepEqual(await readBatches(25), { home, away: [] })
    assert.deepEqual(await app.details(25), { status: 200, data: { ...partial.data.match, message } })
    assert.deepEqual(await app.post(25), partial) // Cooldown still applies to missing team batches.
    assert.deepEqual(calls.slice(before), [statisticsCall(25)])

    const now = Date.now()
    t.mock.method(Date, 'now', () => now + 301_000)
    const newEntry = { type: '__proto__', value: 'known' }
    const corrected = { type: 'expected_goals', value: 1.5 }
    reply = (id) => batch(id, [{ team: { id: 2 }, statistics: away }, { team: { id: 1 }, statistics: [
      { type: 'Direct Free Kicks', value: null }, corrected, newEntry, { type: 'Another new label', value: false },
    ] }])
    const homeStatistics = [home[0], home[1], corrected, home[3], newEntry, home[5], { type: 'Another new label', value: false }]
    const merged = { ...match, homeStatistics, awayStatistics: away }
    const refreshed = { status: 200, data: { match: merged, outcome: 'complete', message: 'Match statistics are complete.' } }
    assert.deepEqual(await app.post(25), refreshed)
    assert.deepEqual(await readBatches(25), { home: homeStatistics, away })
    assert.deepEqual(await app.details(25), { status: 200, data: { ...merged, message } })
    // A new service instance has no memory of either fetch; eligibility is persisted.
    assert.deepEqual(await (await start(api)).post(25), refreshed)
    assert.deepEqual(calls.slice(before), [statisticsCall(25), statisticsCall(25)])
  })

  await t.test('malformed or upstream failures leave the DB unchanged and cool down without retries', async () => {
    const cases: typeof reply[] = [
      () => new Response(null, { status: 429 }),
      () => { throw new Error('Provider unavailable') },
      () => Response.json({ errors: { quota: 'exceeded' }, paging: { total: 1 }, response: [] }),
      () => Response.json({ errors: [], paging: { total: 2 }, response: [] }),
      (id) => batch(id, [stats(1, 10, 0), stats(2, '7', 4)]),
      (id) => batch(id, [stats(1, 2_147_483_648, -1)]),
      (id) => batch(id, [stats(1, 1.5, null)]),
      (id) => batch(id, [stats(3, 9, 3)]),
      () => batch('99999', complete),
      (id) => batch(id, [complete[0], { team: { id: 1 }, statistics: [{ type: 'Missing value' }] }]),
      (id) => batch(id, [complete[0], { team: { id: 1 }, statistics: [{ type: ' ', value: 5 }] }]),
      (id) => batch(id, [complete[0], complete[0]]),
      (id) => batch(id, [complete[0], { team: { id: 1 }, statistics: [...complete[1].statistics, { type: 'Total Shots', value: 0 }] }]),
    ]
    for (const [i, respond] of cases.entries()) {
      const id = i < 9 ? i + 14 : i + 17
      const before = calls.length
      reply = respond
      assert.equal((await app.post(id)).status, 502)
      assert.equal((await app.post(id)).status, 503)
      assert.deepEqual(await snapshot(id), unknownStats)
      assert.deepEqual(await readBatches(id), unknownBatches)
      assert.deepEqual(calls.slice(before), [statisticsCall(id)])
    }
  })

  await t.test('same fixture requests share one fetch, other fixtures are busy, and concurrent known values win', async () => {
    const reached = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    reply = async (id) => { reached.resolve(); await release.promise; return batch(id, complete) }
    const before = calls.length
    const first = app.post(23)
    try {
      await Promise.race([reached.promise, first.then(({ status }) => { throw new Error(`Statistics did not reach provider: ${status}`) })])
      const second = app.post(23)
      assert.equal((await app.post(24)).status, 503)
      assert.deepEqual(calls.slice(before), [statisticsCall(23)])
      // The one-connection test pool can still take the write lock while provider I/O is waiting.
      await db.sequelize.transaction(async (transaction) => {
        await lockFootballWrites(db, transaction)
        await Match.update({ home_shots: 18 }, { where: { id: 23 }, transaction })
      })
      release.resolve()
      const updated = await first
      assert.equal(updated.status, 200)
      assert.equal(updated.data.outcome, 'complete')
      assert.equal(updated.data.match.homeShots, 18)
      assert.deepEqual(await second, updated)
      assert.deepEqual(await snapshot(24), unknownStats)
      assert.deepEqual(await readBatches(24), unknownBatches)
      assert.deepEqual(calls.slice(before), [statisticsCall(23)])
    } finally {
      release.resolve()
    }
  })

  await t.test('rechecks saved identity and eligibility after I/O and skips active imports', async () => {
    for (const correction of [{ away_team_id: 3 }, { status: 'NS' }]) {
      const activeApp = await start(api) // Separate app instance; no cooldown inherited from the previous case.
      await Match.update({ away_team_id: 2, status: 'FT' }, { where: { id: 24 } })
      reply = async (id) => {
        await db.sequelize.transaction(async (transaction) => {
          await lockFootballWrites(db, transaction)
          await Match.update(correction, { where: { id: 24 }, transaction })
        })
        return batch(id, complete)
      }
      assert.equal((await activeApp.post(24)).status, 409)
      assert.deepEqual(await snapshot(24), unknownStats)
      assert.deepEqual(await readBatches(24), unknownBatches)
    }
    await Match.update({ status: 'FT' }, { where: { id: 24 } })
    const reached = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    importGate = { reached: reached.resolve, release: release.promise }
    const importing = app.request('/football/import', admin.token, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leagueId: 39, season: 2024 }) })
    try {
      await Promise.race([reached.promise, importing.then(({ status }) => { throw new Error(`Import did not reach provider: ${status}`) })])
      const before = calls.length
      assert.equal((await app.post(24)).status, 503)
      assert.equal((await app.post(10)).data.outcome, 'complete')
      assert.equal(calls.length, before)
    } finally {
      release.resolve()
      assert.equal((await importing).status, 502)
    }
  })

  await t.test('typed rows enforce keys and cascade; a failed nested write rolls back counts and replacements', async () => {
    const original = [{ type: 'Nested', value: { before: ['keep'] } }]
    await db.sequelize.transaction((transaction) => insertStatistics(db.models, [{ matchId: 29, side: 'home', entries: original }], transaction))
    const metric = { match_id: 29, side: 'home', position: 0, label: 'Nested', value_kind: 'object',
      number_value: null, string_value: null, boolean_value: null } as const
    const failsWith = (code: string) => (error: unknown) => databaseError(error).code === code
    await assert.rejects(MatchStatistic.create(metric), failsWith('23505'))
    await assert.rejects(MatchStatistic.create({ ...metric, match_id: 999 }), failsWith('23503'))
    await assert.rejects(MatchStatistic.create({ ...metric, position: 1, value_kind: 'number' }), failsWith('23514'))
    const node = { match_id: 29, side: 'home', position: 0, node_index: 3, parent_index: 2, property_key: null,
      value_kind: 'null', number_value: null, string_value: null, boolean_value: null } as const
    await assert.rejects(MatchStatisticValue.create(node), failsWith('23503')) // No parent with index 2.
    await assert.rejects(MatchStatisticValue.create({ ...node, position: 1, parent_index: null }), failsWith('23503')) // No owning metric.
    await assert.rejects(MatchStatisticValue.create({ ...node, parent_index: 3 }), failsWith('23514')) // No cycles.

    const constraint = 'test_reject_nested_statistic'
    await query.addConstraint('match_statistic_value_nodes', { type: 'check', fields: ['string_value'], name: constraint,
      where: { string_value: { [Op.ne]: 'reject this value' } } })
    const incoming = { type: 'Nested', value: { after: ['reject this value'] } }
    reply = (id) => batch(id, [complete[0], { team: { id: 1 }, statistics: [...complete[1].statistics, incoming] }])
    const storageApp = await start(api) // Do not inherit the provider-failure cooldown for fixture 29.
    try {
      assert.equal((await storageApp.post(29)).status, 500)
      assert.deepEqual(await snapshot(29), unknownStats)
      assert.deepEqual(await readBatches(29), { home: original, away: [] })
      assert.equal(await MatchStatistic.count({ where: { match_id: 29 } }), 1)
      assert.equal(await MatchStatisticValue.count({ where: { match_id: 29 } }), 2)
    } finally {
      await query.removeConstraint('match_statistic_value_nodes', constraint)
    }

    assert.equal((await (await start(api)).post(29)).data.outcome, 'complete')
    assert.deepEqual(await readBatches(29), { home: [incoming, ...complete[1].statistics], away: complete[0].statistics })
    assert.equal(await MatchStatisticValue.count({ where: { match_id: 29 } }), 2)
    await Match.destroy({ where: { id: 29 } })
    assert.equal(await MatchStatistic.count({ where: { match_id: 29 } }), 0)
    assert.equal(await MatchStatisticValue.count({ where: { match_id: 29 } }), 0)
    assert.equal((await app.details(29)).status, 404)
  })
})
