import type { Request, Response } from 'express'
import type { AuthService } from '../services/auth.service.js'

export class AuthController {
  constructor(private readonly service: AuthService) {}

  signup = async (req: Request, res: Response) => {
    res.status(201).json({ ...await this.service.signup(req.body), message: 'Account created successfully.' })
  }

  login = async (req: Request, res: Response) => {
    res.json({ ...await this.service.login(req.body), message: 'Signed in successfully.' })
  }

  me = (_req: Request, res: Response) => {
    res.json({ ...res.locals.user, message: 'Account details loaded.' })
  }
}
