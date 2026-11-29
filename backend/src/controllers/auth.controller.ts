import type { RequestHandler } from 'express'
import type { AuthService } from '../services/auth.service.js'

export function createAuthController(service: AuthService) {
  const signup: RequestHandler = async (req, res) => {
    res.status(201).json({ ...await service.signup(req.body), message: 'Account created successfully.' })
  }
  const login: RequestHandler = async (req, res) => {
    res.json({ ...await service.login(req.body), message: 'Signed in successfully.' })
  }
  const me: RequestHandler = (_req, res) => {
    res.json({ ...res.locals.user, message: 'Account details loaded.' })
  }
  return { signup, login, me }
}
