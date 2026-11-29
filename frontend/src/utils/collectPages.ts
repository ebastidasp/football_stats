import { maxPageOffset } from '../constants/pagination'

export async function collectPages<T>(load: (page: { limit: number; offset: number }) => Promise<{ rows: T[]; total: number }>) {
  const limit = 100
  const rows: T[] = []
  // The API accepts offsets up to 100,000. Never return a silently truncated list.
  for (let offset = 0; offset <= maxPageOffset; offset += limit) {
    const page = await load({ limit, offset })
    rows.push(...page.rows)
    if (offset + page.rows.length >= page.total || page.rows.length < limit) return rows
  }
  throw new Error('There are too many rows to load at once.')
}
