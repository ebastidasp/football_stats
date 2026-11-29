import { json, Router, type RequestHandler } from 'express'
import { createAdminController } from '../controllers/admin.controller.js'
import { HttpError } from '../http-error.js'
import type { AdminService } from '../services/admin.service.js'

const requireAdmin: RequestHandler = (_req, res, next) => {
  if (res.locals.user.role !== 'admin') throw new HttpError(403, 'Administrator access is required.')
  next()
}

export function adminRoutes(service: AdminService, authenticate: RequestHandler) {
  const router = Router()
  const controller = createAdminController(service)
  router.use(authenticate, requireAdmin)
  router.get('/users', controller.users)
  router.post('/users/:id/import-access', json({ limit: '16kb' }), controller.setImportAccess)
  return router
}
