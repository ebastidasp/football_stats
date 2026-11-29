import type { RequestHandler } from 'express'
import type { AuthService } from '../services/auth.service.js'

export function authenticate(service: AuthService): RequestHandler {
  return async (req, res, next) => {
    res.locals.user = await service.authenticate(req.get('authorization'))
    next()
  }
}
