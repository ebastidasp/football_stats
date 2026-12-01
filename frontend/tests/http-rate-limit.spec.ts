import { expect, test } from '@playwright/test'

test('shares a fixed window across methods and queries, without sending rejected requests', async ({ page }) => {
  // Load the real browser client but isolate it from app startup and MSW handlers.
  await page.route('**/rate-limit-test', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  const sent: string[] = []
  await page.route('**/api/v1/football/matches/**', async (route) => {
    const request = route.request()
    const { pathname, search } = new URL(request.url())
    sent.push(`${request.method()} ${pathname}${search}`)
    if (pathname.endsWith('/456')) {
      await route.fulfill({ status: 429, json: { message: 'Server quota exhausted.' } })
    } else if (request.headers().accept === 'text/csv') {
      await route.fulfill({ contentType: 'text/csv', body: 'id\n123\n' })
    } else {
      await route.fulfill({ json: { token: 'fixture', message: 'Fixture response.' } })
    }
  })

  await page.clock.install({ time: new Date('2026-11-30T12:00:00Z') })
  await page.clock.pauseAt(new Date('2026-11-30T12:01:00Z'))
  await page.goto('/rate-limit-test')

  const request = (kind: 'get' | 'post' | 'csv' | 'aborted' | 'stale' = 'get', pageNumber = 1, id = 123) =>
    page.evaluate(async ({ modules, kind, pageNumber, id }) => {
      const { http, ApiError } = await import(modules.http) as typeof import('../src/services/http')
      const { tokenResponseSchema: schema } = await import(modules.schema) as typeof import('../src/schemas/auth')
      const path = `/football/matches/${id}`
      const options = { anonymous: true as const, query: { page: pageNumber } }
      try {
        if (kind === 'csv') return await (await http.postResponse(path, options, {}, 'text/csv')).text()
        if (kind === 'post') return (await http.post(path, schema, options, {})).message
        if (kind === 'aborted') return await http.get(path, schema, { ...options, signal: AbortSignal.abort() })
        if (kind === 'stale') return await http.get(path, schema, { sessionId: 'replaced' })
        return (await http.get(path, schema, options)).message
      } catch (error) {
        if (error instanceof ApiError) return { status: error.status, message: error.message }
        if (error instanceof DOMException && error.name === 'AbortError') return error.name
        throw error
      }
    }, { modules: { http: '/src/services/http.ts', schema: '/src/schemas/auth.ts' }, kind, pageNumber, id })

  expect(await request('aborted')).toBe('AbortError')
  expect(await request('stale')).toBe('AbortError')
  expect(sent).toEqual([])
  expect(await request()).toBe('Fixture response.')
  await page.clock.runFor(4_999)
  expect(await request('post', 2)).toBe('Fixture response.')
  expect(await request('csv', 3)).toBe('id\n123\n')
  expect(await request('get', 4)).toBe('Fixture response.')
  expect(await request('get', 5)).toBe('Fixture response.')

  const limited = { status: 429, message: 'Too many requests. Wait a few seconds and try again.' }
  expect(await request('csv', 6)).toEqual(limited)
  expect(await request('get', 7)).toEqual(limited)
  expect(await request('aborted')).toBe('AbortError')
  expect(await request('stale')).toBe('AbortError')
  expect(await request('get', 1, 456)).toEqual({ status: 429, message: 'Server quota exhausted.' })
  expect(sent).toEqual([
    'GET /api/v1/football/matches/123?page=1',
    'POST /api/v1/football/matches/123?page=2',
    'POST /api/v1/football/matches/123?page=3',
    'GET /api/v1/football/matches/123?page=4',
    'GET /api/v1/football/matches/123?page=5',
    'GET /api/v1/football/matches/456?page=1',
  ])

  await page.clock.runFor(1)
  expect(await request('get', 8)).toBe('Fixture response.')
  expect(sent.slice(6)).toEqual(['GET /api/v1/football/matches/123?page=8'])
})
