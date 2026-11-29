import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import type { ApiFootballClient } from './api-football.client.js'

export const leagueCatalogPath = new URL('../../seeders/football-league-catalog.json', import.meta.url)
export const providerId = z.number().int().min(1).max(2_147_483_647)
const name = z.string().trim().min(1).regex(/^[^\u0000]+$/u)
const logo = z.string().trim().pipe(z.url({ protocol: /^https$/ }))
const metadata = z.strictObject({ id: providerId, name, country: name, logo_url: logo.nullable() })
const catalogSchema = z.array(metadata).min(1).refine((rows) => new Set(rows.map(({ id }) => id)).size === rows.length)
const providerCatalog = z.array(z.object({
  league: z.object({ id: providerId, name, logo: logo.nullish() }),
  country: z.object({ name }),
}))

function parseCatalog(input: unknown) {
  const result = catalogSchema.safeParse(input)
  if (!result.success) throw new Error('League catalog is empty or contains invalid metadata or duplicate IDs.')
  return result.data.sort((a, b) => a.id - b.id)
}

export async function captureLeagueCatalog(api: ApiFootballClient, path = leagueCatalogPath) {
  const result = providerCatalog.safeParse(await api('leagues', {}))
  if (!result.success) throw new Error('API-Football /leagues returned invalid league metadata.')
  const catalog = parseCatalog(result.data.map(({ league, country }) => ({
    id: league.id, name: league.name, country: country.name, logo_url: league.logo ?? null,
  })))
  const temp = new URL(path.href + `.${randomUUID()}.tmp`)
  try {
    await writeFile(temp, `${JSON.stringify(catalog, null, 2)}\n`, { flag: 'wx' })
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
  return catalog.length
}

export async function readLeagueCatalog(path = leagueCatalogPath) {
  const contents = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') throw new Error('League catalog snapshot is missing. Restore seeders/football-league-catalog.json from the release.')
    throw new Error('League catalog snapshot could not be read.')
  })
  let data: unknown
  try { data = JSON.parse(contents) }
  catch { throw new Error('League catalog snapshot is not valid JSON.') }
  return parseCatalog(data)
}
