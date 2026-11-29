import { Router, type RequestHandler } from 'express'
import { rateLimit } from 'express-rate-limit'
import { createAuthController } from '../controllers/auth.controller.js'
import type { AuthService } from '../services/auth.service.js'

export function authRoutes(service: AuthService, authenticate: RequestHandler) {
  const router = Router()
  const controller = createAuthController(service)
  const limiter = rateLimit({
    windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { message: 'Too many authentication requests. Please try again later.' },
  })
  router.post('/signup', limiter, controller.signup)
  router.post('/login', limiter, controller.login)
  router.get('/me', authenticate, controller.me)
  return router
}
