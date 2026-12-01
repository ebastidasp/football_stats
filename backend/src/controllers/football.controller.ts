import type { Request, Response } from 'express'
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

export class FootballController {
  constructor(
    private readonly service: FootballService,
    private readonly importer: FootballImportService,
    private readonly download: FootballDownloadService,
    private readonly fetchStatistics: FootballStatisticsService,
    private readonly fetchPredictions: FootballPredictionsService,
  ) {}

  overview = async (req: Request, res: Response) => {
    const parsed = seasonFilter.safeParse(req.query.season)
    if (!parsed.success) throw new HttpError(400, 'Invalid season.')
    res.json({ ...await this.service.overview(parsed.data), message: 'Football overview loaded.' })
  }

  leagues = (req: Request, res: Response) => this.list(req, res, 'leagues')
  teams = (req: Request, res: Response) => this.list(req, res, 'teams')
  matches = (req: Request, res: Response) => this.list(req, res, 'matches')

  private async list(req: Request, res: Response, resource: keyof typeof listMessages) {
    const parsed = (resource === 'matches' ? matchFilters : filters).safeParse(req.query)
    if (!parsed.success) throw new HttpError(400, 'Invalid football filters.')
    res.json({ ...await this.service[resource](parsed.data), message: listMessages[resource] })
  }

  teamProfile = async (req: Request, res: Response) => {
    const parsed = idQuery.safeParse(req.params.teamId)
    if (!parsed.success) throw new HttpError(400, 'Invalid team ID.')
    if (Object.keys(req.query).length) throw new HttpError(400, 'Team profiles do not accept query parameters.')
    res.json({ ...await this.service.teamProfile(parsed.data, res.locals.user.canImportFootball), message: 'Team profile loaded.' })
  }

  matchDetails = async (req: Request, res: Response) => {
    const parsed = idQuery.safeParse(req.params.matchId)
    if (!parsed.success) throw new HttpError(400, 'Invalid match ID.')
    if (Object.keys(req.query).length) throw new HttpError(400, 'Match details do not accept query parameters.')
    res.json({ ...await this.service.matchDetails(parsed.data), message: 'Match details loaded.' })
  }

  matchStatistics = async (req: Request, res: Response) => {
    const parsed = idQuery.safeParse(req.params.matchId)
    if (!parsed.success) throw new HttpError(400, 'Invalid match ID.')
    // Check framing instead of parsing JSON: all nonempty bodies, regardless of media type, are invalid.
    if (Object.keys(req.query).length || req.get('transfer-encoding') || Number(req.get('content-length') ?? 0) > 0) {
      throw new HttpError(400, 'Match statistics do not accept a request body or query parameters.')
    }
    const result = await this.fetchStatistics(parsed.data, res.locals.user.canImportFootball)
    const { homeStatistics, awayStatistics } = result.match
    const message = result.outcome === 'complete' && homeStatistics.length && awayStatistics.length
      ? 'Match statistics are complete.'
      : result.outcome === 'complete' && !homeStatistics.length && !awayStatistics.length
        ? 'Shots and corners are saved, but no team statistics are available.'
        : 'Some match statistics are unavailable.'
    res.json({ ...result, message })
  }

  importOptions = (_req: Request, res: Response) => {
    res.json({ ...this.importer.options(res.locals.user.canImportFootball), message: 'Football import options loaded.' })
  }

  importSeason = async (req: Request, res: Response) => {
    const parsed = importBody.safeParse(req.body)
    if (!parsed.success) throw new HttpError(400, 'Send only numeric integer leagueId and season fields as JSON.')
    const result = await this.importer.import(res.locals.user.canImportFootball, parsed.data)
    res.json({ ...result, message: result.imported ? 'Football data imported successfully.' : 'Football data is already saved for this league and season.' })
  }

  downloadSeason = async (req: Request, res: Response) => {
    const parsed = downloadBody.safeParse(req.body)
    if (!parsed.success) throw new HttpError(400, 'Send only leagueId, season, dataset (matches or teams), and source (provider or saved) as JSON.')
    const { filename, body } = await this.download(res.locals.user.canImportFootball, parsed.data)
    res.set('Content-Type', 'text/csv; charset=utf-8')
    res.set('Content-Disposition', `attachment; filename="${filename}"`)
    res.set('X-Result-Message', 'CSV download is ready.')
    res.send(body)
  }

  predictions = async (req: Request, res: Response) => {
    const parsed = predictionQuery.safeParse(req.query)
    if (!parsed.success || req.get('transfer-encoding') || Number(req.get('content-length') ?? 0) > 0) {
      throw new HttpError(400, 'Send only distinct positive teamA and teamB query IDs.')
    }
    const result = await this.fetchPredictions(parsed.data, res.locals.user.canImportFootball)
    const message = result.prediction ? 'Football prediction loaded.'
      : result.fixture ? 'No prediction is available for the next fixture.' : 'No upcoming fixture found for these teams.'
    res.json({ ...result, message })
  }
}
