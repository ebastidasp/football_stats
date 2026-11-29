import { z } from 'zod'
import { defaultPageSize, maxPageOffset } from '../constants/pagination'

export const pageBounds = {
  limit: z.number().int().min(1).max(100),
  offset: z.number().int().min(0).max(maxPageOffset),
}
export type PageParams = { limit?: number; offset?: number }

export function pageSchema<T>(row: z.ZodType<T>) {
  return z.object({ rows: z.array(row), ...pageBounds, total: z.number().int().nonnegative() })
}

export function parsePageParams(params: URLSearchParams) {
  const limit = params.get('limit') ?? String(defaultPageSize)
  const offset = params.get('offset') ?? '0'
  if (!/^\d+$/.test(limit) || !/^\d+$/.test(offset)) return undefined
  return z.object(pageBounds).safeParse({ limit: Number(limit), offset: Number(offset) }).data
}
