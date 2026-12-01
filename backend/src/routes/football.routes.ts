import { json, Router, type RequestHandler } from 'express'
import type { FootballController } from '../controllers/football.controller.js'

export function footballRoutes(controller: FootballController, authenticate: RequestHandler) {
  const router = Router()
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
