import { z } from 'zod'

const responseSchema = z.object({
  errors: z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]),
  paging: z.object({ total: z.number().int().nonnegative() }),
  response: z.array(z.unknown()),
})

// An unfiltered catalog must be complete before we can persist a snapshot.
const completeCatalogPage = responseSchema.extend({
  results: z.number().int().positive(),
  paging: z.object({ current: z.literal(1), total: z.literal(1) }),
}).refine(({ results, response }) => results === response.length)

type Endpoint = 'leagues' | 'teams' | 'fixtures' | 'fixtures/statistics' | 'fixtures/headtohead' | 'predictions'

export function createApiFootballClient(key: string, request: typeof fetch = fetch) {
  return async (endpoint: Endpoint, params: Record<string, string>, timeoutMs = 30_000) => {
    const url = new URL(`https://v3.football.api-sports.io/${endpoint}`)
    url.search = new URLSearchParams(params).toString()
    const response = await request(url, {
      headers: { 'x-apisports-key': key }, signal: AbortSignal.timeout(timeoutMs), redirect: 'error',
    }).catch(() => { throw new Error(`API-Football /${endpoint} could not be reached.`) })
    if (!response.ok) throw new Error(`API-Football /${endpoint} returned HTTP ${response.status}.`)
    const predictionLookup = endpoint === 'fixtures/headtohead' || endpoint === 'predictions'
    if (predictionLookup && response.status === 204) return []
    const body: unknown = await response.json().catch(() => null)
    const result = responseSchema.safeParse(body)
    if (!result.success) throw new Error(`API-Football /${endpoint} returned an unexpected response.`)
    if (Object.keys(result.data.errors).length) {
      throw new Error(`API-Football rejected /${endpoint}. Check your key, quota and plan's season coverage.`)
    }
    // Callers expect a complete batch, not the first of several pages.
    if (result.data.paging.total > 1) throw new Error(`API-Football /${endpoint} returned unexpected pagination.`)
    if (predictionLookup && body && typeof body === 'object' && 'results' in body && body.results !== result.data.response.length) {
      throw new Error(`API-Football /${endpoint} returned an inconsistent result count.`)
    }
    if ((endpoint === 'fixtures/statistics' || endpoint === 'predictions') && body && typeof body === 'object' && 'parameters' in body) {
      const fixture = z.object({ fixture: z.union([z.string(), z.number()]) }).safeParse(body.parameters)
      if (!fixture.success || String(fixture.data.fixture) !== params.fixture) {
        throw new Error(`API-Football returned ${endpoint === 'predictions' ? 'predictions' : 'statistics'} for an unexpected fixture.`)
      }
    }
    if (endpoint === 'leagues' && !url.search && !completeCatalogPage.safeParse(body).success) {
      throw new Error('API-Football /leagues did not return a complete non-empty catalog page.')
    }
    return result.data.response
  }
}

export type ApiFootballClient = ReturnType<typeof createApiFootballClient>
