import type { Request, Response } from 'express'
import { z } from 'zod'
import { HttpError } from '../http-error.js'
import type { AdminService } from '../services/admin.service.js'
import { pagination } from './query-filters.js'

const idSchema = z.uuid()
const accessBody = z.strictObject({ enabled: z.boolean() })

export class AdminController {
  constructor(private readonly service: AdminService) {}

  users = async (req: Request, res: Response) => {
    const parsed = pagination.safeParse(req.query)
    if (!parsed.success) throw new HttpError(400, 'Invalid pagination.')
    res.json({ ...await this.service.users(parsed.data), message: 'Users loaded.' })
  }

  setImportAccess = async (req: Request, res: Response) => {
    const id = idSchema.safeParse(req.params.id)
    const body = accessBody.safeParse(req.body)
    if (!id.success || !body.success) throw new HttpError(400, 'Supply a user UUID and only a boolean enabled field.')
    const user = await this.service.setImportAccess(id.data, body.data.enabled)
    res.json({ ...user, message: user.canImportFootball ? 'Football import access granted.' : 'Football import access revoked.' })
  }
}
