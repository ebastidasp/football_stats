import type { RequestHandler } from 'express'
import { z } from 'zod'
import { HttpError } from '../http-error.js'
import { providerId, seasonYear } from '../services/api-football.schemas.js'
import type { FootballDownloadService } from '../services/football-download.service.js'
import type { FootballImportService } from '../services/football-import.service.js'
import type { FootballPredictionsService } from '../services/football-predictions.service.js'
import type { FootballStatisticsService } from '../services/football-statistics.service.js'
import type { FootballService } from '../services/football.service.js'
import { numericQuery, pagination } from './query-filters.js'

const idQuery = numericQuery.pipe(providerId)
const seasonFilter = numericQuery.pipe(seasonYear).optional()
const filters = pagination.extend({
  leagueId: idQuery.optional(), season: seasonFilter,
})
const matchFilters = filters.extend({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  playedOnly: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  teamA: idQuery.optional(), teamB: idQuery.optional(),
  sort: z.enum(['kickoffAt', 'homeTeam', 'awayTeam', 'venueName', 'homeElo', 'awayElo']).optional(),
  order: z.enum(['asc', 'desc']).optional(),
}).refine(({ from, to }) => !from || !to || Date.parse(from) < Date.parse(to))
  .refine(({ teamA, teamB }) => teamA === undefined ? teamB === undefined : teamB !== undefined && teamA !== teamB)

const predictionQuery = z.strictObject({ teamA: idQuery, teamB: idQuery }).refine(({ teamA, teamB }) => teamA !== teamB)
const importBody = z.strictObject({ leagueId: providerId, season: seasonYear })
const downloadBody = importBody.extend({ dataset: z.enum(['matches', 'teams']), source: z.enum(['provider', 'saved']) })
const listMessages = { leagues: 'Leagues loaded.', teams: 'Teams loaded.', matches: 'Matches loaded.' }

export function createFootballController(service: FootballService, importer: FootballImportService, download: FootballDownloadService, statistics: FootballStatisticsService, predictions: FootballPredictionsService) {
  const overview: RequestHandler = async (req, res) => {
    const parsed = seasonFilter.safeParse(req.query.season)
    if (!parsed.success) throw new HttpError(400, 'Invalid season.')
    res.json({ ...await service.overview(parsed.data), message: 'Football overview loaded.' })
  }
  const list = (resource: 'leagues' | 'teams' | 'matches'): RequestHandler => async (req, res) => {
    const parsed = (resource === 'matches' ? matchFilters : filters).safeParse(req.query)
    if (!parsed.success) throw new HttpError(400, 'Invalid football filters.')
    res.json({ ...await service[resource](parsed.data), message: listMessages[resource] })
  }
  const teamProfile: RequestHandler = async (req, res) => {
    const parsed = idQuery.safeParse(req.params.teamId)
    if (!parsed.success) throw new HttpError(400, 'Invalid team ID.')
    if (Object.keys(req.query).length) throw new HttpError(400, 'Team profiles do not accept query parameters.')
    res.json({ ...await service.teamProfile(parsed.data, res.locals.user.canImportFootball), message: 'Team profile loaded.' })
  }
  const matchDetails: RequestHandler = async (req, res) => {
    const parsed = idQuery.safeParse(req.params.matchId)
    if (!parsed.success) throw new HttpError(400, 'Invalid match ID.')
    if (Object.keys(req.query).length) throw new HttpError(400, 'Match details do not accept query parameters.')
    res.json({ ...await service.matchDetails(parsed.data), message: 'Match details loaded.' })
  }
  const matchStatistics: RequestHandler = async (req, res) => {
    const parsed = idQuery.safeParse(req.params.matchId)
    if (!parsed.success) throw new HttpError(400, 'Invalid match ID.')
    // Check framing instead of parsing JSON: all nonempty bodies, regardless of media type, are invalid.
    if (Object.keys(req.query).length || req.get('transfer-encoding') || Number(req.get('content-length') ?? 0) > 0) {
      throw new HttpError(400, 'Match statistics do not accept a request body or query parameters.')
    }
    const result = await statistics(parsed.data, res.locals.user.canImportFootball)
    const { homeStatistics, awayStatistics } = result.match
    const message = result.outcome === 'complete' && homeStatistics.length && awayStatistics.length
      ? 'Match statistics are complete.'
      : result.outcome === 'complete' && !homeStatistics.length && !awayStatistics.length
        ? 'Shots and corners are saved, but no team statistics are available.'
        : 'Some match statistics are unavailable.'
    res.json({ ...result, message })
  }
  const importOptions: RequestHandler = (_req, res) => {
    res.json({ ...importer.options(res.locals.user.canImportFootball), message: 'Football import options loaded.' })
  }
  const importSeason: RequestHandler = async (req, res) => {
    const parsed = importBody.safeParse(req.body)
    if (!parsed.success) throw new HttpError(400, 'Send only numeric integer leagueId and season fields as JSON.')
    const result = await importer.import(res.locals.user.canImportFootball, parsed.data)
    res.json({ ...result, message: result.imported ? 'Football data imported successfully.' : 'Football data is already saved for this league and season.' })
  }
  const downloadSeason: RequestHandler = async (req, res) => {
    const parsed = downloadBody.safeParse(req.body)
    if (!parsed.success) throw new HttpError(400, 'Send only leagueId, season, dataset (matches or teams), and source (provider or saved) as JSON.')
    const { filename, body } = await download(res.locals.user.canImportFootball, parsed.data)
    res.set('Content-Type', 'text/csv; charset=utf-8')
    res.set('Content-Disposition', `attachment; filename="${filename}"`)
    res.set('X-Result-Message', 'CSV download is ready.')
    res.send(body)
  }
  const getPredictions: RequestHandler = async (req, res) => {
    const parsed = predictionQuery.safeParse(req.query)
    if (!parsed.success || req.get('transfer-encoding') || Number(req.get('content-length') ?? 0) > 0) {
      throw new HttpError(400, 'Send only distinct positive teamA and teamB query IDs.')
    }
    const result = await predictions(parsed.data, res.locals.user.canImportFootball)
    const message = result.prediction ? 'Football prediction loaded.'
      : result.fixture ? 'No prediction is available for the next fixture.' : 'No upcoming fixture found for these teams.'
    res.json({ ...result, message })
  }
  return { overview, leagues: list('leagues'), teams: list('teams'), teamProfile, matches: list('matches'), matchDetails, matchStatistics, predictions: getPredictions, importOptions, importSeason, downloadSeason }
}
