import { SignJWT, jwtVerify } from 'jose'
import { http, HttpResponse } from 'msw'
import { z } from 'zod'
import mockTeamLogo from '../assets/mock-team.svg?no-inline'
import { apiBasePath as mockApiBase } from '../config/env'
import { importAccessSchema, loginSchema, signupSchema, userSchema, type User } from '../schemas/auth'
import { defaultMatchOrdering, downloadInputSchema, knownMatchStatistics, needsMatchStatistics, predictionInputSchema, readMatchOrdering, type DownloadInput, type MatchDetail, type MatchOrdering, type MatchRow, type PredictionResponse } from '../schemas/football'
import { parsePageParams } from '../schemas/page'
import { leagues } from '../constants/leagues'
import { teamHistoryLimit } from '../constants/teamHistory'
import { isMatchStatisticsEligible } from '../utils/matchPresentation'
import { parsePositiveId } from '../utils/parsePositiveId'

// Public demo fixture; never use this key or issuer for a real API.
const demoKey = new TextEncoder().encode('football-stats-msw-development-fixture-only')
const issuer = 'football-stats-msw-demo'
const audience = 'football-stats-local'
const grantKey = 'football-stats.mock-demo-grant'
const demoAdminId = '6d4ab441-3b7c-4a9a-8e14-000000000001'
const demoUserId = '6d4ab441-3b7c-4a9a-8e14-000000000002'
const accountIdSchema = z.uuid()
const accounts = new Map<string, { user: User; password: string }>([
  ['demo-admin@football-stats.test', { user: { id: demoAdminId, name: 'Demo Admin', email: 'demo-admin@football-stats.test', role: 'admin', canImportFootball: true }, password: 'football-stats-demo' }],
  ['demo@football-stats.test', { user: { id: demoUserId, name: 'Demo Fan', email: 'demo@football-stats.test', role: 'user', canImportFootball: sessionStorage.getItem(grantKey) === 'true' }, password: 'football-stats-demo' }],
])
if (sessionStorage.getItem('football-stats.mock-many-users') === 'true') {
  for (let i = 1; i <= 25; i++) {
    const email = `demo-fan-${i}@football-stats.test`
    const id = `6d4ab441-3b7c-4a9a-8e14-${String(i + 2).padStart(12, '0')}`
    accounts.set(email, { user: { id, name: `Demo Fan ${i}`, email, role: 'user', canImportFootball: false }, password: 'football-stats-demo' })
  }
}

function failure(message: string, status: number) {
  return HttpResponse.json({ message }, { status })
}

async function issueToken(user: User, status = 200) {
  const issuedAt = Math.floor(Date.now() / 1000)
  const token = await new SignJWT({ name: user.name, email: user.email })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.id).setIssuer(issuer).setAudience(audience).setJti(crypto.randomUUID())
    .setIssuedAt(issuedAt).setExpirationTime(issuedAt + 3600)
    .sign(demoKey)
  return HttpResponse.json({ token, message: status === 201 ? 'Account created successfully.' : 'Signed in successfully.' }, { status })
}

async function bearerUser(request: Request) {
  const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, demoKey, { algorithms: ['HS256'], issuer, audience, requiredClaims: ['exp', 'sub'] })
    const account = typeof payload.email === 'string' ? accounts.get(payload.email) : undefined
    if (account) return account.user.id === payload.sub ? account.user : null
    // A session for an in-memory sign-up still works after a demo page reload.
    const fallback = userSchema.safeParse({ id: payload.sub, name: payload.name, email: payload.email, role: 'user', canImportFootball: false })
    return fallback.success ? fallback.data : null
  } catch {
    return null
  }
}

const catalogLeagues = [
  ...leagues.map(({ id: slug, name, country }, i) => ({ slug, id: [39, 140, 78, 135, 61][i], name, country })),
  { slug: 'eredivisie', id: 88, name: 'Eredivisie', country: 'Netherlands' },
  { slug: 'local-league', id: 987, name: 'Local League', country: 'England' },
]
const firstImportSeason = 2019
const currentImportSeason = () => new Date().getUTCFullYear()
const teamNames = new Map([
  [39, ['Arsenal', 'Chelsea', 'Liverpool', 'Brentford']], [140, ['Barcelona', 'Real Madrid']], [78, ['Bayern Munich', 'Borussia Dortmund']],
  [135, ['Inter Milan', 'Juventus']], [61, ['Paris Saint-Germain', 'Marseille']], [88, ['Ajax', 'PSV Eindhoven']],
])
const emptyDemo = sessionStorage.getItem('football-stats.mock-empty') === 'true'
const denseHistory = sessionStorage.getItem('football-stats.mock-dense-history') === 'true'
const providerState = sessionStorage.getItem('football-stats.mock-provider-state')
type MatchCounts = Pick<MatchDetail, 'homeShots' | 'awayShots' | 'homeCorners' | 'awayCorners'>
type MatchBatches = Pick<MatchDetail, 'homeStatistics' | 'awayStatistics'>
const storedStatistics = new Map<number, MatchCounts & MatchBatches>()
const syncedAt = '2025-01-01T00:00:00.000Z'
const storedPairs = emptyDemo ? [] : [2024, 2023].flatMap((season) => [39, 140].map((leagueId) => ({ leagueId, season, syncedAt })))
if (sessionStorage.getItem('football-stats.mock-custom') === 'true') storedPairs.push({ leagueId: 987, season: 2018, syncedAt })
const logoUrl = new URL(mockTeamLogo, location.href).href

function teamsFor({ id, country }: typeof catalogLeagues[number]) {
  return (teamNames.get(id) ?? []).map((name, index) => ({ id: id * 10 + index, name, country, logoUrl: index === 0 ? logoUrl : null, venueId: null, elo: [1520, 1492, 1510, 1488][index] }))
}

function demoPrediction(teamA: number, teamB: number): PredictionResponse {
  // Illustrative future schedule, separate from the demo's imported historical results.
  const league = catalogLeagues.find(({ id }) => id === 39)!
  const [arsenal, chelsea, liverpool] = teamsFor(league)
  for (const { id, home, away, daysAhead } of [
    { id: 1557480, home: arsenal, away: chelsea, daysAhead: 3 },
    { id: 1557481, home: chelsea, away: liverpool, daysAhead: 10 },
  ]) {
    if (!(home.id === teamA && away.id === teamB) && !(home.id === teamB && away.id === teamA)) continue
    const kickoff = new Date()
    kickoff.setUTCDate(kickoff.getUTCDate() + daysAhead)
    kickoff.setUTCHours(20, 0, 0, 0)
    const team = ({ id, name, logoUrl }: typeof arsenal) => ({ id, name, logoUrl })
    return {
      fixture: {
        id, leagueId: league.id, leagueName: league.name,
        season: kickoff.getUTCFullYear() - (kickoff.getUTCMonth() < 6 ? 1 : 0),
        kickoffAt: kickoff.toISOString(), homeTeam: team(home), awayTeam: team(away),
      },
      prediction: home === arsenal && providerState !== 'empty' ? {
        homePercent: 55, drawPercent: 25, awayPercent: 20,
        winner: { id: home.id, name: home.name, comment: 'Win or draw' },
        advice: 'Double chance: Arsenal or draw',
      } : null,
    }
  }
  return { fixture: null, prediction: null }
}

function matchesFor(league: typeof catalogLeagues[number], year: number) {
  const teams = teamsFor(league)
  const match = (index: number, home: number, away: number, homeGoals: number | null, awayGoals: number | null, status = 'FT') => ({
    id: year * 10_000 + league.id * 10 + index, leagueId: league.id, leagueName: league.name, season: year, venueId: null,
    kickoffAt: new Date(Date.UTC(year, 7, 20 + index * 7, 15)).toISOString(), round: `Regular Season - ${index + 1}`, status,
    homeTeamId: teams[home].id, homeTeam: teams[home].name, homeLogoUrl: teams[home].logoUrl,
    awayTeamId: teams[away].id, awayTeam: teams[away].name, awayLogoUrl: teams[away].logoUrl,
    homeGoals, awayGoals,
  })
  if (!teams.length) return []
  return [match(0, 0, 1, 2, 1), ...(league.id === 39 ? [
    match(1, 1, 0, 0, 3), match(2, 1, 2, 1, 1), match(3, 3, 0, null, null, 'NS'), match(4, 0, 3, null, null),
    ...(denseHistory && year === 2024 ? Array.from({ length: 52 }, (_, i) => ({
      ...(i === 51 ? match(i + 5, 2, 0, 1, 2) : match(i + 5, 0, 1, 2, 1)),
      kickoffAt: new Date(Date.UTC(year, 10, 1, i)).toISOString(),
    })) : []),
  ] : [])]
}

const played = (match: ReturnType<typeof matchesFor>[number]) => ['FT', 'AET', 'PEN'].includes(match.status) && match.homeGoals !== null && match.awayGoals !== null

function savedMatchesFor(league: typeof catalogLeagues[number], season: number) {
  // Illustrative snapshots for each fixture, independent of the current team ratings.
  return matchesFor(league, season).map((match, index) => ({
    ...match,
    venueName: match.homeTeam === 'Arsenal' ? 'Emirates Stadium' : null,
    homeElo: played(match) && index !== 1 ? 1504 + index : null,
    awayElo: played(match) && index !== 1 ? 1497 - index : null,
  }))
}

function demoTeamStatistics(counts: MatchCounts, partial = false): MatchBatches {
  return {
    homeStatistics: [
      { type: 'Total Shots', value: counts.homeShots },
      { type: 'Corner Kicks', value: counts.homeCorners },
      { type: 'Direct Free Kicks', value: 0 },
      { type: 'Ball Possession', value: '56%' },
      { type: 'Direct Free Kicks', value: 2 },
      { type: 'Provider Breakdown', value: { periods: [0, null], note: '<b>sample</b>', ['__proto__']: 'provider data' } },
    ],
    awayStatistics: partial ? [] : [
      { type: 'Ball Possession', value: '44%' },
      { type: 'Direct Free Kicks', value: null },
      { type: 'Corner Kicks', value: counts.awayCorners },
      { type: 'Total Shots', value: counts.awayShots },
      { type: 'Direct Free Kicks', value: 3 },
    ],
  }
}

function savedMatchDetail(id: number): MatchDetail | undefined {
  for (const { leagueId, season } of storedPairs) {
    const league = catalogLeagues.find((row) => row.id === leagueId)!
    const match = savedMatchesFor(league, season).find((row) => row.id === id)
    if (!match) continue
    const hasSavedCounts = played(match) && id !== 20240392
    const counts = {
      homeShots: hasSavedCounts ? 10 : null,
      awayShots: id === 20240391 ? 0 : null,
      homeCorners: hasSavedCounts ? 0 : null,
      awayCorners: hasSavedCounts ? 4 : null,
    }
    return {
      ...match,
      leagueCountry: league.country,
      venueCity: match.venueName === 'Emirates Stadium' ? 'London' : null,
      ...counts,
      homeStatistics: [], awayStatistics: [],
      // Seed both saved batches on one demo fixture, including a provider count that differs from the legacy summary.
      ...(id === 20240390 ? demoTeamStatistics({ ...counts, homeShots: 11 }) : {}),
      ...storedStatistics.get(id),
    }
  }
}

const matchNameCollator = new Intl.Collator('en', { sensitivity: 'accent' })

function matchSortValue(row: MatchRow, sort: MatchOrdering['sort']) {
  if (sort === 'kickoffAt') return Date.parse(row.kickoffAt)
  if (sort === 'venueName') {
    const venue = row.venueName?.trim()
    return !venue || /^unknown(?: venue)?$/i.test(venue) ? null : venue
  }
  return row[sort]
}

function compareMatches(a: MatchRow, b: MatchRow, { sort, order }: MatchOrdering) {
  const left = matchSortValue(a, sort)
  const right = matchSortValue(b, sort)
  if (left == null && right != null) return 1
  if (right == null && left != null) return -1
  const comparison = typeof left === 'number' && typeof right === 'number' ? left - right
    : typeof left === 'string' && typeof right === 'string' ? matchNameCollator.compare(left, right) : 0
  return (order === 'asc' ? comparison : -comparison) || Date.parse(b.kickoffAt) - Date.parse(a.kickoffAt) || b.id - a.id
}

function mockList(resource: 'leagues' | 'teams' | 'matches') {
  return http.get(`${mockApiBase}/football/${resource}`, async ({ request }) => {
    if (!await bearerUser(request)) return failure('Your session is no longer valid.', 401)
    const params = new URL(request.url).searchParams
    const page = parsePageParams(params)
    if (!page) return failure('Invalid pagination.', 400)
    const { limit, offset } = page
    const leagueId = params.get('leagueId')
    const season = params.get('season')
    const from = params.get('from')
    const to = params.get('to')
    const playedOnly = params.get('playedOnly')
    const teamA = parsePositiveId(params.get('teamA'))
    const teamB = parsePositiveId(params.get('teamB'))
    const { sort, order } = readMatchOrdering(params)
    if (resource === 'matches' && ((!sort && params.has('sort')) || (!order && params.has('order')))) {
      return failure('Invalid match sort or order.', 400)
    }
    if (resource === 'matches' && ((playedOnly !== null && playedOnly !== 'true' && playedOnly !== 'false') ||
      ((params.has('teamA') || params.has('teamB')) && (!teamA || !teamB || teamA === teamB)))) {
      return failure('Choose two different teams or leave both filters unset.', 400)
    }
    const pairs = storedPairs.filter((pair) => (!leagueId || String(pair.leagueId) === leagueId) && (!season || String(pair.season) === season))
      .map(({ leagueId, season, syncedAt }) => ({ league: catalogLeagues.find(({ id }) => id === leagueId)!, season, syncedAt }))
    const rows = resource === 'leagues'
      ? pairs.map(({ league: { id, name, country }, season, syncedAt }) => ({ id, name, country, season, syncedAt, logoUrl: null }))
      : resource === 'teams'
        ? [...new Map(pairs.map(({ league }) => [league.id, league])).values()]
          .flatMap(teamsFor)
        : pairs.flatMap(({ league, season }) => savedMatchesFor(league, season))
          .filter(({ kickoffAt }) => (!from || Date.parse(kickoffAt) >= Date.parse(from)) && (!to || Date.parse(kickoffAt) < Date.parse(to)))
          .filter((row) => (playedOnly !== 'true' || played(row)) && (!teamA || (
            (row.homeTeamId === teamA && row.awayTeamId === teamB) || (row.homeTeamId === teamB && row.awayTeamId === teamA)
          )))
          .sort((a, b) => compareMatches(a, b, { sort: sort ?? defaultMatchOrdering.sort, order: order ?? defaultMatchOrdering.order }))
    const message = { leagues: 'Leagues loaded.', teams: 'Teams loaded.', matches: 'Matches loaded.' }[resource]
    return HttpResponse.json({ rows: rows.slice(offset, offset + limit), limit, offset, total: rows.length, message })
  })
}

// MSW acts as the server; the application never formats CSV rows.
function mockCsv<T>(rows: T[], columns: readonly (keyof T & string)[]) {
  const lines = rows.map((row) => columns.map((column) => {
    const value = row[column]
    const text = String(value ?? '')
    const safe = typeof value === 'string' && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text) ? `'${text}` : text
    return `"${safe.replaceAll('"', '""')}"`
  }).join(','))
  return new TextEncoder().encode([columns.join(','), ...lines, ''].join('\r\n'))
}

function csvAttachment(league: typeof catalogLeagues[number], { season, dataset }: DownloadInput) {
  const filenameSlug = league.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const bytes = dataset === 'teams'
    ? mockCsv(teamsFor(league), ['id', 'name', 'country', 'logoUrl', 'venueId', 'elo'])
    : mockCsv(matchesFor(league, season), ['id', 'leagueId', 'season', 'kickoffAt', 'round', 'status', 'venueId', 'homeTeamId', 'homeTeam', 'awayTeamId', 'awayTeam', 'homeGoals', 'awayGoals'])
  return new HttpResponse(bytes, { headers: {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filenameSlug}-${season}-${dataset}.csv"`,
    'X-Result-Message': 'CSV download is ready.',
    'Access-Control-Expose-Headers': 'Content-Disposition, X-Result-Message',
    'Cache-Control': 'no-store',
  } })
}

function mockStatistics(match: MatchDetail) {
  const complete = knownMatchStatistics(match) === 4
  return HttpResponse.json({ match, outcome: complete ? 'complete' : 'unavailable',
    message: complete ? 'Match statistics are complete.' : 'Some match statistics are unavailable.' })
}

export const handlers = [
  http.post(`${mockApiBase}/auth/login`, async ({ request }) => {
    const login = loginSchema.safeParse(await request.json().catch(() => null))
    if (!login.success) return failure('Check your email and password.', 400)
    const account = accounts.get(login.data.email)
    if (!account || account.password !== login.data.password) return failure('Incorrect email or password.', 401)
    return issueToken(account.user)
  }),
  http.post(`${mockApiBase}/auth/signup`, async ({ request }) => {
    const signup = signupSchema.safeParse(await request.json().catch(() => null))
    if (!signup.success) return failure('Check your account details.', 400)
    const { name, email, password } = signup.data
    if (accounts.has(email)) return failure('An account with that email already exists.', 409)
    const user: User = { id: crypto.randomUUID(), name, email, role: 'user', canImportFootball: false }
    accounts.set(email, { user, password })
    return issueToken(user, 201)
  }),
  http.get(`${mockApiBase}/auth/me`, async ({ request }) => {
    const user = await bearerUser(request)
    return user ? HttpResponse.json({ ...user, message: 'Account details loaded.' }) : failure('Your session is no longer valid.', 401)
  }),
  http.get(`${mockApiBase}/admin/users`, async ({ request }) => {
    const user = await bearerUser(request)
    if (!user) return failure('Your session is no longer valid.', 401)
    if (user.role !== 'admin') return failure('Administrator access is required.', 403)
    const page = parsePageParams(new URL(request.url).searchParams)
    if (!page) return failure('Invalid pagination.', 400)
    const { limit, offset } = page
    return HttpResponse.json({ rows: [...accounts.values()].slice(offset, offset + limit).map((account) => account.user), limit, offset, total: accounts.size, message: 'Users loaded.' })
  }),
  http.post(`${mockApiBase}/admin/users/:id/import-access`, async ({ request, params }) => {
    const user = await bearerUser(request)
    if (!user) return failure('Your session is no longer valid.', 401)
    if (user.role !== 'admin') return failure('Administrator access is required.', 403)
    const input = importAccessSchema.safeParse(await request.json().catch(() => null))
    const id = accountIdSchema.safeParse(params.id)
    if (!id.success || !input.success) return failure('Send a user UUID and only an enabled boolean.', 400)
    const account = [...accounts.values()].find(({ user }) => user.id === id.data)
    if (!account) return failure('User not found.', 404)
    if (account.user.role === 'admin') return failure('Admin access cannot be changed.', 409)
    account.user = { ...account.user, canImportFootball: input.data.enabled }
    if (account.user.id === demoUserId) sessionStorage.setItem(grantKey, String(input.data.enabled))
    return HttpResponse.json({ ...account.user, message: input.data.enabled ? 'Football import access granted.' : 'Football import access revoked.' })
  }),
  http.get(`${mockApiBase}/football/overview`, async ({ request }) => {
    if (!await bearerUser(request)) return failure('Your session is no longer valid.', 401)
    const requestedSeason = new URL(request.url).searchParams.get('season')
    const season = Number(requestedSeason ?? Math.max(...storedPairs.map((pair) => pair.season)))
    return HttpResponse.json({
      sample: true,
      message: 'Football overview loaded.',
      rows: storedPairs.filter((pair) => pair.season === season).map(({ leagueId }) => {
        const league = catalogLeagues.find(({ id }) => id === leagueId)!
        const fixtures = matchesFor(league, season).filter(played)
        return { id: league.slug, leagueId, season, league: league.name, country: league.country, clubs: teamsFor(league).length, matches: fixtures.length, goals: fixtures.reduce((sum, row) => sum + (row.homeGoals ?? 0) + (row.awayGoals ?? 0), 0) }
      }),
    })
  }),
  http.get(`${mockApiBase}/football/import-options`, async ({ request }) => {
    const user = await bearerUser(request)
    if (!user) return failure('Your session is no longer valid.', 401)
    const latestSeason = currentImportSeason()
    return HttpResponse.json({
      canImport: user.canImportFootball && providerState !== 'unconfigured',
      message: 'Football import options loaded.',
      leagues: catalogLeagues.map(({ id, name, country }) => ({ id, name, country })),
      seasons: Array.from({ length: latestSeason - firstImportSeason + 1 }, (_, index) => latestSeason - index),
    })
  }),
  http.post(`${mockApiBase}/football/download`, async ({ request }) => {
    const user = await bearerUser(request)
    if (!user) return failure('Your session is no longer valid.', 401)
    const input = downloadInputSchema.safeParse(await request.json().catch(() => null))
    if (!input.success) return failure('Choose a valid league, season, dataset, and source.', 400)
    const { leagueId, season, source } = input.data
    const pair = storedPairs.find((pair) => pair.leagueId === leagueId && pair.season === season)
    const league = catalogLeagues.find(({ id }) => id === leagueId)
    if (source === 'provider') {
      if (!user.canImportFootball) return failure('Your account is not allowed to import football data.', 403)
      if (!league || season < firstImportSeason || season > currentImportSeason()) {
        return failure('Choose a supported league and season.', 400)
      }
      if (providerState === 'unconfigured') return failure('Football imports are disabled. Ask the administrator to configure the football data provider.', 503)
      if (providerState === 'busy') return failure('Another football import is in progress. Wait for it to finish, then try again.', 503)
      const refreshedAt = new Date().toISOString()
      if (pair) pair.syncedAt = refreshedAt
      else storedPairs.push({ leagueId, season, syncedAt: refreshedAt })
    } else if (!pair || !league) {
      return failure('No saved data exists for this league and season.', 404)
    }
    return csvAttachment(league, input.data)
  }),
  mockList('leagues'),
  mockList('teams'),
  mockList('matches'),
  http.get(`${mockApiBase}/football/predictions`, async ({ request }) => {
    const user = await bearerUser(request)
    if (!user) return failure('Your session is no longer valid.', 401)
    if (!user.canImportFootball) return failure('Live football import access is required.', 403)
    const params = new URL(request.url).searchParams
    const readId = (name: string) => {
      const values = params.getAll(name)
      return values.length === 1 && /^[0-9]+$/.test(values[0]) ? Number(values[0]) : undefined
    }
    const input = predictionInputSchema.safeParse({ teamA: readId('teamA'), teamB: readId('teamB') })
    if (params.size !== 2 || !input.success) return failure('Choose exactly two different teams.', 400)
    const { teamA, teamB } = input.data
    const saved = catalogLeagues.filter(({ id }) => storedPairs.some(({ leagueId }) => leagueId === id)).flatMap(teamsFor)
    if (![teamA, teamB].every((id) => saved.some((team) => team.id === id))) return failure('Team not found.', 404)
    if (providerState === 'busy' || providerState === 'unconfigured') return failure('Football predictions are temporarily unavailable.', 503)
    if (providerState === 'error') return failure('Could not load football predictions from the provider.', 502)
    const result = demoPrediction(teamA, teamB)
    const message = result.prediction ? 'Football prediction loaded.'
      : result.fixture ? 'No prediction is available for the next fixture.' : 'No upcoming fixture found for these teams.'
    return HttpResponse.json({ ...result, message }, { headers: { 'Cache-Control': 'no-store' } })
  }),
  http.get(`${mockApiBase}/football/matches/:matchId`, async ({ request, params }) => {
    if (!await bearerUser(request)) return failure('Your session is no longer valid.', 401)
    const id = typeof params.matchId === 'string' ? parsePositiveId(params.matchId) : undefined
    if (!id || new URL(request.url).searchParams.size) return failure('Invalid match detail request.', 400)
    const match = savedMatchDetail(id)
    return match ? HttpResponse.json({ ...match, message: 'Match details loaded.' }) : failure('Match not found.', 404)
  }),
  http.post(`${mockApiBase}/football/matches/:matchId/statistics`, async ({ request, params }) => {
    const user = await bearerUser(request)
    if (!user) return failure('Your session is no longer valid.', 401)
    if (!user.canImportFootball) return failure('Your account is not allowed to import football data.', 403)
    const id = typeof params.matchId === 'string' ? parsePositiveId(params.matchId) : undefined
    if (!id || new URL(request.url).searchParams.size || await request.text()) {
      return failure('Invalid match statistics request.', 400)
    }
    const match = savedMatchDetail(id)
    if (!match) return failure('Match not found.', 404)
    if (!isMatchStatisticsEligible(match.status)) return failure('Statistics require a completed fixture.', 409)
    if (!needsMatchStatistics(match)) return mockStatistics(match)
    if (providerState === 'busy' || providerState === 'unconfigured') return failure('Football statistics are temporarily unavailable.', 503)
    if (providerState === 'error') return failure('Could not load football statistics from the provider.', 502)
    if (providerState === 'empty') return mockStatistics(match)
    const partial = providerState === 'partial'
    const counts = {
      homeShots: match.homeShots ?? 10,
      awayShots: match.awayShots ?? (partial ? null : 7),
      homeCorners: match.homeCorners ?? 0,
      awayCorners: match.awayCorners ?? (partial ? null : 4),
    }
    const batches = demoTeamStatistics(counts, partial)
    const snapshot = { ...counts, ...batches, awayStatistics: partial ? match.awayStatistics : batches.awayStatistics }
    storedStatistics.set(id, snapshot)
    return mockStatistics({ ...match, ...snapshot })
  }),
  http.get(`${mockApiBase}/football/teams/:id/profile`, async ({ request, params }) => {
    const user = await bearerUser(request)
    if (!user) return failure('Your session is no longer valid.', 401)
    const id = typeof params.id === 'string' ? parsePositiveId(params.id) : undefined
    if (!id || new URL(request.url).searchParams.size) return failure('Invalid team profile request.', 400)
    const imported = catalogLeagues.filter((league) => storedPairs.some((pair) => pair.leagueId === league.id))
    const team = imported.flatMap(teamsFor).find((row) => row.id === id)
    if (!team) return failure('Team not found.', 404)
    const saved = storedPairs.flatMap((pair) => matchesFor(imported.find((league) => league.id === pair.leagueId)!, pair.season))
      .filter((row) => played(row) && (row.homeTeamId === id || row.awayTeamId === id))
      .sort((a, b) => b.kickoffAt.localeCompare(a.kickoffAt) || b.id - a.id)
    // Demo provider history uses the same fixture pool unless simulating an empty result.
    const fromProvider = user.canImportFootball && providerState !== 'unconfigured' && providerState !== 'busy'
    const recent = (fromProvider && providerState === 'empty' ? [] : saved).slice(0, teamHistoryLimit)
    const total = (against: boolean) => saved.reduce((sum, row) => sum + ((row.homeTeamId === id) !== against ? row.homeGoals! : row.awayGoals!), 0)
    return HttpResponse.json({
      team, played: saved.length,
      avgGoalsFor: saved.length ? total(false) / saved.length : null,
      avgGoalsAgainst: saved.length ? total(true) / saved.length : null,
      historySource: fromProvider ? 'provider' : 'saved',
      message: 'Team profile loaded.',
      recent, home: recent.filter((row) => row.homeTeamId === id), away: recent.filter((row) => row.awayTeamId === id),
    })
  }),
]
