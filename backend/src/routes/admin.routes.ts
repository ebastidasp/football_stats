import { json, Router, type RequestHandler } from 'express'
import type { AdminController } from '../controllers/admin.controller.js'
import { HttpError } from '../http-error.js'

const requireAdmin: RequestHandler = (_req, res, next) => {
  if (res.locals.user.role !== 'admin') throw new HttpError(403, 'Administrator access is required.')
  next()
}

export function adminRoutes(controller: AdminController, authenticate: RequestHandler) {
  const router = Router()
  router.use(authenticate, requireAdmin)
  router.get('/users', controller.users)
  router.post('/users/:id/import-access', json({ limit: '16kb' }), controller.setImportAccess)
  return router
}
