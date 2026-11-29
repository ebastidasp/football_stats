import { z } from 'zod'
import { downloadHeadersSchema, downloadInputSchema, importOptionsSchema, leaguesSchema, matchDetailSchema, matchOrderingSchema, matchStatisticsSchema, matchesSchema, overviewSchema, teamProfileSchema, teamsSchema, type DownloadInput, type FootballFilters, type MatchFilters } from '../schemas/football'
import { importSeasonInputSchema, importSeasonResponseSchema, predictionInputSchema, predictionResponseSchema, type ImportSeasonInput, type PredictionInput } from '../schemas/football'
import { readHeaderMessage } from '../schemas/resultMessage'
import { collectPages } from '../utils/collectPages'
import { ApiError, assertSession, http, type SessionOptions } from './http'

function listLeagues(options: SessionOptions, query?: FootballFilters) {
  return http.get('/football/leagues', leaguesSchema, { ...options, query })
}

export const footballService = {
  importOptions: (options: SessionOptions) => http.get('/football/import-options', importOptionsSchema, options),
  importSeason: (options: SessionOptions, input: ImportSeasonInput) =>
    http.post('/football/import', importSeasonResponseSchema, options, importSeasonInputSchema.parse(input)),
  download: async (options: SessionOptions, input: DownloadInput) => {
    const body = downloadInputSchema.parse(input)
    const response = await http.postResponse('/football/download', options, body, 'text/csv, application/json')
    const headers = downloadHeadersSchema.safeParse({
      contentType: response.headers.get('Content-Type'),
      disposition: response.headers.get('Content-Disposition'),
    })
    if (response.status !== 200 || !headers.success) {
      throw new ApiError(response.status, 'The API did not return a valid CSV attachment.')
    }
    const blob = await response.blob().finally(() => assertSession(options))
    if (!blob.size) throw new ApiError(response.status, 'The API returned an empty CSV attachment.')
    return { blob, filename: headers.data.disposition, message: readHeaderMessage(response.headers.get('X-Result-Message')) }
  },
  overview: (options: SessionOptions, query?: Pick<FootballFilters, 'season'>) =>
    http.get('/football/overview', overviewSchema, { ...options, query }),
  leagues: listLeagues,
  leagueCatalog: (options: SessionOptions, filters?: Pick<FootballFilters, 'leagueId'>) =>
    collectPages((page) => listLeagues(options, { ...filters, ...page })),
  teams: (options: SessionOptions, query?: FootballFilters) =>
    http.get('/football/teams', teamsSchema, { ...options, query }),
  predictions: (options: SessionOptions, input: PredictionInput) => {
    const query = predictionInputSchema.parse(input)
    const { teamA, teamB } = query
    const schema = predictionResponseSchema.refine(({ fixture }) => {
      if (!fixture) return true
      const { homeTeam, awayTeam } = fixture
      return (homeTeam.id === teamA && awayTeam.id === teamB) || (homeTeam.id === teamB && awayTeam.id === teamA)
    })
    return http.get('/football/predictions', schema, { ...options, query })
  },
  teamProfile: (options: SessionOptions, teamId: number) =>
    http.get(`/football/teams/${teamId}/profile`, teamProfileSchema, options),
  matches: (options: SessionOptions, query?: MatchFilters) =>
    http.get('/football/matches', matchesSchema, { ...options, query: query && { ...query, ...matchOrderingSchema.parse(query) } }),
  matchDetail: (options: SessionOptions, matchId: number) =>
    http.get(`/football/matches/${matchId}`, matchDetailSchema.refine((match) => match.id === matchId), options),
  importMatchStatistics: (options: SessionOptions, matchId: number) => {
    const id = z.number().int().min(1).max(2_147_483_647).parse(matchId)
    // The POST returns the same saved detail snapshot as GET, plus the legacy count outcome.
    return http.post(`/football/matches/${id}/statistics`, matchStatisticsSchema.refine(({ match }) => match.id === id), options)
  },
}
