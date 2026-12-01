import { Router, type RequestHandler } from 'express'
import { rateLimit } from 'express-rate-limit'
import type { AuthController } from '../controllers/auth.controller.js'

export function authRoutes(controller: AuthController, authenticate: RequestHandler) {
  const router = Router()
  const limiter = rateLimit({
    windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { message: 'Too many authentication requests. Please try again later.' },
  })
  router.post('/signup', limiter, controller.signup)
  router.post('/login', limiter, controller.login)
  router.get('/me', authenticate, controller.me)
  return router
}
