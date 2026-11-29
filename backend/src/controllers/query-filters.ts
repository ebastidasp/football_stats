import { z } from 'zod'

export const numericQuery = z.string().regex(/^\d+$/).transform(Number)
export const pagination = z.object({
  limit: numericQuery.pipe(z.number().int().min(1).max(100)).default(25),
  offset: numericQuery.pipe(z.number().int().min(0).max(100_000)).default(0),
})
