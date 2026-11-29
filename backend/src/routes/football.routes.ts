import { json, Router, type RequestHandler } from 'express'
import { createFootballController } from '../controllers/football.controller.js'
import type { FootballDownloadService } from '../services/football-download.service.js'
import type { FootballImportService } from '../services/football-import.service.js'
import type { FootballPredictionsService } from '../services/football-predictions.service.js'
import type { FootballStatisticsService } from '../services/football-statistics.service.js'
import type { FootballService } from '../services/football.service.js'

export function footballRoutes(service: FootballService, importer: FootballImportService, download: FootballDownloadService, statistics: FootballStatisticsService, predictions: FootballPredictionsService, authenticate: RequestHandler) {
  const router = Router()
  const controller = createFootballController(service, importer, download, statistics, predictions)
  router.use(authenticate)
  router.get('/overview', controller.overview)
  router.get('/leagues', controller.leagues)
  router.get('/teams', controller.teams)
  router.get('/teams/:teamId/profile', controller.teamProfile)
  router.get('/matches', controller.matches)
  router.get('/matches/:matchId', controller.matchDetails)
  router.post('/matches/:matchId/statistics', controller.matchStatistics)
  router.get('/predictions', controller.predictions)
  router.get('/import-options', controller.importOptions)
  router.post('/import', json({ limit: '16kb' }), controller.importSeason)
  router.post('/download', json({ limit: '16kb' }), controller.downloadSeason)
  return router
}
