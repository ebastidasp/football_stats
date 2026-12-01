import cors from 'cors'
import express, { type ErrorRequestHandler } from 'express'
import { AdminController } from './controllers/admin.controller.js'
import { AuthController } from './controllers/auth.controller.js'
import { FootballController } from './controllers/football.controller.js'
import { databaseError, type Database } from './database.js'
import { HttpError } from './http-error.js'
import { authenticate } from './middleware/authenticate.js'
import { adminRoutes } from './routes/admin.routes.js'
import { authRoutes } from './routes/auth.routes.js'
import { footballRoutes } from './routes/football.routes.js'
import { createAdminService } from './services/admin.service.js'
import { createAuthService } from './services/auth.service.js'
import { createFootballDownloadService } from './services/football-download.service.js'
import { createFootballHistoryService } from './services/football-history.service.js'
import { createFootballImportService, isFootballImportBusy, type FootballImportOptions } from './services/football-import.service.js'
import { createFootballPredictionsService } from './services/football-predictions.service.js'
import { createFootballStatisticsService } from './services/football-statistics.service.js'
import { createFootballService } from './services/football.service.js'

export const API_PREFIX = '/api/v1'

export async function createApp(db: Database, { secret, origin, footballImport }: {
  secret: string; origin: string; footballImport?: FootballImportOptions
}) {
  const app = express()
  const apiRouter = express.Router()
  const auth = createAuthService(db, secret)
  const requireAuth = authenticate(auth)
  const football = createFootballService(db, createFootballHistoryService(footballImport?.api, isFootballImportBusy))
  const statistics = createFootballStatisticsService(db, football.matchDetails, footballImport?.api, isFootballImportBusy)
  const predictions = createFootballPredictionsService(db, footballImport?.api, isFootballImportBusy)
  const importer = await createFootballImportService(db, footballImport, statistics)
  const download = createFootballDownloadService(football, importer)
  const authController = new AuthController(auth)
  const adminController = new AdminController(createAdminService(db))
  const footballController = new FootballController(football, importer, download, statistics.fetchForMatch, predictions)

  app.disable('x-powered-by')
  apiRouter.use((req, res, next) => {
    if (req.method === 'OPTIONS') {
      // CORS ends the request itself; leave its status, headers and empty body intact.
      res.set('X-Result-Message', 'CORS preflight completed.')
    } else if (req.method === 'HEAD' || (req.method === 'GET' && (req.get('If-None-Match') || req.get('If-Modified-Since')))) {
      // Express suppresses HEAD bodies and can turn a conditional GET into a 304 inside res.json.
      const json = res.json
      res.json = (body: { message?: unknown } | undefined) => {
        const message = body?.message
        // Only mirror the public message, never the rest of the payload or raw errors.
        if (typeof message === 'string' && message.trim() && !/[^\x20-\x7E]/.test(message)) {
          res.set('X-Result-Message', message)
        } else {
          res.set('X-Result-Message', res.statusCode < 400 ? 'Request completed.' : 'Request could not be completed.')
        }
        return json.call(res, body)
      }
    }
    next()
  })
  apiRouter.use(cors({ origin, allowedHeaders: ['Authorization', 'Content-Type'], methods: ['GET', 'POST'], exposedHeaders: ['Content-Disposition', 'X-Result-Message'] }))
  apiRouter.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })
  apiRouter.use('/auth', express.json({ limit: '16kb' }), authRoutes(authController, requireAuth))
  apiRouter.use('/admin', adminRoutes(adminController, requireAuth))
  apiRouter.use('/football', footballRoutes(footballController, requireAuth))

  app.use(API_PREFIX, apiRouter)
  app.use((_req, res) => { res.status(404).json({ message: 'Endpoint not found.' }) })

  const handleError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error)
    if (error instanceof HttpError) {
      if (error.status === 401) res.set('WWW-Authenticate', 'Bearer')
      res.status(error.status).json({ message: error.message })
    } else if (error?.type === 'entity.parse.failed') {
      res.status(400).json({ message: 'Invalid JSON body.' })
    } else if (error instanceof URIError && (error as URIError & { status?: number }).status === 400) {
      res.status(400).json({ message: 'Invalid URL parameter.' })
    } else if (error?.type === 'entity.too.large') {
      res.status(413).json({ message: 'Request body is too large.' })
    } else if (error?.status === 415) {
      res.status(415).json({ message: 'Unsupported request body encoding.' })
    } else {
      console.error('Unhandled API error:', databaseError(error).code ?? error?.name ?? 'unknown')
      res.status(500).json({ message: 'Internal server error.' })
    }
  }
  app.use(handleError)
  return app
}
