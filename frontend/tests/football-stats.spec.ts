import { expect, test, type Page, type Response } from '@playwright/test'
import { unzipSync } from 'fflate'
import { decodeJwt } from 'jose'
import { readFile } from 'node:fs/promises'
import type { MatchRow } from '../src/schemas/football'
import { chooseOption, expectDisabledOption, expectOptions, openOptions, selectedLabel } from './searchable-select'

async function fillLogin(page: Page, password = 'football-stats-demo', role: 'user' | 'admin' = 'user') {
  await page.getByLabel('Email', { exact: true }).fill(role === 'admin' ? 'demo-admin@football-stats.test' : 'demo@football-stats.test')
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Log in' }).click()
}

const fillAdminLogin = (page: Page) => fillLogin(page, 'football-stats-demo', 'admin')
const demoAccessPath = '/api/v1/admin/users/6d4ab441-3b7c-4a9a-8e14-000000000002/import-access'

test('unknown routes stay at the requested URL and offer keyboard recovery to Home', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  const main = page.getByRole('main')
  const heading = main.getByRole('heading', { name: '404 Page not found', level: 1 })
  for (const path of ['/missing?source=bookmark#details', '/dashboard/unknown', '/404']) {
    await page.goto(path)
    await expect(heading).toBeVisible()
    await expect(page).toHaveURL(path)
  }
  await expect(page).toHaveTitle('Page not found | Football Stats')
  await expect(page.locator('body')).toHaveAttribute('data-theme', 'dark')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await expect(heading).toBeFocused()
  const home = main.getByRole('link', { name: 'Back to Home' })
  await page.keyboard.press('Tab')
  await expect(home).toBeFocused()
  await expect(home).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('heading', { name: /Follow the game/ })).toBeVisible()
  await expect(page).not.toHaveTitle('Page not found | Football Stats')
})

test('unknown dashboard routes stay visible while verifying a restored session and recover to Dashboard', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/login')
  await fillLogin(page)
  await expect(page.getByRole('heading', { name: 'Football dashboard' })).toBeVisible()
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      if (new URL(String(input), location.href).pathname === '/api/v1/auth/me') {
        await new Promise<void>((resolve) => {
          window.addEventListener('verify-session', () => resolve(), { once: true })
          document.documentElement.dataset.profilePending = 'true'
        })
      }
      return originalFetch(input, init)
    }
  })

  await page.goto('/dashboard/unknown?source=bookmark#details')
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: '404 Page not found' })).toBeVisible()
  const recovery = main.getByRole('link', { name: 'Back to Home' })
  await expect(recovery).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280)
  await page.keyboard.press('Tab')
  await expect(recovery).toBeFocused()
  await expect(page.locator('html')).toHaveAttribute('data-profile-pending', 'true')
  await page.evaluate(() => window.dispatchEvent(new Event('verify-session')))
  const dashboard = main.getByRole('link', { name: 'Back to Dashboard' })
  await expect(dashboard).toBeFocused()
  await expect(page).toHaveURL('/dashboard/unknown?source=bookmark#details')

  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/dashboard')
  await expect(page.getByRole('heading', { name: 'Football dashboard' })).toBeVisible()
})

test('unknown dashboard routes do not require a successful session check', async ({ page }) => {
  await page.goto('/login')
  await fillLogin(page)
  await expect(page.getByRole('heading', { name: 'Football dashboard' })).toBeVisible()
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      if (new URL(String(input), location.href).pathname === '/api/v1/auth/me') {
        document.documentElement.dataset.profileFailed = 'true'
        return Response.json({ message: 'Service unavailable.' }, { status: 503 })
      }
      return originalFetch(input, init)
    }
  })

  await page.goto('/dashboard/unknown')
  await expect(page.locator('html')).toHaveAttribute('data-profile-failed', 'true')
  await expect(page.getByRole('heading', { name: '404 Page not found' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Back to Home' })).toHaveAttribute('href', '/')
  await expect(page).toHaveURL('/dashboard/unknown')
})

function trackExports(page: Page) {
  const requests: unknown[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname === '/api/v1/football/download') {
      requests.push({ method: request.method(), body: request.postDataJSON(), authorization: request.headers().authorization })
    } else if (/^\/api\/v1\/football\/(import|teams|matches)$/.test(pathname)) {
      requests.push(`${request.method()} ${pathname}`)
    }
  })
  return requests
}

function downloadPost(body: { leagueId: number; season: number; dataset: string; source: string }) {
  return { method: 'POST', body, authorization: expect.stringMatching(/^Bearer \S+$/) }
}

async function chooseBatchRange(page: Page, start: string, end: string) {
  await chooseOption(page.getByRole('combobox', { name: 'Export mode' }), 'Batch export')
  await chooseOption(page.getByRole('combobox', { name: 'Start season' }), start)
  await chooseOption(page.getByRole('combobox', { name: 'End season' }), end)
}

async function replaceDemoSession(page: Page, role: 'user' | 'admin', release: string) {
  return page.evaluate(async ({ role, release }) => {
    const response = await fetch('/api/v1/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: role === 'admin' ? 'demo-admin@football-stats.test' : 'demo@football-stats.test', password: 'football-stats-demo' }),
    })
    if (!response.ok) throw new Error(`Replacement login failed: ${response.status}`)
    const { token } = await response.json()
    // Change storage without delivering the storage event before the old operation resumes.
    localStorage.setItem('football-stats.access-token', token)
    window.dispatchEvent(new Event(release))
    return token
  }, { role, release })
}

async function getBatchZip(page: Page, count: number, filename: string) {
  const [file] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: `Download ZIP (${count} files)` }).click(),
  ])
  expect(file.suggestedFilename()).toBe(filename)
  const entries = unzipSync(await readFile(await file.path()))
  expect(Object.keys(entries)).toHaveLength(count)
  return entries
}

test('shares the country filter between modes and prunes out-of-scope selections on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    sessionStorage.setItem('football-stats.mock-custom', 'true')
    const fetchOriginal = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const response = await fetchOriginal(input, init)
      const { pathname } = new URL(String(input), location.href)
      if (response.ok && pathname === '/api/v1/football/import-options') {
        const options = await response.json()
        options.leagues = options.leagues.filter(({ id }: { id: number }) => id !== 987)
        options.leagues.push({ id: 1, name: 'World Cup', country: 'World' })
        return Response.json(options)
      }
      if (response.ok && pathname === '/api/v1/football/leagues') {
        const catalog = await response.json()
        for (const row of catalog.rows) if (row.id === 987) row.country = 'Wales'
        return Response.json(catalog)
      }
      return response
    }
  })
  await page.goto('/dashboard/downloads')
  await fillLogin(page)

  const mode = page.getByRole('combobox', { name: 'Export mode' })
  const country = page.getByRole('combobox', { name: 'Country', exact: true })
  const league = page.getByRole('combobox', { name: 'League', exact: true })
  const year = page.getByRole('combobox', { name: 'Season start year' })
  const dataset = page.getByRole('combobox', { name: 'Data' })
  await expect(country).toBeEnabled()
  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-theme', 'dark')
  await expect(selectedLabel(country, 'All countries')).toBeVisible()
  await expectOptions(country, ['All countries', 'England', 'France', 'Germany', 'Italy', 'Netherlands', 'Spain', 'Wales', 'World'])
  await chooseOption(league, 'Premier League — England')
  await chooseOption(year, '2018')
  const calls = trackExports(page)
  await dataset.fill('not a dataset')
  await expect(page.getByRole('status').filter({ hasText: 'No matching options' })).toBeVisible()
  await dataset.press('Enter')
  await expect(selectedLabel(dataset, 'Matches')).toBeVisible()
  await dataset.fill('tEa')
  await expect(await openOptions(dataset)).toHaveText(['Teams'])
  await dataset.press('Tab')
  await expect(dataset).not.toBeFocused()
  await expect(dataset).toHaveAttribute('aria-expanded', 'false')
  await expect(selectedLabel(dataset, 'Matches')).toBeVisible()
  await dataset.fill('tEa')
  await dataset.press('Enter')
  await expect(selectedLabel(dataset, 'Teams')).toBeVisible()
  expect(calls).toEqual([])
  await mode.focus()
  await page.keyboard.press('Tab')
  await expect(country).toBeFocused()
  await page.keyboard.type('  wOrL  ')
  await expect(await openOptions(country)).toHaveText(['World'])
  await expect(selectedLabel(league, 'Premier League — England')).toBeVisible()
  await country.press('Enter')
  await expect(selectedLabel(country, 'World')).toBeVisible()
  await expectOptions(league, ['Select a league', 'World Cup — World'])
  await expect(selectedLabel(league, 'Select a league')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Download CSV' })).toBeDisabled()

  await chooseOption(country, 'Wales')
  await expectOptions(league, ['Select a league', 'Local League — Wales'])
  await expect(selectedLabel(year, '2018')).toBeVisible()
  await expect(selectedLabel(dataset, 'Teams')).toBeVisible()
  await chooseOption(league, 'Local League — Wales')
  await expect(page.getByText(/Already imported.*will use saved data/)).toBeVisible()
  await chooseOption(mode, 'Batch export')
  await expect(selectedLabel(country, 'Wales')).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /Local League — Wales/ })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /Premier League/ })).toHaveCount(0)
  await chooseOption(country, 'England')
  await chooseOption(mode, 'Single league')
  await expect(selectedLabel(country, 'England')).toBeVisible()
  await expect(selectedLabel(league, 'Select a league')).toBeVisible()
  await chooseOption(country, 'All countries')
  await expectOptions(league, 9)
  await expect(selectedLabel(league, 'Select a league')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('batch All leagues uses the country scope rather than the search for saved and live POSTs', async ({ page }) => {
  await page.clock.install()
  await page.addInitScript(() => {
    sessionStorage.setItem('football-stats.mock-custom', 'true')
    const fetchOriginal = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const response = await fetchOriginal(input, init)
      if (!response.ok || !String(input).endsWith('/api/v1/football/import-options')) return response
      const options = await response.json()
      // Keep Local League in the saved catalog, but not in the provider list.
      options.leagues = options.leagues.filter(({ id }: { id: number }) => id !== 987)
      return Response.json(options)
    }
  })
  await page.goto('/dashboard/downloads')
  await fillAdminLogin(page)
  await chooseBatchRange(page, '2018', '2023')

  const country = page.getByRole('combobox', { name: 'Country', exact: true })
  const search = page.getByRole('textbox', { name: 'Search leagues' })
  const all = page.getByRole('checkbox', { name: 'All leagues' })
  const premierLeague = page.getByRole('checkbox', { name: /Premier League/ })
  const laLiga = page.getByRole('checkbox', { name: /La Liga/ })
  await premierLeague.check()
  await laLiga.check()
  await search.fill('Spain')
  await chooseOption(country, 'England')
  await expect(search).toHaveValue('')
  await expect(laLiga).toHaveCount(0)
  await expect(premierLeague).toBeChecked()
  await chooseOption(country, 'All countries')
  await expect(laLiga).not.toBeChecked()

  await chooseOption(country, 'England')
  await search.fill('no matching competition')
  await expect(page.getByText('No leagues match your search.')).toBeVisible()
  await all.check()
  await expect(all).toHaveAccessibleDescription(/every competition in the catalog for England/)
  await expect(page.getByText('2 of 2 leagues selected.')).toBeVisible()
  await expect(page.getByText('2 saved league-season pairs will be requested.', { exact: false })).toBeVisible()
  await expect(page.getByText('5 eligible live league-season pairs')).toBeVisible()

  const calls = trackExports(page)
  const saved = [
    downloadPost({ leagueId: 987, season: 2018, dataset: 'matches', source: 'saved' }),
    downloadPost({ leagueId: 39, season: 2023, dataset: 'matches', source: 'saved' }),
  ]
  await page.getByRole('button', { name: 'Prepare saved ZIP' }).click()
  await expect(page.getByText('2 ready, 0 failed, 0 cancelled, 0 skipped (of 2).')).toBeVisible()
  await expect(page.getByTestId('toast-success').getByText('CSV download is ready.', { exact: true })).toHaveCount(1)
  expect(calls).toHaveLength(saved.length)
  expect(calls).toEqual(expect.arrayContaining(saved))

  await page.clock.fastForward(5_000)
  await page.getByRole('button', { name: 'Start live imports (5 pairs)' }).click()
  await expect(page.getByText('5 ready, 0 failed, 0 cancelled, 0 skipped (of 5).')).toBeVisible()
  expect(calls.slice(saved.length)).toEqual([2019, 2020, 2021, 2022, 2023].map((season) =>
    downloadPost({ leagueId: 39, season, dataset: 'matches', source: 'provider' })))

  await chooseOption(country, 'All countries')
  await expect(all).toBeChecked()
  await expect(all).toHaveAccessibleDescription(/across all countries/)
  await expect(page.getByText('7 of 7 leagues selected.')).toBeVisible()
  await expect(page.getByText('7 saved league-season pairs will be requested.', { exact: false })).toBeVisible()
  await expect(page.getByText('30 eligible live league-season pairs')).toBeVisible()
  await expect(page.getByText('Country scope: England')).toBeVisible()
})

test('saved batch exports only saved pairs in the inclusive range for a subset or all leagues', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('football-stats.mock-custom', 'true'))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/dashboard/downloads')
  await fillLogin(page)
  await chooseBatchRange(page, '2023', '2018')
  await expect(page.getByText('End season must be the same as or later than start season.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Prepare saved ZIP' })).toBeDisabled()
  await expect(page.getByRole('combobox', { name: 'End season' })).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByRole('combobox', { name: 'End season' })).toHaveAccessibleDescription(/Both season start years are included/)
  await chooseOption(page.getByRole('combobox', { name: 'Start season' }), '2018')
  await chooseOption(page.getByRole('combobox', { name: 'End season' }), '2023')
  await chooseOption(page.getByRole('combobox', { name: 'Data' }), 'Teams')
  await expect(page.getByRole('button', { name: /Start live imports/ })).toHaveCount(0)

  const search = page.getByRole('textbox', { name: 'Search leagues' })
  await search.fill('netherlands')
  await page.getByRole('checkbox', { name: /Eredivisie/ }).check()
  await expect(page.getByText('No saved pairs match this selection.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Prepare saved ZIP' })).toBeDisabled()
  await page.getByRole('checkbox', { name: /Eredivisie/ }).uncheck()
  await search.fill('39')
  await page.getByRole('checkbox', { name: /Premier League/ }).press('Space')
  await search.fill('Local England')
  await page.getByRole('checkbox', { name: /Local League/ }).check()
  await expect(page.getByText('2 of 7 leagues selected.')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

  const calls = trackExports(page)
  const responses: Response[] = []
  const downloads: string[] = []
  page.on('response', (response) => { if (response.url().endsWith('/api/v1/football/download')) responses.push(response) })
  page.on('download', (file) => downloads.push(file.suggestedFilename()))
  const expected = (leagueId: number, season: number) => downloadPost({ leagueId, season, dataset: 'teams', source: 'saved' })
  const prepare = page.getByRole('button', { name: 'Prepare saved ZIP' })
  await prepare.click()
  await expect(page.getByText('2 ready, 0 failed, 0 cancelled, 0 skipped (of 2).')).toBeVisible()
  expect(calls).toEqual(expect.arrayContaining([expected(39, 2023), expected(987, 2018)]))
  expect(calls).toHaveLength(2)
  expect(downloads).toEqual([])
  const subset = await getBatchZip(page, 2, 'football-saved-teams.zip')
  await expect(page.getByTestId(/^toast-/).getByText('ZIP download started.')).toHaveCount(0)
  for (const response of responses) {
    const { leagueId, season } = response.request().postDataJSON()
    const originalName = response.headers()['content-disposition'].split('"')[1]
    expect(Buffer.from(subset[`${leagueId}-${season}-${originalName}`])).toEqual(await response.body())
  }

  await page.setViewportSize({ width: 1100, height: 844 })
  await page.getByRole('checkbox', { name: 'All leagues' }).check()
  await expect(page.getByText('7 of 7 leagues selected.')).toBeVisible()
  await prepare.click()
  const all = await getBatchZip(page, 3, 'football-saved-teams.zip')
  expect(Object.keys(all)).toEqual(expect.arrayContaining([...Object.keys(subset), '140-2023-la-liga-2023-teams.csv']))
  expect(calls.slice(2)).toEqual(expect.arrayContaining([expected(39, 2023), expected(140, 2023), expected(987, 2018)]))
  expect(calls).toHaveLength(5)
  expect(downloads).toHaveLength(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1100)
})

test('live all-leagues batch runs sequentially in explicit chunks and preserves files after a provider failure', async ({ page }) => {
  await page.clock.install()
  await page.addInitScript(() => {
    const fetchOriginal = window.fetch.bind(window)
    let started = 0
    window.fetch = async (input, init) => {
      if (!String(input).endsWith('/api/v1/football/download')) return fetchOriginal(input, init)
      const index = ++started
      document.documentElement.dataset.liveStarted = String(index)
      if (index === 1) await new Promise<void>((resolve) => window.addEventListener('release-first-live', () => resolve(), { once: true }))
      if (index === 11) return Response.json({ message: 'Provider quota or coverage error.' }, { status: 502 })
      const response = await fetchOriginal(input, init)
      const headers = new Headers(response.headers)
      headers.set('Content-Disposition', 'attachment; filename="same-league-2023-matches.csv"')
      headers.set('X-Result-Message', `Provider CSV ${index} is ready.`)
      if (index === 5) {
        document.documentElement.dataset.liveWindowReady = 'true'
        await new Promise<void>((resolve) => window.addEventListener('release-fifth-live', () => resolve(), { once: true }))
      }
      return new Response(response.body, { status: response.status, headers })
    }
  })
  await page.goto('/dashboard/downloads')
  await fillAdminLogin(page)
  await chooseBatchRange(page, '2023', '2024')
  await page.getByRole('checkbox', { name: 'All leagues' }).check()
  const calls = trackExports(page)
  await expect(page.getByText('14 eligible live league-season pairs')).toBeVisible()
  await expect(page.getByText(/Check your quota/)).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Requesting' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Start live imports (10 pairs)' }).click()
  await expect(page.getByText(/Requesting 1 of 14/)).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Country', exact: true })).toBeDisabled()
  await expect(page.locator('html')).toHaveAttribute('data-live-started', '1')
  expect(calls).toHaveLength(0)
  await page.evaluate(() => window.dispatchEvent(new Event('release-first-live')))
  // Simulate slower provider responses so this test reaches the live chunk boundary.
  await expect(page.locator('html')).toHaveAttribute('data-live-window-ready', 'true')
  await page.clock.fastForward(5_000)
  await page.evaluate(() => window.dispatchEvent(new Event('release-fifth-live')))

  await expect(page.getByText(/10 ready, 0 failed, 0 cancelled, 4 not yet requested.*Paused/)).toBeVisible()
  await expect(page.getByTestId('toast-success').filter({ hasText: /^Provider CSV / })).toHaveText(['Provider CSV 1 is ready.'])
  await expect(page.getByRole('combobox', { name: 'Country', exact: true })).toBeDisabled()
  expect(calls).toHaveLength(10)
  await expect(page.locator('html')).toHaveAttribute('data-live-started', '10')
  await page.clock.fastForward(5_000)
  await page.getByRole('button', { name: 'Continue live imports (4 pairs)' }).click()
  await expect(page.getByText('10 ready, 1 failed, 0 cancelled, 3 skipped (of 14).')).toBeVisible()
  await expect(page.getByText(/Stopped after a provider or network failure/)).toBeVisible()
  await page.getByText('Failed pairs (1)', { exact: true }).click()
  await expect(page.locator('.batch-result').getByText(/Provider quota or coverage error/)).toBeVisible()
  await expect(page.getByTestId('toast-error').getByText('Provider quota or coverage error.', { exact: true })).toHaveCount(1)
  await expect(page.locator('html')).toHaveAttribute('data-live-started', '11')
  const archive = await getBatchZip(page, 10, 'football-live-matches.zip')
  for (const call of calls as { body: { leagueId: number; season: number } }[]) {
    const { leagueId, season } = call.body
    expect([2023, 2024]).toContain(season)
    expect(call).toEqual(downloadPost({ leagueId, season, dataset: 'matches', source: 'provider' }))
    expect(archive[`${leagueId}-${season}-same-league-2023-matches.csv`].length).toBeGreaterThan(0)
  }
})

test('batch session expiry reports only the 401 and stops before requesting the remaining pairs', async ({ page }) => {
  await page.addInitScript(() => {
    const fetchOriginal = window.fetch.bind(window)
    let started = 0
    window.fetch = async (input, init) => {
      if (!String(input).endsWith('/api/v1/football/download')) return fetchOriginal(input, init)
      document.documentElement.dataset.batchStarted = String(++started)
      if (started === 1) return Response.json({ message: 'This pair is unavailable.' }, { status: 404 })
      return Response.json({ message: 'Your export session has expired.' }, { status: 401 })
    }
  })
  await page.goto('/dashboard/downloads')
  await fillAdminLogin(page)
  await chooseBatchRange(page, '2022', '2024')
  await page.getByRole('checkbox', { name: /Premier League/ }).check()
  await page.getByRole('button', { name: 'Start live imports (3 pairs)' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByTestId('toast-error')).toHaveText(['Your export session has expired.'])
  await expect(page.locator('html')).toHaveAttribute('data-batch-started', '2')
  expect(await page.evaluate(() => localStorage.getItem('football-stats.access-token'))).toBeNull()
})

test('a running batch cannot continue after the stored account changes', async ({ page }) => {
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window)
    let started = 0
    window.fetch = async (input, init) => {
      if (!String(input).endsWith('/api/v1/football/download')) return originalFetch(input, init)
      document.documentElement.dataset.batchStarted = String(++started)
      if (started === 1) await new Promise<void>((resolve) => window.addEventListener('finish-old-export', () => resolve(), { once: true }))
      return new Response('fixture\n1\n', { headers: {
        'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="matches.csv"',
        'X-Result-Message': 'CSV from the previous account.',
      } })
    }
  })
  await page.goto('/dashboard/downloads')
  await fillAdminLogin(page)
  await chooseBatchRange(page, '2022', '2024')
  await page.getByRole('checkbox', { name: /Premier League/ }).check()
  await page.getByRole('button', { name: 'Start live imports (3 pairs)' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-batch-started', '1')
  const replacement = await replaceDemoSession(page, 'user', 'finish-old-export')

  await expect(page.getByRole('combobox', { name: 'Export mode' })).toHaveValue('Single league')
  await expect(page.locator('html')).toHaveAttribute('data-batch-started', '1')
  await expect(page.getByTestId('toast-error')).toHaveCount(0)
  await expect(page.getByText('CSV from the previous account.')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('football-stats.access-token'))).toBe(replacement)
})

test('cancelling a live batch aborts the current request and keeps completed CSVs', async ({ page }) => {
  await page.addInitScript(() => {
    const fetchOriginal = window.fetch.bind(window)
    let started = 0
    window.fetch = async (input, init) => {
      if (String(input).endsWith('/api/v1/football/download') && ++started === 2) {
        await new Promise<void>((_, reject) => init!.signal!.addEventListener('abort', () => {
          document.documentElement.dataset.liveAborted = 'yes'
          reject(init!.signal!.reason)
        }, { once: true }))
      }
      return fetchOriginal(input, init)
    }
  })
  await page.goto('/dashboard/downloads')
  await fillAdminLogin(page)
  await chooseBatchRange(page, '2022', '2024')
  await page.getByRole('checkbox', { name: /Premier League/ }).check()
  const calls = trackExports(page)
  await page.getByRole('button', { name: 'Start live imports (3 pairs)' }).click()
  await expect(page.getByText(/Requesting 2 of 3/)).toBeVisible()
  await page.getByRole('button', { name: 'Cancel batch' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-live-aborted', 'yes')
  await expect(page.getByText('1 ready, 0 failed, 1 cancelled, 1 skipped (of 3).')).toBeVisible()
  await expect(page.getByTestId('toast-error')).toHaveCount(0)
  await expect(page.getByTestId('toast-success').filter({ hasNotText: 'Signed in successfully.' })).toHaveCount(0)
  expect(calls).toEqual([downloadPost({ leagueId: 39, season: 2022, dataset: 'matches', source: 'provider' })])
  const archive = await getBatchZip(page, 1, 'football-live-matches.zip')
  expect(Object.keys(archive)).toEqual(['39-2022-premier-league-2022-matches.csv'])
})

test('public pages explain league coverage and retain the selected theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /follow the game/i })).toBeVisible()
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')
  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  await page.getByRole('link', { name: 'About', exact: true }).click()
  await expect(page.getByRole('heading', { name: /see how the leagues/i })).toBeVisible()
  await page.reload()
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark')
  await expect(page.getByRole('button', { name: 'Switch to light mode' })).toBeVisible()

  // Check the reload's initial background without letting React apply the theme.
  await page.route(/\/src\/main\.tsx(?:\?.*)?$/, (route) => route.abort())
  await page.reload()
  await expect(page.locator('#root')).toBeEmpty()
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(16, 26, 21)')
  await page.unroute(/\/src\/main\.tsx(?:\?.*)?$/)
  await page.reload()
  const system = page.getByRole('button', { name: 'Use system theme' })
  await expect(system).toHaveAttribute('aria-pressed', 'false')
  await system.press('Enter')
  await expect(system).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark')
})

test('protected dashboard requires login, restores the session, and clears it on logout', async ({ page }) => {
  await page.goto('/dashboard?view=leagues')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible()
  await expect(page.getByLabel('Confirm password', { exact: true })).toHaveCount(0)
  expect(await page.evaluate(async () => (await fetch('/api/v1/football/overview')).status)).toBe(401)
  await fillLogin(page, 'wrong-password')
  await expect(page.locator('.auth-card').getByRole('alert').filter({ hasText: 'Incorrect email or password.' })).toBeVisible()
  await expect(page.getByTestId('toast-error').getByText('Incorrect email or password.', { exact: true })).toHaveCount(1)
  await fillLogin(page)
  await expect(page).toHaveURL(/\/dashboard\?view=leagues$/)
  await expect(page.getByRole('cell', { name: 'Premier League' })).toBeVisible()
  await expect(page.getByTestId('toast-success')).toHaveText(['Signed in successfully.'])
  await expect(page.getByRole('navigation', { name: 'Dashboard menu' })).toBeVisible()
  await chooseOption(page.getByRole('combobox', { name: 'Filter by league' }), 'La Liga')
  await expect(page.getByRole('cell', { name: 'La Liga' })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Premier League' })).toHaveCount(0)
  await expect(page.getByTestId('toast-success').filter({ hasNotText: 'Signed in successfully.' })).toHaveCount(0)
  await page.reload()
  await expect(page.getByText(/Welcome, Demo Fan/)).toBeVisible()
  await expect(page.getByTestId(/^toast-/)).toHaveCount(0)
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  expect(await page.evaluate(() => localStorage.getItem('football-stats.access-token'))).toBeNull()
})

test('restores the profile in a fresh tab and syncs logout across tabs', async ({ page, context }) => {
  await page.goto('/login')
  await fillLogin(page)
  await expect(page.getByText(/Welcome, Demo Fan/)).toBeVisible()
  const token = await page.evaluate(() => localStorage.getItem('football-stats.access-token'))
  expect(token).toBeTruthy()

  const freshTab = await context.newPage()
  const profile = freshTab.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/auth/me')
  await freshTab.goto('/dashboard')
  const response = await profile
  expect(response.status()).toBe(200)
  expect(response.request().headers().authorization).toBe(`Bearer ${token}`)
  expect(await response.json()).toEqual({
    id: '6d4ab441-3b7c-4a9a-8e14-000000000002', name: 'Demo Fan', email: 'demo@football-stats.test',
    role: 'user', canImportFootball: false, message: expect.stringMatching(/\S/),
  })
  await expect(freshTab.getByText(/Welcome, Demo Fan/)).toBeVisible()

  await freshTab.getByRole('button', { name: 'Log out' }).click()
  await expect(freshTab).toHaveURL(/\/login$/)
  await expect(page).toHaveURL(/\/login$/)
  expect(await page.evaluate(() => localStorage.getItem('football-stats.access-token'))).toBeNull()
})

test('versioned profile rejects an invalid bearer and has no unversioned mock alias', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible()
  const result = await page.evaluate(async () => {
    const headers = { Accept: 'application/json', Authorization: 'Bearer invalid' }
    const profile = await fetch('/api/v1/auth/me', { headers })
    const legacy = await fetch('/api/auth/me', { headers })
    return { status: profile.status, body: await profile.json(), legacyStatus: legacy.status }
  })
  expect(result).toEqual({ status: 401, body: { message: expect.stringMatching(/\S/) }, legacyStatus: 404 })
})

test('a stale profile 401 does not clear a newer stored session', async ({ page }) => {
  await page.goto('/login')
  await fillLogin(page)
  await expect(page.getByText(/Welcome, Demo Fan/)).toBeVisible()
  await page.addInitScript(() => {
    const oldToken = localStorage.getItem('football-stats.access-token')
    const originalFetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      if (new URL(String(input), location.href).pathname === '/api/v1/auth/me'
        && new Headers(init?.headers).get('Authorization') === `Bearer ${oldToken}`) {
        await new Promise<void>((resolve) => {
          window.addEventListener('reject-old-profile', () => resolve(), { once: true })
          document.documentElement.dataset.oldProfilePending = 'true'
        })
        return Response.json({ message: 'Session expired.' }, { status: 401 })
      }
      return originalFetch(input, init)
    }
  })
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-old-profile-pending', 'true')

  const replacement = await replaceDemoSession(page, 'admin', 'reject-old-profile')
  await expect(page.getByText(/Welcome, Demo Admin/)).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('football-stats.access-token'))).toBe(replacement)
})

test('catalog pagination discards an old account’s first page instead of fetching its next page', async ({ page }) => {
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window)
    let firstBearer: string | null = null
    window.fetch = async (input, init) => {
      const url = new URL(String(input), location.href)
      if (url.pathname !== '/api/v1/football/leagues') return originalFetch(input, init)
      if (url.searchParams.get('offset') !== '0') {
        document.documentElement.dataset.catalogContinued = 'yes'
        return originalFetch(input, init)
      }
      const bearer = new Headers(init?.headers).get('Authorization')
      firstBearer ??= bearer
      if (bearer !== firstBearer) return originalFetch(input, init)
      const response = await originalFetch(input, init)
      const result = await response.json()
      await new Promise<void>((resolve) => {
        window.addEventListener('finish-old-catalog', () => resolve(), { once: true })
        document.documentElement.dataset.catalogPending = 'yes'
      })
      return Response.json({ ...result, rows: Array.from({ length: 100 }, () => result.rows[0]), total: 101 })
    }
  })
  await page.goto('/login')
  await fillLogin(page)
  await expect(page.locator('html')).toHaveAttribute('data-catalog-pending', 'yes')
  await replaceDemoSession(page, 'admin', 'finish-old-catalog')

  await expect(page.getByText(/Welcome, Demo Admin/)).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Premier League' })).toBeVisible()
  await expect(page.locator('html')).not.toHaveAttribute('data-catalog-continued')
  await expect(page.getByTestId('toast-error')).toHaveCount(0)
})

test('the retired data URL follows the fallback and the guest header sticks when wrapped', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 420 })
  await page.goto('/dashboard/data')
  await expect(page.getByRole('heading', { name: '404 Page not found' })).toBeVisible()
  await expect(page).toHaveURL('/dashboard/data')
  await page.getByRole('link', { name: 'Back to Home' }).click()
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('heading', { name: /follow the game/i })).toBeVisible()
  const header = page.getByRole('banner')
  await page.evaluate(() => window.scrollTo(0, 400))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100)
  expect((await header.boundingBox())!.y).toBeCloseTo(0)
  await expect(header.getByRole('link', { name: 'About', exact: true })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)

  await header.getByRole('link', { name: 'Log in' }).click()
  await fillLogin(page)
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.goto('/dashboard/data')
  await expect(page.getByRole('heading', { name: '404 Page not found' })).toBeVisible()
  await expect(page).toHaveURL('/dashboard/data')
  await page.getByRole('link', { name: 'Back to Dashboard' }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByRole('heading', { name: 'Football dashboard' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Browse Data' })).toHaveCount(0)
})

test('dashboard header and menu stay usable while scrolling long league results', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('football-stats.mock-dense-history', 'true'))
  await page.setViewportSize({ width: 1200, height: 230 })
  await page.goto('/dashboard/leagues/39?season=2024')
  await fillAdminLogin(page)
  await expect(page.locator('table time')).toHaveCount(25)
  const header = page.getByRole('banner')
  const sidebar = page.getByRole('complementary')
  const menu = page.getByRole('navigation', { name: 'Dashboard menu' })
  const main = page.getByRole('main')
  await expect(menu.getByRole('link', { name: 'Browse Data' })).toHaveCount(0)

  const checkScroll = async () => {
    const results = page.getByRole('region', { name: 'Played match results' })
    const before = (await results.boundingBox())!.y
    await page.evaluate(() => window.scrollTo(0, 650))
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(600)
    expect((await results.boundingBox())!.y).toBeLessThan(before - 600)
    const box = (await header.boundingBox())!
    expect(box.y).toBeCloseTo(0)
    return box
  }

  const desktopHeader = await checkScroll()
  const side = (await sidebar.boundingBox())!
  expect(side.y).toBeCloseTo(desktopHeader.y + desktopHeader.height)
  expect(side.y + side.height).toBeCloseTo(230)
  expect(side.x + side.width).toBeLessThanOrEqual((await main.boundingBox())!.x)
  const documentY = await page.evaluate(() => window.scrollY)
  await sidebar.hover()
  await page.mouse.wheel(0, 50)
  await expect.poll(() => sidebar.evaluate((node) => node.scrollTop)).toBeGreaterThan(0)
  expect(await page.evaluate(() => window.scrollY)).toBe(documentY)
  await expect(menu.getByRole('link', { name: 'Manage Users' })).toBeAttached()

  await page.setViewportSize({ width: 991, height: 230 })
  await expect(sidebar).toHaveCount(0)
  await page.setViewportSize({ width: 992, height: 230 })
  await expect(sidebar).toBeVisible()

  await page.setViewportSize({ width: 360, height: 230 })
  await expect(sidebar).toHaveCount(0)
  await page.evaluate(() => window.scrollTo(0, 0))
  await checkScroll()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  const toggle = header.getByRole('button', { name: 'Show menu' })
  await toggle.press('Enter')
  const drawer = page.getByRole('dialog', { name: 'Football workspace' })
  await expect(drawer).toBeVisible()
  await expect(menu.getByRole('link', { name: 'Browse Data' })).toHaveCount(0)
  const drawerBody = drawer.getByRole('navigation', { name: 'Dashboard menu' })
  await drawerBody.hover()
  await page.mouse.wheel(0, 90)
  await expect.poll(() => drawerBody.evaluate((node) => node.scrollTop)).toBeGreaterThan(0)
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
  await expect(toggle).toBeFocused()
  await toggle.click()
  await menu.getByRole('link', { name: 'Overview' }).click()
  await expect(drawer).toBeHidden()
  await expect(page).toHaveURL(/\/dashboard$/)

  await page.goto('/dashboard#league-stats')
  const leagueStats = page.getByRole('heading', { name: 'League stats' })
  await expect(leagueStats).toBeInViewport()
  expect((await leagueStats.boundingBox())!.y).toBeGreaterThanOrEqual((await header.boundingBox())!.height)
})

test('sign-up requires exact password confirmation and grants dashboard access after correction', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/signup')
  await page.getByLabel('Name', { exact: true }).fill('Alex Fan')
  await page.getByLabel('Email', { exact: true }).fill('alex@football-stats.test')
  const password = page.getByLabel('Password', { exact: true })
  const confirmation = page.getByLabel('Confirm password', { exact: true })
  const submit = page.getByRole('button', { name: 'Sign up' })
  const exactPassword = ' Not-a-real-password '
  await expect(confirmation).toHaveAttribute('type', 'password')
  await expect(confirmation).toHaveAttribute('autocomplete', 'new-password')
  await expect(confirmation).toHaveAttribute('aria-required', 'true')
  await password.fill(exactPassword)
  await submit.click()
  await expect(confirmation).toHaveAccessibleDescription('Confirm your password.')
  await expect(confirmation).toHaveAttribute('aria-invalid', 'true')
  await expect(page).toHaveURL(/\/signup$/)

  await page.setViewportSize({ width: 1100, height: 844 })
  await confirmation.fill(exactPassword.trim())
  await submit.click()
  await expect(confirmation).toHaveAccessibleDescription('Passwords do not match.')
  await expect(confirmation).toHaveAttribute('aria-invalid', 'true')
  await expect(page).toHaveURL(/\/signup$/)
  await password.fill(exactPassword.trim())
  await expect(confirmation).not.toHaveAttribute('aria-invalid', 'true')
  await password.fill(exactPassword)
  await expect(confirmation).toHaveAccessibleDescription('Passwords do not match.')

  await page.setViewportSize({ width: 390, height: 844 })
  await confirmation.fill(exactPassword)
  await expect(confirmation).not.toHaveAttribute('aria-invalid', 'true')
  const [response] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/api/v1/auth/signup') && response.request().method() === 'POST'),
    confirmation.press('Enter'),
  ])
  expect(response.status()).toBe(201)
  expect(response.request().postDataJSON()).toEqual({
    name: 'Alex Fan', email: 'alex@football-stats.test', password: exactPassword, confirmPassword: exactPassword,
  })
  await expect(page.getByText(/Welcome, Alex Fan/)).toBeVisible()
  await expect(page.getByTestId('toast-success')).toHaveText(['Account created successfully.'])
  const menu = page.getByRole('navigation', { name: 'Dashboard menu' })
  await expect(menu).toBeHidden()
  await page.getByRole('button', { name: 'Show menu' }).click()
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await page.setViewportSize({ width: 1100, height: 844 })
  await expect(menu).toBeVisible()
  await page.getByRole('button', { name: 'Hide menu' }).click()
  await expect(menu).toBeHidden()
})

test('mock signup API rejects invalid confirmation and preserves the response contract', async ({ page }) => {
  await page.goto('/signup')
  await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible()
  const signup = (body: Record<string, unknown>) => page.evaluate(async (body) => {
    const response = await fetch('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: response.status, body: await response.json() }
  }, body)
  const account = { name: 'API Fan', email: 'api-fan@football-stats.test', password: ' Exact-Password ' }
  for (const confirmPassword of [undefined, '', 12345678, account.password.toLowerCase(), account.password.trim()]) {
    expect(await signup({ ...account, confirmPassword })).toEqual({
      status: 400, body: { message: 'Check your account details.' },
    })
  }
  const corrected = { ...account, confirmPassword: account.password }
  const created = await signup(corrected)
  expect(created).toEqual({
    status: 201, body: { token: expect.stringMatching(/^[\w-]+\.[\w-]+\.[\w-]+$/), message: 'Account created successfully.' },
  })
  const { iat, exp } = decodeJwt(created.body.token)
  expect(exp).toBe(iat! + 3600)
  expect(await signup(corrected)).toEqual({
    status: 409, body: { message: 'An account with that email already exists.' },
  })
})

test('an open dashboard returns to login when its JWT expires', async ({ page }) => {
  await page.clock.install()
  await page.goto('/login')
  await fillLogin(page)
  await expect(page.getByRole('cell', { name: 'Premier League' })).toBeVisible()
  const token = await page.evaluate(() => localStorage.getItem('football-stats.access-token'))
  const { iat, exp } = decodeJwt(token!)
  expect(exp).toBe(iat! + 3600)
  await page.clock.fastForward('31:00')
  await expect(page.getByRole('cell', { name: 'Premier League' })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('football-stats.access-token'))).toBe(token)
  await page.clock.fastForward('30:00')
  await expect(page).toHaveURL(/\/login$/)
  expect(await page.evaluate(() => localStorage.getItem('football-stats.access-token'))).toBeNull()
})

test('downloads filtered match and team CSVs from the dashboard menu', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/dashboard/downloads')
  await expect(page).toHaveURL(/\/login$/)
  await fillAdminLogin(page)
  await expect(page).toHaveURL(/\/dashboard\/downloads$/)

  await page.getByRole('button', { name: 'Show menu' }).click()
  const menu = page.getByRole('navigation', { name: 'Dashboard menu' })
  await menu.getByRole('link', { name: 'Overview' }).click()
  await expect(page.getByRole('heading', { name: 'Football dashboard' })).toBeVisible()
  await expect(menu).toBeHidden()
  await page.getByRole('button', { name: 'Show menu' }).click()
  await menu.getByRole('link', { name: 'Downloads' }).click()
  await expect(menu).toBeHidden()
  await expect(page.getByRole('heading', { name: 'Download league data' })).toBeVisible()

  const download = page.getByRole('button', { name: 'Download CSV' })
  await expect(download).toBeDisabled()
  await chooseOption(page.getByRole('combobox', { name: 'Season start year' }), '2023')
  await chooseOption(page.getByRole('combobox', { name: 'League' }), 'La Liga — Spain')
  const calls = trackExports(page)
  const [matches] = await Promise.all([page.waitForEvent('download'), download.click()])
  expect(matches.suggestedFilename()).toBe('la-liga-2023-matches.csv')
  const matchCsv = await readFile(await matches.path(), 'utf8')
  expect(matchCsv).toContain('"2023-08-20T15:00:00.000Z"')
  expect(matchCsv).toContain('"Real Madrid"')
  expect(matchCsv).not.toMatch(/2024-08|Arsenal/)
  expect(calls).toEqual([downloadPost({ leagueId: 140, season: 2023, dataset: 'matches', source: 'provider' })])

  await page.setViewportSize({ width: 1100, height: 844 })
  await expect(menu.getByRole('link', { name: 'Downloads' })).toHaveAttribute('aria-current', 'page')
  await chooseOption(page.getByRole('combobox', { name: 'Data' }), 'Teams')
  const [teams] = await Promise.all([page.waitForEvent('download'), download.click()])
  expect(teams.suggestedFilename()).toBe('la-liga-2023-teams.csv')
  const teamCsv = await readFile(await teams.path(), 'utf8')
  expect(teamCsv).toContain('id,name,country,logoUrl,venueId,elo')
  expect(teamCsv).toContain('"Barcelona"')
  expect(teamCsv).not.toContain('Arsenal')
  expect(calls.slice(1)).toEqual([downloadPost({ leagueId: 140, season: 2023, dataset: 'teams', source: 'provider' })])
  await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download saved CSV' }).click()])
  expect(calls.slice(2)).toEqual([downloadPost({ leagueId: 140, season: 2023, dataset: 'teams', source: 'saved' })])
})

test('downloads and persists only the chosen pair, then refreshes it on the next click', async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('football-stats.mock-empty', 'true')
    const fetchOriginal = window.fetch.bind(window)
    let holdCatalog = false
    let downloads = 0
    window.fetch = async (input, init) => {
      if (String(input).endsWith('/api/v1/football/download')) {
        const attempt = ++downloads
        await new Promise<void>((resolve) => window.addEventListener('release-mock-download', () => resolve(), { once: true }))
        holdCatalog = true
        const response = await fetchOriginal(input, init)
        if (attempt === 1) return response
        const headers = new Headers(response.headers)
        headers.set('X-Result-Message', 'Bundesliga data was refreshed.')
        return new Response(response.body, { status: response.status, headers })
      } else if (holdCatalog && new URL(String(input), location.href).pathname === '/api/v1/football/leagues') {
        await new Promise<void>((resolve) => window.addEventListener('release-mock-catalog', () => {
          holdCatalog = false
          resolve()
        }, { once: true }))
      }
      return fetchOriginal(input, init)
    }
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/dashboard')
  await fillAdminLogin(page)
  const discovery = page.getByRole('link', { name: 'Downloads', exact: true })
  await discovery.focus()
  await discovery.press('Enter')
  await expect(page.getByRole('heading', { name: 'Download league data' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

  const year = page.getByRole('combobox', { name: 'Season start year' })
  const league = page.getByRole('combobox', { name: 'League' })
  await expect(page.getByText(/No league data is saved yet/)).toBeVisible()
  await expect(year).toBeEnabled()
  await year.focus()
  await page.keyboard.type('2019')
  await expect(await openOptions(year)).toHaveText(['2019'])
  await year.press('Enter')
  await expect(selectedLabel(year, '2019')).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(league).toBeFocused()
  await chooseOption(year, '2023')
  await chooseOption(league, 'Bundesliga — Germany')
  await expect(selectedLabel(year, '2023')).toBeVisible()
  await expect(page.getByText(/will fetch and save this league and season/)).toBeVisible()

  const calls = trackExports(page)
  const expected = downloadPost({ leagueId: 78, season: 2023, dataset: 'matches', source: 'provider' })
  const download = page.getByRole('button', { name: 'Download CSV' })
  const downloadedResponse = page.waitForResponse((response) => response.url().endsWith('/api/v1/football/download'))
  const downloadEvent = page.waitForEvent('download')
  await download.press('Enter')
  await expect(page.getByText('Fetching and saving provider data…')).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Country', exact: true })).toBeDisabled()
  await expect(year).toBeDisabled()
  expect(calls).toEqual([])
  await page.evaluate(() => window.dispatchEvent(new Event('release-mock-download')))
  const response = await downloadedResponse
  expect(response.status()).toBe(200)
  expect(response.headers()).toMatchObject({
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': 'attachment; filename="bundesliga-2023-matches.csv"',
    'access-control-expose-headers': 'Content-Disposition, X-Result-Message',
    'x-result-message': 'CSV download is ready.',
    'cache-control': 'no-store',
  })
  const file = await downloadEvent
  expect(file.suggestedFilename()).toBe('bundesliga-2023-matches.csv')
  await expect(page.getByTestId('toast-success').getByText(response.headers()['x-result-message'], { exact: true })).toHaveCount(1)
  await page.evaluate(() => window.dispatchEvent(new Event('release-mock-catalog')))
  const csv = await readFile(await file.path(), 'utf8')
  expect(csv).toContain('"78","2023","2023-08-20T15:00:00.000Z"')
  expect(csv).not.toMatch(/2024-08|Arsenal/)
  expect(calls).toEqual([expected])

  await page.setViewportSize({ width: 1100, height: 844 })
  await expect(page.getByText(/Already imported.*will refresh/)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1100)
  const refresh = page.waitForEvent('download')
  await download.click()
  await expect(page.getByText('Fetching and saving provider data…')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('release-mock-download')))
  await refresh
  await expect(page.getByTestId('toast-success').getByText('Bundesliga data was refreshed.', { exact: true })).toHaveCount(1)
  await expect(page.getByRole('status').filter({ hasText: /^Download started\.$/ })).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('release-mock-catalog')))
  expect(calls).toEqual([expected, expected])

  const menu = page.getByRole('navigation', { name: 'Dashboard menu' })
  await menu.getByRole('link', { name: 'Overview' }).click()
  await chooseOption(page.getByRole('combobox', { name: 'Season start year' }), '2023')
  await expect(page.getByRole('cell', { name: 'Bundesliga' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Bundesliga' })).toHaveAttribute('href', '/dashboard/leagues/78?season=2023')
  await expect(page.getByRole('cell', { name: 'Bundesliga' })).toHaveCount(1)
  await expectOptions(page.getByRole('combobox', { name: 'Season start year' }), ['2023'])
  await expect(page.getByRole('cell', { name: 'La Liga', exact: true })).toHaveCount(0)
})

test.describe('live import catalog', () => {
  test.use({ timezoneId: 'Pacific/Kiritimati' })

  test('imports a league outside the former top five for 2019 and the current UTC year', async ({ page }) => {
    const currentYear = new Date().getUTCFullYear()
    // Locally it is already Jan 1 of next year; the import range still follows UTC.
    await page.clock.setFixedTime(new Date(Date.UTC(currentYear, 11, 31, 12)))
    await page.addInitScript(() => sessionStorage.setItem('football-stats.mock-empty', 'true'))
    await page.goto('/dashboard/downloads')
    await fillAdminLogin(page)

    await expect(page.getByText(/No league data is saved yet/)).toBeVisible()
    const year = page.getByRole('combobox', { name: 'Season start year' })
    await expectOptions(year, [
      'Select a start year',
      ...Array.from({ length: currentYear - 2019 + 1 }, (_, index) => String(currentYear - index)),
    ])
    await chooseOption(page.getByRole('combobox', { name: 'League' }), 'Eredivisie — Netherlands')

    const calls = trackExports(page)
    const download = page.getByRole('button', { name: 'Download CSV' })
    for (const season of [2019, currentYear]) {
      await chooseOption(year, String(season))
      await expect(page.getByText(/will fetch and save this league and season/)).toBeVisible()
      const [file] = await Promise.all([page.waitForEvent('download'), download.click()])
      expect(file.suggestedFilename()).toBe(`eredivisie-${season}-matches.csv`)
    }
    expect(calls).toEqual([2019, currentYear].map((season) => downloadPost({ leagueId: 88, season, dataset: 'matches', source: 'provider' })))
  })
})

test('shows a failed provider download without a file, then downloads on retry', async ({ page }) => {
  await page.addInitScript(() => {
    const fetchOriginal = window.fetch.bind(window)
    let failOnce = true
    window.fetch = async (input, init) => {
      if (failOnce && String(input).endsWith('/api/v1/football/download')) {
        failOnce = false
        return Response.json({ message: 'The provider did not respond.' }, { status: 502 })
      }
      return fetchOriginal(input, init)
    }
  })
  await page.goto('/dashboard/downloads')
  await fillAdminLogin(page)
  await chooseOption(page.getByRole('combobox', { name: 'Season start year' }), '2022')
  await chooseOption(page.getByRole('combobox', { name: 'League' }), 'Premier League — England')
  const download = page.getByRole('button', { name: 'Download CSV' })
  const files: string[] = []
  page.on('download', (file) => files.push(file.suggestedFilename()))
  const calls = trackExports(page)
  await download.click()
  await expect(page.getByText('The provider did not respond. Try Download CSV again.')).toBeVisible()
  expect(files).toEqual([])
  expect(calls).toEqual([])
  await expect(page.getByText(/will fetch and save this league and season/)).toBeVisible()
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()])
  expect(file.suggestedFilename()).toBe('premier-league-2022-matches.csv')
  expect(calls).toEqual([downloadPost({ leagueId: 39, season: 2022, dataset: 'matches', source: 'provider' })])
})

for (const optionsStatus of [200, 503, 401]) {
  test(`handles import options HTTP ${optionsStatus}`, async ({ page }) => {
    await page.addInitScript((status) => {
      if (status === 200) return
      const fetchOriginal = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        if (!String(input).endsWith('/api/v1/football/import-options')) return fetchOriginal(input, init)
        document.documentElement.dataset.importOptionsStatus = String(status)
        return Response.json({ message: 'Import options unavailable.' }, { status })
      }
    }, optionsStatus)
    if (optionsStatus === 200) {
      await page.goto('/signup')
      await page.getByLabel('Name', { exact: true }).fill('Saved Data Fan')
      await page.getByLabel('Email', { exact: true }).fill('saved-fan@football-stats.test')
      await page.getByLabel('Password', { exact: true }).fill('mock-test-password')
      await page.getByLabel('Confirm password', { exact: true }).fill('mock-test-password')
      await page.getByRole('button', { name: 'Sign up' }).click()
      await page.getByRole('navigation', { name: 'Dashboard menu' }).getByRole('link', { name: 'Downloads' }).click()
    } else {
      await page.goto('/dashboard/downloads')
      await fillLogin(page)
    }
    if (optionsStatus === 401) {
      await expect(page.locator('html')).toHaveAttribute('data-import-options-status', '401')
      await expect(page).toHaveURL(/\/login$/)
      expect(await page.evaluate(() => localStorage.getItem('football-stats.access-token'))).toBeNull()
      return
    }
    const league = page.getByRole('combobox', { name: 'League' })
    const year = page.getByRole('combobox', { name: 'Season start year' })
    const download = page.getByRole('button', { name: 'Download CSV' })
    const calls = trackExports(page)
    const expected = []
    if (optionsStatus === 200) {
      await chooseOption(year, '2022')
      await chooseOption(league, 'La Liga — Spain')
      await expect(page.getByText(/Your account does not have live import access.*Ask an administrator/)).toBeVisible()
      await expect(download).toBeEnabled()
      await expect(page.getByText(/account ID/)).toHaveCount(0)
      const files: string[] = []
      page.on('download', (file) => files.push(file.suggestedFilename()))
      const [response] = await Promise.all([
        page.waitForResponse((response) => response.url().endsWith('/api/v1/football/download')),
        download.click(),
      ])
      expect(response.status()).toBe(403)
      const alert = page.getByRole('alert').filter({ hasText: 'Download failed' })
      await expect(alert).toContainText('Your account is not allowed to import football data.')
      await expect(alert).toContainText('Ask an administrator to grant your account live import access.')
      await expect(alert).toContainText('You can still download saved CSVs')
      expect(files).toEqual([])
      expected.push(downloadPost({ leagueId: 140, season: 2022, dataset: 'matches', source: 'provider' }))
      expect(calls).toEqual(expected)
    } else {
      await expect(page.getByRole('button', { name: 'Retry import options' })).toBeVisible()
    }
    await chooseOption(year, '2023')
    await chooseOption(league, 'La Liga — Spain')
    await expect(page.getByText(/Already imported.*will use saved data/)).toBeVisible()
    await expect(page.getByText(/FOOTBALL_IMPORT_USER_IDS/)).toHaveCount(0)
    const [file] = await Promise.all([page.waitForEvent('download'), download.click()])
    expect(file.suggestedFilename()).toBe('la-liga-2023-matches.csv')
    expect(calls).toEqual([...expected, downloadPost({ leagueId: 140, season: 2023, dataset: 'matches', source: 'saved' })])
  })
}

for (const [state, detail] of [
  ['unconfigured', 'Football imports are disabled. Ask the administrator to configure the football data provider.'],
  ['busy', 'Another football import is in progress. Wait for it to finish, then try again.'],
]) {
  test(`shows provider HTTP 503 without a file when the provider is ${state}`, async ({ page }) => {
    await page.addInitScript((state) => {
      sessionStorage.setItem('football-stats.mock-empty', 'true')
      sessionStorage.setItem('football-stats.mock-provider-state', state)
    }, state)
    await page.goto('/dashboard/downloads')
    await fillAdminLogin(page)
    const download = page.getByRole('button', { name: 'Download CSV' })
    await expect(page.getByText(/No league data is saved yet/)).toBeVisible()
    await expect(download).toBeDisabled()
    await chooseOption(page.getByRole('combobox', { name: 'Season start year' }), '2022')
    await chooseOption(page.getByRole('combobox', { name: 'League' }), 'Premier League — England')
    await expect(download).toBeEnabled()
    const calls = trackExports(page)
    const files: string[] = []
    page.on('download', (file) => files.push(file.suggestedFilename()))
    const [response] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith('/api/v1/football/download')),
      download.click(),
    ])
    expect(response.status()).toBe(503)
    const alert = page.getByRole('alert').filter({ hasText: 'Download failed' })
    await expect(alert).toContainText(detail)
    await expect(alert).toContainText('If imports are busy, wait and retry.')
    await expect(alert).toContainText('ask your administrator to check API_FOOTBALL_KEY')
    await expect(alert).not.toContainText('account ID')
    await expect(download).toBeEnabled()
    expect(files).toEqual([])
    expect(calls).toEqual([downloadPost({ leagueId: 39, season: 2022, dataset: 'matches', source: 'provider' })])
  })
}

test('downloads a header-only CSV for a saved custom pair outside provider options', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('football-stats.mock-custom', 'true'))
  await page.goto('/dashboard/downloads')
  await fillLogin(page)
  const year = page.getByRole('combobox', { name: 'Season start year' })
  const league = page.getByRole('combobox', { name: 'League' })
  const download = page.getByRole('button', { name: 'Download CSV' })
  await chooseOption(year, '2018')
  await chooseOption(league, 'Premier League — England')
  await expect(page.getByText(/not supported for import/)).toBeVisible()
  await expect(download).toBeDisabled()
  await chooseOption(league, 'Local League — England')
  await expect(selectedLabel(year, '2018')).toBeVisible()
  await expect(page.getByText(/Already imported.*will use saved data/)).toBeVisible()
  await chooseOption(page.getByRole('combobox', { name: 'Data' }), 'Teams')
  const calls = trackExports(page)
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()])
  expect(file.suggestedFilename()).toBe('local-league-2018-teams.csv')
  const csv = await readFile(await file.path(), 'utf8')
  expect(csv).toBe('id,name,country,logoUrl,venueId,elo\r\n')
  expect(calls).toEqual([downloadPost({ leagueId: 987, season: 2018, dataset: 'teams', source: 'saved' })])
})

test('explains what to do when the catalog is empty and provider imports are unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('football-stats.mock-empty', 'true')
    const fetchOriginal = window.fetch.bind(window)
    window.fetch = (input, init) => String(input).endsWith('/api/v1/football/import-options')
      ? Promise.resolve(Response.json({ canImport: false, leagues: [], seasons: [] }))
      : fetchOriginal(input, init)
  })
  await page.goto('/dashboard/downloads')
  await fillLogin(page)
  await expect(page.getByText(/No league data is saved yet and provider imports are unavailable.*Ask your administrator/)).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Season start year' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Download CSV' })).toBeDisabled()
})

test('rejects invalid attachments, saves the server filename and bytes, and signs out on download 401', async ({ page }) => {
  await page.clock.install()
  await page.addInitScript(() => {
    const fetchOriginal = window.fetch.bind(window)
    let downloadCount = 0
    window.fetch = async (input, init) => {
      if (!String(input).endsWith('/api/v1/football/download')) return fetchOriginal(input, init)
      downloadCount++
      if (downloadCount === 1) return Response.json({ message: 'Not a CSV' })
      if (downloadCount === 4) return new Response('<html>Service error</html>', { status: 502, headers: { 'X-Result-Message': 'Export gateway unavailable.' } })
      if (downloadCount === 5) return Response.json({ message: '   ' }, { status: 502 })
      if (downloadCount === 6) return Response.json({ message: 'Session expired.' }, { status: 401 })
      return new Response('\uFEFFid,name\r\n1,"Équipe"\r\n', { headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': downloadCount === 2 ? 'attachment; filename="../unsafe.csv"' : 'attachment; filename="Server Export.csv"',
      } })
    }
  })
  await page.goto('/dashboard/downloads')
  await fillLogin(page)
  await chooseOption(page.getByRole('combobox', { name: 'Season start year' }), '2023')
  await chooseOption(page.getByRole('combobox', { name: 'League' }), 'Premier League — England')
  const download = page.getByRole('button', { name: 'Download CSV' })
  const files: string[] = []
  page.on('download', (file) => files.push(file.suggestedFilename()))
  for (let attempt = 0; attempt < 2; attempt++) {
    await download.click()
    await expect(page.getByRole('alert').filter({ hasText: 'Download failed' })).toContainText('did not return a valid CSV attachment')
    expect(files).toEqual([])
  }
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()])
  expect(file.suggestedFilename()).toBe('Server Export.csv')
  expect(await readFile(await file.path(), 'utf8')).toBe('\uFEFFid,name\r\n1,"Équipe"\r\n')
  await expect(page.getByTestId('toast-success').getByText('Download started.', { exact: true })).toHaveCount(1)
  for (const detail of ['Export gateway unavailable.', 'The request failed. Please try again.']) {
    await download.click()
    await expect(page.getByTestId('toast-error').getByText(detail, { exact: true })).toHaveCount(1)
    await expect(page.getByRole('alert').filter({ hasText: 'Download failed' })).toContainText(detail)
  }
  await page.clock.fastForward(5_000)
  await download.click()
  await expect(page).toHaveURL(/\/login$/)
  expect(await page.evaluate(() => localStorage.getItem('football-stats.access-token'))).toBeNull()
  expect(files).toEqual(['Server Export.csv'])
})

test.describe('stored football data', () => {
  test.use({ timezoneId: 'Pacific/Kiritimati' })

  test('shows today’s local fixtures and the empty state after local midnight', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    // It is Aug 21 locally, but the fixture kicked off on Aug 20 in UTC.
    await page.clock.setFixedTime(new Date('2023-08-21T09:50:00Z'))
    await page.goto('/dashboard/today')
    await expect(page).toHaveURL(/\/login$/)
    await fillLogin(page)
    await expect(page).toHaveURL(/\/dashboard\/today$/)
    await expect(page.getByRole('heading', { name: 'Today’s Games' })).toBeVisible()
    await expect(page.getByText(/August 21, 2023/)).toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: 'Arsenal' })).toHaveCount(1)
    await expect(page.getByRole('cell', { name: '2–1', exact: true })).toHaveCount(2)
    const fixtures = page.getByRole('group', { name: 'Today’s games pages' })
    await expect(fixtures.getByRole('status')).toHaveText('Showing 1–2 of 2')
    await expect(fixtures.getByRole('navigation')).toHaveCount(0)

    await page.getByRole('button', { name: 'Show menu' }).click()
    const menu = page.getByRole('navigation', { name: 'Dashboard menu' })
    await menu.getByRole('link', { name: 'Overview' }).click()
    await expect(menu).toBeHidden()
    await expect(page.getByRole('heading', { name: 'Football dashboard' })).toBeVisible()

    await page.setViewportSize({ width: 1100, height: 844 })
    await expect(menu.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page')
    await page.clock.setFixedTime(new Date('2023-08-21T10:05:00Z'))
    await menu.getByRole('link', { name: 'Today’s Games' }).click()
    await expect(page.getByText('No games are stored for today.')).toBeVisible()
  })

  test('pages local fixtures without refetching and preserves stored-match API pagination bounds', async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem('football-stats.mock-dense-history', 'true'))
    await page.clock.setFixedTime(new Date('2024-11-02T00:00:00Z'))
    await page.setViewportSize({ width: 1200, height: 844 })
    await page.goto('/dashboard/today')
    await fillLogin(page)
    const fixtures = page.getByRole('group', { name: 'Today’s games pages' })
    await expect(fixtures.getByRole('status')).toHaveText('Showing 1–24 of 24')
    const todayRequests: string[] = []
    page.on('request', (request) => { if (new URL(request.url()).searchParams.has('from')) todayRequests.push(request.url()) })
    await chooseOption(fixtures.getByRole('combobox', { name: 'Rows per page' }), '10')
    await fixtures.getByRole('button', { name: 'Page 3' }).click()
    await expect(fixtures.getByRole('status')).toHaveText('Showing 21–24 of 24')
    await expect(page.locator('table time')).toHaveCount(4)
    expect(todayRequests).toEqual([])

    const pastEnd = await page.evaluate(async () => {
      const headers = { Authorization: `Bearer ${localStorage.getItem('football-stats.access-token')}` }
      const get = (search: string) => fetch(`/api/v1/football/matches?${search}`, { headers })
      return [await (await get('leagueId=140&offset=100000')).json(), await (await get('leagueId=140&season=1900')).json(), (await get('offset=100001')).status]
    })
    expect(pastEnd).toEqual([
      { rows: [], limit: 25, offset: 100000, total: 2, message: 'Matches loaded.' },
      { rows: [], limit: 25, offset: 0, total: 0, message: 'Matches loaded.' },
      400,
    ])
  })
})

test('regular users are redirected from user management without making admin requests', async ({ page }) => {
  const adminRequests: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/admin/')) adminRequests.push(request.url())
  })
  await page.goto('/dashboard/admin/users')
  await expect(page).toHaveURL(/\/login$/)
  await fillLogin(page)
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByRole('heading', { name: 'Football dashboard' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Manage Users' })).toHaveCount(0)

  await page.getByRole('link', { name: 'Today’s Games' }).click()
  await expect(page).toHaveURL(/\/dashboard\/today$/)
  await page.goto('/dashboard/admin/users')
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/dashboard\/today$/)
  expect(adminRequests).toEqual([])

  // The mock API independently rejects anonymous and non-admin requests.
  const statuses = await page.evaluate(async (path) => {
    const headers = { Authorization: `Bearer ${localStorage.getItem('football-stats.access-token')}`, 'Content-Type': 'application/json' }
    return [
      (await fetch('/api/v1/admin/users')).status,
      (await fetch('/api/v1/admin/users', { headers })).status,
      (await fetch(path, { method: 'POST', headers, body: '{"enabled":true}' })).status,
    ]
  }, demoAccessPath)
  expect(statuses).toEqual([401, 403, 403])
})

test('returns an administrator to their original user management link after login', async ({ page }) => {
  const target = '/dashboard/admin/users?source=bookmark#accounts'
  await page.goto(target)
  await expect(page).toHaveURL(/\/login$/)
  await fillAdminLogin(page)
  await expect(page).toHaveURL(target)
  await expect(page.getByRole('heading', { name: 'Manage Users' })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Implicit (admin)' })).toBeVisible()

  await page.reload()
  await expect(page).toHaveURL(target)
  await expect(page.getByRole('cell', { name: 'Implicit (admin)' })).toBeVisible()
})

test('admin pages users and can grant and revoke live access without changing saved access', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript((path) => {
    sessionStorage.setItem('football-stats.mock-many-users', 'true')
    const original = window.fetch.bind(window)
    let attempt = 0
    window.fetch = async (input, init) => {
      if (String(input).endsWith(path) && init?.body === '{"enabled":true}') {
        if (++attempt === 1) return Response.json({ message: 'User not found.' }, { status: 404 })
        if (attempt === 2) await new Promise<void>((resolve) => window.addEventListener('release-grant', () => resolve(), { once: true }))
      }
      return original(input, init)
    }
  }, demoAccessPath)
  await page.goto('/login')
  await fillAdminLogin(page)
  await page.getByRole('button', { name: 'Show menu' }).click()
  const menu = page.getByRole('navigation', { name: 'Dashboard menu' })
  await menu.getByRole('link', { name: 'Manage Users' }).click()
  await expect(menu).toBeHidden()
  await expect(page.getByRole('heading', { name: 'Manage Users' })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'Implicit (admin)' })).toBeVisible()
  const statuses = await page.evaluate(async () => {
    const postAccess = async (id: string, body: string) => (await fetch(`/api/v1/admin/users/${id}/import-access`, {
      method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('football-stats.access-token')}`, 'Content-Type': 'application/json' }, body,
    })).status
    const adminId = '6d4ab441-3b7c-4a9a-8e14-000000000001'
    return [await postAccess(adminId, '{"enabled":true,"extra":true}'), await postAccess(adminId, '{"enabled":false}'),
      await postAccess('6d4ab441-3b7c-4a9a-8e14-000000000999', '{"enabled":true}')]
  })
  expect(statuses).toEqual([400, 409, 404])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.setViewportSize({ width: 1100, height: 844 })
  await expect(menu.getByRole('link', { name: 'Manage Users' })).toHaveAttribute('aria-current', 'page')
  const pages = page.getByRole('group', { name: 'User pages' })
  await expect(pages.getByRole('status')).toHaveText('Showing 1–25 of 27')
  await pages.getByRole('button', { name: 'Page 2' }).press('Enter')
  await expect(pages.getByRole('status')).toHaveText('Showing 26–27 of 27')
  await expect(page.getByRole('cell', { name: 'Demo Fan 25', exact: true })).toBeVisible()
  await expect(pages.getByRole('button', { name: 'Next page' })).toBeDisabled()
  await chooseOption(pages.getByRole('combobox', { name: 'Rows per page' }), '10')
  await expect(pages.getByRole('status')).toHaveText('Showing 1–10 of 27')
  const grant = page.getByRole('button', { name: 'Grant live import access to Demo Fan (demo@football-stats.test)' })
  await grant.click()
  await expect(page.getByRole('region', { name: 'User accounts' }).getByRole('alert')).toContainText('User not found.')
  await expect(page.getByTestId('toast-error').getByText('User not found.', { exact: true })).toHaveCount(1)
  await grant.click()
  await expect(page.getByText('Updating live import access…')).toBeVisible()
  await expect(pages.getByRole('combobox', { name: 'Rows per page' })).toBeDisabled()
  const granted = page.waitForResponse((response) => response.url().endsWith(demoAccessPath))
  await page.evaluate(() => window.dispatchEvent(new Event('release-grant')))
  const response = await granted
  expect(response.request().postDataJSON()).toEqual({ enabled: true })
  await expect(page.getByTestId('toast-success').getByText('Football import access granted.', { exact: true })).toHaveCount(1)
  expect(response.request().headers().authorization).toMatch(/^Bearer /)
  expect(await response.json()).toMatchObject({ role: 'user', canImportFootball: true })
  await expect(page.getByText('Live import access granted to Demo Fan.')).toBeVisible()
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  // Check the persisted grant from a fresh page load with independent request windows.
  await page.goto('/dashboard/downloads')
  await fillLogin(page)
  await expect(page).toHaveURL(/\/dashboard\/downloads$/)
  await expect(page.getByText('Loading league and season choices…')).toBeHidden()
  await chooseOption(page.getByRole('combobox', { name: 'Season start year' }), '2023')
  await chooseOption(page.getByRole('combobox', { name: 'League' }), 'Premier League — England')
  await expect(page.getByText(/Already imported.*will refresh/)).toBeVisible()
  await page.getByRole('button', { name: 'Log out' }).click()
  await page.goto('/login')
  await fillAdminLogin(page)
  await menu.getByRole('link', { name: 'Manage Users' }).click()
  await page.getByRole('button', { name: 'Revoke live import access for Demo Fan (demo@football-stats.test)' }).click()
  await expect(page.getByText('Live import access revoked for Demo Fan.')).toBeVisible()
  await expect(page.getByTestId('toast-success').getByText('Football import access revoked.', { exact: true })).toHaveCount(1)
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await page.goto('/dashboard/downloads')
  await fillLogin(page)
  await expect(page).toHaveURL(/\/dashboard\/downloads$/)
  await expect(page.getByText('Loading league and season choices…')).toBeHidden()
  await chooseOption(page.getByRole('combobox', { name: 'Season start year' }), '2023')
  await chooseOption(page.getByRole('combobox', { name: 'League' }), 'Premier League — England')
  await expect(page.getByText(/Already imported.*will use saved data/)).toBeVisible()
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download CSV' }).click()])
  expect(file.suggestedFilename()).toBe('premier-league-2023-matches.csv')
})

test('league links show played scorelines and filter both orientations only after selecting two teams', async ({ page }) => {
  await page.clock.install()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/login')
  await fillLogin(page)
  const link = page.getByRole('link', { name: 'Premier League', exact: true })
  await expect(link).toHaveAttribute('href', '/dashboard/leagues/39?season=2024')
  await link.press('Enter')
  await expect(page.getByRole('heading', { name: 'Premier League matchups' })).toBeVisible()
  const results = page.getByRole('region', { name: 'Played match results' })
  const rows = results.getByRole('row').filter({ has: page.locator('time') })
  await expect(rows).toHaveCount(3)
  await expect(results.getByText('2–1', { exact: true })).toBeVisible()
  await expect(results.getByText('Brentford')).toHaveCount(0)
  await expect.poll(() => results.locator('img').first().evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0)
  await expect(results.locator('.team-logo-fallback').first()).toBeVisible()
  const teamA = page.getByRole('combobox', { name: 'Team A' })
  const teamB = page.getByRole('combobox', { name: 'Team B' })
  await chooseOption(teamA, 'Chelsea')
  await expectDisabledOption(teamB, 'Chelsea')
  await expect(rows).toHaveCount(3)
  const matchResponse = page.waitForResponse((response) => new URL(response.url()).searchParams.has('teamB'))
  await chooseOption(teamB, 'Arsenal')
  const response = await matchResponse
  expect(Object.fromEntries(new URL(response.url()).searchParams)).toMatchObject({ leagueId: '39', season: '2024', playedOnly: 'true', teamA: '390', teamB: '391' })
  expect(response.request().headers().authorization).toMatch(/^Bearer /)
  await expect(rows).toHaveCount(2)
  await expect(results.getByText('0–3', { exact: true })).toBeVisible()
  await expect(results.getByText('Liverpool')).toHaveCount(0)
  const chelseaHome = rows.filter({ has: page.getByRole('link', { name: /Match details: Chelsea vs Arsenal/ }) })
  await expect.poll(() => chelseaHome.getByRole('cell', { name: 'Arsenal' }).locator('img').evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0)
  await expect(chelseaHome.getByRole('cell', { name: 'Unknown venue' })).toBeVisible()
  await results.focus()
  await expect(results).toBeFocused()
  await results.press('ArrowRight')
  await expect.poll(() => results.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.setViewportSize({ width: 1100, height: 844 })
  await page.clock.fastForward(5_000)
  await chooseOption(page.getByRole('combobox', { name: 'Season', exact: true }), '2023')
  await expect(page).toHaveURL(/\/dashboard\/leagues\/39\?season=2023$/)
  await expect(selectedLabel(teamA, 'Any team')).toBeVisible()
  await expect(rows).toHaveCount(3)
  await chooseOption(teamA, 'Brentford')
  await chooseOption(teamB, 'Arsenal')
  await expect(page.getByText('No completed games with scores match these filters.')).toBeVisible()
  await page.getByRole('button', { name: 'Log out' }).click()
  await fillLogin(page)
  await expect(page).toHaveURL(/\/dashboard\/leagues\/39\?season=2023&teamA=393&teamB=390$/)
  await expect(selectedLabel(teamA, 'Brentford')).toBeVisible()
  await expect(selectedLabel(teamB, 'Arsenal')).toBeVisible()
})

test.describe('dashboard league results', () => {
  test.use({ timezoneId: 'Pacific/Kiritimati' })

  test('selects an imported year and league, jumps to the last page, and returns to the selected year', async ({ page }) => {
    await page.clock.install()
    await page.addInitScript(() => sessionStorage.setItem('football-stats.mock-dense-history', 'true'))
    await page.setViewportSize({ width: 1200, height: 844 })
    await page.goto('/dashboard')
    await fillLogin(page)
    const year = page.getByRole('combobox', { name: 'Season start year' })
    await expect(selectedLabel(year, '2024')).toBeVisible()
    await expectOptions(year, ['2024', '2023'])
    const older = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/football/overview' && response.url().endsWith('?season=2023'))
    await year.press('Enter')
    await year.press('ArrowDown')
    await year.press('Enter')
    expect((await older).request().headers().authorization).toMatch(/^Bearer \S+$/)
    await expect(page.getByRole('link', { name: 'Premier League' })).toHaveAttribute('href', '/dashboard/leagues/39?season=2023')
    await year.press('Enter')
    await year.press('ArrowUp')
    await year.press('Enter')
    await expect(page).toHaveURL(/\/dashboard\?season=2024$/)
    await chooseOption(page.getByRole('combobox', { name: 'Filter by league' }), 'Premier League')
    await expect(page.getByRole('link', { name: 'La Liga' })).toHaveCount(0)
    const statsPages = page.getByRole('group', { name: 'League stats pages' })
    await expect(statsPages.getByRole('status')).toHaveText('Showing 1–1 of 1')
    await expect(statsPages.getByRole('navigation')).toHaveCount(0)

    const matchPage = (offset: number) => page.waitForResponse((response) => {
      const url = new URL(response.url())
      return url.pathname === '/api/v1/football/matches' && url.searchParams.get('offset') === String(offset)
    })
    const firstPage = matchPage(0)
    await page.getByRole('link', { name: 'Premier League' }).press('Enter')
    await expect(page).toHaveURL(/\/dashboard\/leagues\/39\?season=2024$/)
    const verifyRequest = async (response: Awaited<ReturnType<typeof matchPage>>, offset: number, length: number) => {
      expect(response.status()).toBe(200)
      expect(response.request().method()).toBe('GET')
      expect(response.request().headers().authorization).toMatch(/^Bearer \S+$/)
      expect(Object.fromEntries(new URL(response.url()).searchParams)).toEqual({ leagueId: '39', season: '2024', limit: '25', offset: String(offset), playedOnly: 'true' })
      const body: { rows: MatchRow[]; limit: number; offset: number; total: number } = await response.json()
      expect(body).toMatchObject({ limit: 25, offset, total: 55 })
      expect(body.rows).toHaveLength(length)
      expect(body.rows.every((row) => row.leagueId === 39 && row.season === 2024 && row.homeGoals !== null && row.awayGoals !== null)).toBe(true)
      return body.rows
    }
    const first = await verifyRequest(await firstPage, 0, 25)
    const results = page.getByRole('region', { name: 'Played match results' })
    await expect(results.getByRole('columnheader')).toHaveText(['Date (local)', 'Home', 'Away', 'Score', 'Venue', 'Home pre-match Elo', 'Away pre-match Elo'])
    const rows = results.getByRole('row').filter({ has: page.locator('time') })
    const firstRow = rows.first()
    await expect(rows).toHaveCount(25)
    await expect(firstRow.locator('time')).toHaveAttribute('datetime', '2024-11-03T03:00:00.000Z')
    const lastPage = matchPage(50)
    const pages = page.getByRole('group', { name: 'Match pages' })
    await pages.getByRole('button', { name: 'Page 3' }).press('Enter')
    const last = await verifyRequest(await lastPage, 50, 5)
    await expect(pages.getByRole('status')).toHaveText('Showing 51–55 of 55')
    await expect(rows).toHaveCount(5)
    await expect(firstRow.locator('time')).toHaveAttribute('datetime', last[0].kickoffAt)
    await expect(rows.last().locator('time')).toHaveAttribute('datetime', '2024-08-20T15:00:00.000Z')
    await expect(rows.last().getByRole('cell')).toHaveText([
      /Aug 21, 2024/, 'Arsenal', /Chelsea$/, '2–1', 'Emirates Stadium', '1504', '1497',
    ])
    const secondPage = matchPage(25)
    await pages.getByRole('button', { name: 'Previous page' }).click()
    const second = await verifyRequest(await secondPage, 25, 25)
    await expect(rows).toHaveCount(25)
    await expect(firstRow.locator('time')).toHaveAttribute('datetime', second[0].kickoffAt)
    await pages.getByRole('button', { name: 'Page 1' }).click()
    await expect(firstRow.locator('time')).toHaveAttribute('datetime', first[0].kickoffAt)

    await page.clock.fastForward(5_000)
    await page.getByRole('link', { name: 'Back to Overview' }).click()
    await expect(page).toHaveURL(/\/dashboard\?season=2024$/)
    await expect(selectedLabel(year, '2024')).toBeVisible()
    await chooseOption(year, '2023')
    await page.getByRole('link', { name: 'La Liga' }).click()
    await expect(page).toHaveURL(/\/dashboard\/leagues\/140\?season=2023$/)
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('Barcelona')
    await expect(rows.first().locator('time')).toHaveAttribute('datetime', '2023-08-20T15:00:00.000Z')
    await page.goBack()
    await expect(selectedLabel(year, '2023')).toBeVisible()
  })

  test('sorts the whole filtered set by Elo with the keyboard and resets pagination', async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem('football-stats.mock-dense-history', 'true'))
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/dashboard/leagues/39?season=2024&teamA=391&teamB=390&size=10&page=2')
    await fillLogin(page)
    const results = page.getByRole('region', { name: 'Played match results' })
    const links = results.getByRole('link', { name: /Match details:/ })
    const pages = page.getByRole('group', { name: 'Match pages' })
    const status = pages.getByRole('status')
    await expect(status).toHaveText('Showing 11–20 of 53')
    await expect(links).toHaveCount(10)
    await expect(links.filter({ has: page.locator('time[datetime="2024-08-20T15:00:00.000Z"]') })).toHaveCount(0)
    await expect(results.locator('[aria-sort="descending"]')).toHaveText('Date (local)')
    await expect(results.getByRole('columnheader', { name: 'Score' }).getByRole('button')).toHaveCount(0)
    await expect(results.getByRole('button')).toHaveCount(6)

    const asc = page.waitForResponse((response) => {
      const { pathname, searchParams } = new URL(response.url())
      return pathname === '/api/v1/football/matches' && searchParams.get('sort') === 'homeElo' && searchParams.get('order') === 'asc'
    })
    await results.getByRole('button', { name: 'Sort by Home pre-match Elo ascending' }).press('Space')
    const response = await asc
    expect(response.status()).toBe(200)
    expect(response.request().headers().authorization).toMatch(/^Bearer \S+$/)
    expect(Object.fromEntries(new URL(response.url()).searchParams)).toEqual({
      leagueId: '39', season: '2024', teamA: '390', teamB: '391', limit: '10', offset: '0', playedOnly: 'true', sort: 'homeElo', order: 'asc',
    })
    const body: { rows: MatchRow[]; limit: number; offset: number; total: number } = await response.json()
    expect(body).toMatchObject({ limit: 10, offset: 0, total: 53 })
    expect(body.rows.map(({ homeElo }) => homeElo)).toEqual([1504, 1509, 1510, 1511, 1512, 1513, 1514, 1515, 1516, 1517])
    await expect(page).toHaveURL(/\?season=2024&teamA=391&teamB=390&size=10&sort=homeElo&order=asc$/)
    await expect(status).toHaveText('Showing 1–10 of 53')
    await expect(links.first()).toHaveAttribute('href', '/dashboard/matches/20240390')
    await expect(results.locator('[aria-sort="ascending"]')).toHaveText('Home pre-match Elo')
    const descending = results.getByRole('button', { name: 'Sort by Home pre-match Elo descending' })
    await expect(descending).toBeFocused()
    await descending.press('Enter')
    await expect(results.locator('[aria-sort="descending"]')).toHaveText('Home pre-match Elo')
    await expect(links.first()).toHaveAttribute('href', '/dashboard/matches/20240445')
    await pages.getByRole('button', { name: 'Page 6' }).press('Enter')
    await expect(status).toHaveText('Showing 51–53 of 53')
    await expect(links.last()).toHaveAttribute('href', '/dashboard/matches/20240391')
    await expect(results.getByRole('row').filter({ has: page.locator('a[href="/dashboard/matches/20240391"]') }).getByRole('cell').nth(5)).toHaveText('—')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })

  test('validates direct-link ordering and wires the remaining sortable headers to the API', async ({ page }) => {
    await page.clock.install()
    await page.goto('/dashboard/leagues/39?season=2024&sort=venueName&order=asc&order=asc')
    const initial = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/football/matches')
    await fillLogin(page)
    const firstResponse = await initial
    expect(firstResponse.status()).toBe(200)
    expect(new URL(firstResponse.url()).searchParams.get('sort')).toBe('venueName')
    expect(new URL(firstResponse.url()).searchParams.has('order')).toBe(false)
    await expect(page).toHaveURL(/\?season=2024&sort=venueName$/)
    const results = page.getByRole('region', { name: 'Played match results' })
    await expect(results.locator('[aria-sort="descending"]')).toHaveText('Venue')
    await page.clock.fastForward(5_000)
    for (const [label, sort, ids] of [
      ['Venue', 'venueName', [20240390, 20240392, 20240391]],
      ['Home', 'homeTeam', [20240390, 20240392, 20240391]],
      ['Away', 'awayTeam', [20240391, 20240390, 20240392]],
      ['Away pre-match Elo', 'awayElo', [20240392, 20240390, 20240391]],
      ['Date (local)', 'kickoffAt', [20240390, 20240391, 20240392]],
    ] as const) {
      const request = page.waitForResponse((response) => {
        const { pathname, searchParams } = new URL(response.url())
        return pathname === '/api/v1/football/matches' && searchParams.get('sort') === sort && searchParams.get('order') === 'asc'
      })
      await results.getByRole('button', { name: `Sort by ${label} ascending`, exact: true }).click()
      const response = await request
      expect(response.status()).toBe(200)
      const { rows }: { rows: MatchRow[] } = await response.json()
      expect(rows.map(({ id }) => id)).toEqual(ids)
      await expect(results.locator('[aria-sort="ascending"]')).toHaveText(label)
    }

    await page.goto('/dashboard/leagues/39?season=2024&sort=score&order=asc')
    await expect(page).toHaveURL(/\?season=2024&order=asc$/)
    await expect(results.locator('[aria-sort="ascending"]')).toHaveText('Date (local)')
    const contract = await page.evaluate(async () => {
      const headers = { Authorization: `Bearer ${localStorage.getItem('football-stats.access-token')}` }
      const get = (query: string) => fetch(`/api/v1/football/matches?leagueId=39&season=2024&playedOnly=true&${query}`, { headers })
      const invalid = await Promise.all(['sort=score', 'sort=', 'sort=homeElo&sort=homeElo', 'order=ASC', 'order=desc&order=asc'].map(async (query) => (await get(query)).status))
      const unauthorized = (await fetch('/api/v1/football/matches?sort=score')).status
      const onlyOrder: { rows: MatchRow[] } = await (await get('order=asc')).json()
      const onlySort: { rows: MatchRow[] } = await (await get('sort=venueName')).json()
      return { invalid, unauthorized, onlyOrder: onlyOrder.rows.map(({ id }) => id), onlySort: onlySort.rows.map(({ id }) => id) }
    })
    expect(contract).toEqual({
      invalid: [400, 400, 400, 400, 400], unauthorized: 401,
      onlyOrder: [20240390, 20240391, 20240392], onlySort: [20240390, 20240392, 20240391],
    })
  })

  test('shows a retry for a failed catalog request and no selectable years when empty', async ({ page }) => {
    await page.addInitScript(() => {
      sessionStorage.setItem('football-stats.mock-empty', 'true')
      const fetchOriginal = window.fetch.bind(window)
      const release = new Promise<void>((resolve) => window.addEventListener('fail-catalog', () => resolve(), { once: true }))
      let failCatalog = true
      window.addEventListener('restore-catalog', () => { failCatalog = false }, { once: true })
      window.fetch = async (input, init) => {
        if (failCatalog && new URL(String(input), location.href).pathname === '/api/v1/football/leagues') {
          await release
          return Response.json({ message: 'Catalog temporarily unavailable.' }, { status: 503 })
        }
        return fetchOriginal(input, init)
      }
    })
    await page.goto('/dashboard')
    await fillLogin(page)
    const year = page.getByRole('combobox', { name: 'Season start year' })
    await expect(page.getByText('Loading league statistics…')).toBeVisible()
    await expect(year).toBeDisabled()
    await page.evaluate(() => window.dispatchEvent(new Event('fail-catalog')))
    await expect(page.getByRole('region', { name: 'League stats' }).getByRole('alert')).toContainText('Could not load imported seasons')
    await expect(year).toBeDisabled()
    await page.evaluate(() => window.dispatchEvent(new Event('restore-catalog')))
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'No league data yet.' }).getByRole('link', { name: 'Downloads' })).toBeVisible()
    await expect(selectedLabel(year, 'No seasons available')).toBeVisible()
    await expect(year).toBeDisabled()
  })

  test('retries a results error and renders older match rows without venue or ratings', async ({ page }) => {
    await page.addInitScript(() => {
      const original = window.fetch.bind(window)
      let fail = true
      window.addEventListener('restore-matches', () => { fail = false }, { once: true })
      window.fetch = async (input, init) => {
        if (new URL(String(input), location.href).pathname !== '/api/v1/football/matches') return original(input, init)
        if (fail) return Response.json({ message: 'Results temporarily unavailable.' }, { status: 503 })
        const response = await original(input, init)
        const body: { rows: MatchRow[] } = await response.json()
        for (const row of body.rows) {
          delete row.venueName
          delete row.homeElo
          delete row.awayElo
        }
        return Response.json(body)
      }
    })
    await page.goto('/dashboard/leagues/39?season=2023')
    await expect(page).toHaveURL(/\/login$/)
    await fillLogin(page)
    await expect(page.getByRole('region', { name: 'Played games' }).getByRole('alert')).toContainText('Could not load played games')
    await page.evaluate(() => window.dispatchEvent(new Event('restore-matches')))
    await page.getByRole('button', { name: 'Try again' }).click()
    const table = page.getByRole('region', { name: 'Played match results' })
    await expect(table.getByRole('cell', { name: 'Unknown venue' })).toHaveCount(3)
    await expect(table.getByRole('cell', { name: '—', exact: true })).toHaveCount(6)
    await expect(table.getByRole('cell', { name: '2–1', exact: true })).toBeVisible()
  })
})

test.describe('match details', () => {
  test.use({ timezoneId: 'Pacific/Kiritimati' })

  const detailsApi = '/api/v1/football/matches/20240390'
  const statisticsApi = `${detailsApi}/statistics`
  const importStats = (page: Page) => page.getByRole('button', { name: 'Import missing statistics' })

  function trackMatchRequests(page: Page) {
    const requests: string[] = []
    page.on('request', (request) => {
      const { pathname } = new URL(request.url())
      if (pathname.startsWith('/api/v1/football/matches/')) requests.push(`${request.method()} ${pathname}`)
    })
    return requests
  }

  function expectSavedReadBeforePost(requests: string[]) {
    // StrictMode can restart the cancellable GET, but must never replay the POST.
    expect(requests.length).toBeGreaterThanOrEqual(2)
    expect(requests.at(-1)).toBe(`POST ${statisticsApi}`)
    expect(new Set(requests.slice(0, -1))).toEqual(new Set([`GET ${detailsApi}`]))
  }

  test('loads the saved fixture first, keeps it visible while importing, then renders persisted stats', async ({ page }) => {
    const requests = trackMatchRequests(page)
    await page.addInitScript(() => {
      const original = window.fetch.bind(window)
      const release = new Promise<void>((resolve) => window.addEventListener('release-statistics', () => resolve(), { once: true }))
      window.fetch = async (input, init) => {
        const response = await original(input, init)
        if (new URL(String(input), location.href).pathname.endsWith('/statistics')) await release
        return response
      }
    })
    await page.goto('/dashboard/matches/20240390')
    const saved = page.waitForResponse((response) => new URL(response.url()).pathname === detailsApi)
    const imported = page.waitForResponse((response) => new URL(response.url()).pathname === statisticsApi)
    await fillAdminLogin(page)
    expect(await (await saved).json()).toMatchObject({ homeShots: 10, awayShots: null, homeCorners: 0, awayCorners: 4 })
    await expect(importStats(page)).toBeEnabled()
    expect(new Set(requests)).toEqual(new Set([`GET ${detailsApi}`]))
    await expect(page.getByTestId('toast-success').filter({ hasNotText: 'Signed in successfully.' })).toHaveCount(0)
    await importStats(page).click()
    const response = await imported
    expect(response.status()).toBe(200)
    expect(response.request().postData()).toBeNull()
    expect(response.request().headers().authorization).toMatch(/^Bearer \S+$/)
    expect(new URL(response.url()).search).toBe('')
    expectSavedReadBeforePost(requests)
    const awayStats = page.getByRole('region', { name: 'Chelsea', exact: true }).locator('dd')
    await expect(page.getByRole('region', { name: 'Arsenal vs Chelsea' })).toContainText('2–1 · Full time')
    await expect(page.getByRole('main').getByRole('status')).toContainText('Checking for missing statistics')
    await expect(awayStats).toHaveText(['1497', '—', '4'])
    await page.evaluate(() => window.dispatchEvent(new Event('release-statistics')))
    await expect(awayStats).toHaveText(['1497', '7', '4'])
    await expect(page.getByTestId('toast-success').getByText('Match statistics are complete.', { exact: true })).toHaveCount(1)
    await expect(importStats(page)).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Arsenal', exact: true }).locator('dd')).toHaveText(['1504', '10', '0'])

    await page.getByRole('link', { name: 'Back to league results' }).click()
    await page.getByRole('link', { name: /Match details: Chelsea vs Arsenal/ }).click()
    await expect(page.getByRole('region', { name: 'Chelsea vs Arsenal' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Chelsea', exact: true }).locator('dd')).toHaveText(['—', '10', '0'])
    await page.getByRole('link', { name: 'Back to league results' }).click()
    const readAgain = page.waitForResponse((res) => new URL(res.url()).pathname === detailsApi)
    await page.getByRole('link', { name: /Match details: Arsenal vs Chelsea/ }).click()
    expect(await (await readAgain).json()).toMatchObject({ awayShots: 7, homeCorners: 0 })
    await expect(awayStats).toHaveText(['1497', '7', '4'])
    expect(requests).toContain('GET /api/v1/football/matches/20240391')
    expect(requests.filter((request) => request.startsWith('POST'))).toEqual([`POST ${statisticsApi}`])
  })

  test('backfills empty team batches on demand even when all four legacy counts are saved', async ({ page }) => {
    const requests = trackMatchRequests(page)
    const matchUrl = '/api/v1/football/matches/20240391'
    await page.goto('/dashboard/matches/20240391')
    const saved = page.waitForResponse((response) => new URL(response.url()).pathname === matchUrl)
    await fillAdminLogin(page)
    const counts = { homeShots: 10, awayShots: 0, homeCorners: 0, awayCorners: 4 }
    expect(await (await saved).json()).toMatchObject({ ...counts, homeStatistics: [], awayStatistics: [] })
    const stats = page.getByRole('region', { name: 'Team statistics' })
    await expect(stats).toContainText('No team statistics have been saved for this match.')
    await expect(importStats(page)).toBeEnabled()
    expect(new Set(requests)).toEqual(new Set([`GET ${matchUrl}`]))

    const posted = page.waitForResponse((response) => new URL(response.url()).pathname === `${matchUrl}/statistics`)
    await importStats(page).click()
    expect(await (await posted).json()).toMatchObject({ outcome: 'complete', match: counts })
    await expect(stats.getByRole('row', { name: /Ball Possession/ }).getByRole('cell')).toHaveText(['56%', '44%'])
    await expect(stats.getByRole('row', { name: /Direct Free Kicks/ }).first().getByRole('cell')).toHaveText(['0', 'Unavailable'])
    await expect(stats.getByRole('rowheader', { name: 'Total Shots', exact: true })).toHaveCount(0)
    await expect(stats.getByRole('rowheader', { name: 'Corner Kicks', exact: true })).toHaveCount(0)
    await expect(importStats(page)).toHaveCount(0)

    await page.getByRole('link', { name: 'Back to league results' }).click()
    const readAgain = page.waitForResponse((response) => new URL(response.url()).pathname === matchUrl)
    await page.getByRole('link', { name: /Match details: Chelsea vs Arsenal/ }).click()
    expect(await (await readAgain).json()).toMatchObject({
      homeStatistics: expect.arrayContaining([{ type: 'Direct Free Kicks', value: 0 }]),
      awayStatistics: expect.arrayContaining([{ type: 'Direct Free Kicks', value: null }]),
    })
    await expect(stats.getByRole('row', { name: /Ball Possession/ }).getByRole('cell')).toHaveText(['56%', '44%'])
    expect(requests.filter((request) => request.startsWith('POST'))).toEqual([`POST ${matchUrl}/statistics`])
  })

  test('accepts omitted batches from an older detail response', async ({ page }) => {
    await page.addInitScript(() => {
      const original = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const response = await original(input, init)
        if (!new URL(String(input), location.href).pathname.endsWith('/matches/20240390')) return response
        const body = await response.json()
        delete body.homeStatistics
        delete body.awayStatistics
        return Response.json(body)
      }
    })
    await page.goto('/dashboard/matches/20240390')
    await fillLogin(page)
    await expect(page.getByRole('region', { name: 'Team statistics' })).toContainText('No team statistics have been saved for this match.')
    await expect(importStats(page)).toHaveCount(0)
  })

  for (const provider of ['empty', 'partial', 'busy'] as const) {
    test(`preserves the fixture with ${provider} provider stats and does not repeat the POST`, async ({ page }) => {
      const requests = trackMatchRequests(page)
      await page.addInitScript((state) => sessionStorage.setItem('football-stats.mock-provider-state', state), provider)
      await page.goto('/dashboard/matches/20240392')
      const matchUrl = '/api/v1/football/matches/20240392'
      const posted = page.waitForResponse((response) => new URL(response.url()).pathname === `${matchUrl}/statistics`)
      await fillAdminLogin(page)
      await importStats(page).click()
      const homeStats = page.getByRole('region', { name: 'Chelsea', exact: true }).locator('dd')
      const status = provider === 'busy' ? 'Could not check for missing statistics. Showing saved data.'
        : provider === 'partial' ? 'Some shots and corners data is unavailable.' : 'Shots and corners are unavailable.'
      const statisticsResponse = await posted
      expect(statisticsResponse.status()).toBe(provider === 'busy' ? 503 : 200)
      await expect(page.getByTestId(provider === 'busy' ? 'toast-error' : 'toast-success')
        .getByText((await statisticsResponse.json()).message, { exact: true })).toHaveCount(1)
      await expect(page.getByRole('region', { name: 'Chelsea vs Liverpool' })).toContainText('1–1 · Full time')
      await expect(page.getByRole('status').filter({ hasText: status })).toBeVisible()
      await expect(homeStats).toHaveText(provider === 'partial' ? ['1506', '10', '0'] : ['1506', '—', '—'])
      const teamStats = page.getByRole('region', { name: 'Team statistics' })
      if (provider === 'partial') {
        await expect(teamStats.getByRole('row', { name: /Ball Possession/ }).getByRole('cell')).toHaveText(['56%', 'Not saved'])
      } else {
        await expect(teamStats).toContainText('No team statistics have been saved for this match.')
      }
      await page.getByRole('link', { name: 'Back to league results' }).click()
      await page.getByRole('link', { name: /Match details: Chelsea vs Liverpool/ }).click()
      await expect(page.getByRole('region', { name: 'Chelsea vs Liverpool' })).toBeVisible()
      await expect(page.getByRole('status').filter({ hasText: status })).toBeVisible()
      expect(requests.filter((request) => request.startsWith('POST'))).toEqual([`POST ${matchUrl}/statistics`])
    })
  }

  test('does not import statistics for a scheduled fixture even with access', async ({ page }) => {
    const requests = trackMatchRequests(page)
    await page.goto('/dashboard/matches/20240393')
    await fillAdminLogin(page)
    await expect(page.getByRole('region', { name: 'Brentford vs Arsenal' })).toContainText('Scheduled')
    await expect(page.getByRole('main').getByRole('status')).toHaveText('Shots and corners are unavailable.')
    await expect(importStats(page)).toHaveCount(0)
    expect(new Set(requests)).toEqual(new Set(['GET /api/v1/football/matches/20240393']))
  })

  test('aborts the statistics request on navigation without replaying it on return', async ({ page }) => {
    const requests = trackMatchRequests(page)
    await page.addInitScript(() => {
      sessionStorage.setItem('football-stats.mock-provider-state', 'empty')
      const original = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const response = await original(input, init)
        if (!new URL(String(input), location.href).pathname.endsWith('/statistics')) return response
        const signal = init?.signal
        await new Promise<void>((resolve) => {
          if (signal?.aborted) resolve()
          else signal?.addEventListener('abort', () => resolve(), { once: true })
        })
        sessionStorage.setItem('football-stats.test-statistics-aborted', 'true')
        signal?.throwIfAborted()
        return response
      }
    })
    await page.goto('/dashboard/matches/20240390')
    const posted = page.waitForResponse((response) => new URL(response.url()).pathname === statisticsApi)
    await fillAdminLogin(page)
    await importStats(page).click()
    await posted
    await expect(page.getByText('Checking for missing statistics…')).toBeVisible()
    await page.getByRole('link', { name: 'Back to league results' }).click()
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('football-stats.test-statistics-aborted'))).toBe('true')
    const readAgain = page.waitForResponse((res) => new URL(res.url()).pathname === detailsApi)
    await page.getByRole('link', { name: /Match details: Arsenal vs Chelsea/ }).click()
    expect(await (await readAgain).json()).toMatchObject({ awayShots: null })
    await expect(page.getByText('Some shots and corners data is unavailable.')).toBeVisible()
    await expect(page.getByTestId('toast-error')).toHaveCount(0)
    await expect(page.getByTestId('toast-success').filter({ hasNotText: 'Signed in successfully.' })).toHaveCount(0)
    expect(requests.filter((request) => request.startsWith('POST'))).toEqual([`POST ${statisticsApi}`])
  })

  test('signs out on 401 from the statistics POST', async ({ page }) => {
    await page.addInitScript(() => {
      const original = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const response = await original(input, init)
        return new URL(String(input), location.href).pathname.endsWith('/statistics')
          ? Response.json({ message: 'Unauthorized' }, { status: 401 }) : response
      }
    })
    const requests = trackMatchRequests(page)
    await page.goto('/dashboard/matches/20240390')
    await fillAdminLogin(page)
    await importStats(page).click()
    await expect.poll(() => requests.at(-1)).toBe(`POST ${statisticsApi}`)
    expectSavedReadBeforePost(requests)
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByTestId('toast-error').getByText('Unauthorized', { exact: true })).toHaveCount(1)
    expect(await page.evaluate(() => localStorage.getItem('football-stats.access-token'))).toBeNull()
  })

  test('opens from the row or its keyboard link and returns to the filtered, sorted page', async ({ page }) => {
    await page.clock.install()
    await page.addInitScript(() => sessionStorage.setItem('football-stats.mock-dense-history', 'true'))
    await page.setViewportSize({ width: 1200, height: 844 })
    await page.goto('/dashboard/leagues/39?season=2024')
    await fillLogin(page)
    const teamA = page.getByRole('combobox', { name: 'Team A' })
    const teamB = page.getByRole('combobox', { name: 'Team B' })
    await chooseOption(teamA, 'Chelsea')
    await expectDisabledOption(teamB, 'Chelsea')
    await chooseOption(teamB, 'Arsenal')
    const pageStatus = page.getByRole('group', { name: 'Match pages' }).getByRole('status')
    await expect(pageStatus).toHaveText('Showing 1–25 of 53')
    const sizes = page.getByRole('combobox', { name: 'Rows per page' })
    const sizeRequests: string[] = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.pathname === '/api/v1/football/matches') sizeRequests.push(url.searchParams.get('limit')!)
    })
    const beforeSearch = page.url()
    await sizes.fill('10')
    await expect(await openOptions(sizes)).toHaveText(['10', '100'])
    await expect(pageStatus).toHaveText('Showing 1–25 of 53')
    await expect(page).toHaveURL(beforeSearch)
    expect(sizeRequests).toEqual([])
    await chooseOption(sizes, '10')
    await expect(pageStatus).toHaveText('Showing 1–10 of 53')
    expect(sizeRequests).toEqual(['10'])
    const results = page.getByRole('region', { name: 'Played match results' })
    await page.clock.fastForward(5_000)
    await results.getByRole('button', { name: 'Sort by Date (local) ascending' }).press('Enter')
    await expect(pageStatus).toHaveText('Showing 1–10 of 53')
    await page.getByRole('button', { name: 'Page 2', exact: true }).click()
    const links = results.getByRole('link', { name: /Match details:/ })
    await expect(pageStatus).toHaveText('Showing 11–20 of 53')
    await expect(links).toHaveCount(10)
    const source = page.url()
    expect(Object.fromEntries(new URL(source).searchParams)).toMatchObject({ sort: 'kickoffAt', order: 'asc', page: '2' })
    const link = links.first()
    const href = await link.getAttribute('href')
    expect(href).toMatch(/^\/dashboard\/matches\/\d+$/)
    const row = results.getByRole('row').filter({ has: page.locator(`a[href="${href}"]`) })
    const [, , , , , homeElo, awayElo] = await row.getByRole('cell').allTextContents()
    const request = page.waitForResponse((response) => new URL(response.url()).pathname === href.replace('/dashboard', '/api/v1/football'))
    await row.getByRole('cell', { name: '2–1' }).click()
    const response = await request
    expect(response.status()).toBe(200)
    expect(response.request().method()).toBe('GET')
    expect(response.request().headers().authorization).toMatch(/^Bearer \S+$/)
    expect(new URL(response.url()).search).toBe('')
    expect(await response.json()).toMatchObject({ homeElo: Number(homeElo), awayElo: Number(awayElo), season: 2024 })
    await expect(page.getByRole('heading', { name: 'Match details' })).toBeFocused()
    await expect(page.getByRole('region', { name: 'Arsenal', exact: true })).toContainText(`Pre-match Elo${homeElo}`)
    await expect(page.getByRole('region', { name: 'Chelsea', exact: true })).toContainText(`Pre-match Elo${awayElo}`)
    await page.clock.fastForward(5_000)
    await page.getByRole('link', { name: 'Back to league results' }).press('Enter')
    await expect(page).toHaveURL(source)
    await expect(selectedLabel(teamA, 'Chelsea')).toBeVisible()
    await expect(selectedLabel(teamB, 'Arsenal')).toBeVisible()
    await expect(selectedLabel(sizes, '10')).toBeVisible()
    await expect(results.locator('[aria-sort="ascending"]')).toHaveText('Date (local)')
    await expect(link).toHaveAttribute('href', href!)
    await link.press('Enter')
    await expect(page).toHaveURL(new URL(href!, source).href)
    await page.clock.fastForward(5_000)
    await page.goBack()
    await expect(link).toHaveAttribute('href', href!)
  })

  test('restores a signed-out deep link and shows local kickoff, logos, missing stats and zero at mobile and desktop widths', async ({ page }) => {
    const requests = trackMatchRequests(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/dashboard/matches/20240390')
    await expect(page).toHaveURL(/\/login$/)
    await fillLogin(page)
    await expect(page).toHaveURL(/\/dashboard\/matches\/20240390$/)
    const fixture = page.getByRole('region', { name: 'Arsenal vs Chelsea' })
    await expect(fixture).toContainText('2–1 · Full time')
    await expect(fixture).toContainText('Premier League (England)')
    await expect(fixture).toContainText('Season start year2024')
    await expect(fixture).toContainText('Regular Season - 1')
    await expect(fixture).toContainText('Emirates Stadium, London')
    await expect(fixture.locator('time')).toContainText('Aug 21, 2024')
    await expect(fixture.locator('time')).toHaveAttribute('datetime', '2024-08-20T15:00:00.000Z')
    const home = page.getByRole('region', { name: 'Arsenal', exact: true })
    const away = page.getByRole('region', { name: 'Chelsea', exact: true })
    await expect(home.locator('img')).toHaveAttribute('src', /mock-team.*\.svg(?:\?|$)/)
    await expect(home.getByRole('link', { name: 'Arsenal' })).toHaveAttribute('href', '/dashboard/teams?teamId=390')
    await expect(home.locator('dd')).toHaveText(['1504', '10', '0'])
    await expect(away.locator('dd')).toHaveText(['1497', '—', '4'])
    const stats = page.getByRole('table', { name: 'Team statistics' })
    await expect(stats.getByRole('columnheader')).toHaveText(['Statistic', 'Arsenal (Home)', 'Chelsea (Away)'])
    await expect(stats.getByRole('row', { name: /Ball Possession/ }).getByRole('cell')).toHaveText(['56%', '44%'])
    const freeKicks = stats.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Direct Free Kicks', exact: true }) })
    await expect(freeKicks).toHaveCount(2)
    await expect(freeKicks.nth(0).getByRole('cell')).toHaveText(['0', 'Unavailable'])
    await expect(freeKicks.nth(1).getByRole('cell')).toHaveText(['2', '3'])
    await expect(stats.getByRole('row', { name: /Total Shots/ }).getByRole('cell')).toHaveText(['11', 'Unavailable'])
    const breakdown = stats.getByRole('row', { name: /Provider Breakdown/ })
    await expect(breakdown.getByRole('cell')).toHaveText(['{"periods":[0,null],"note":"<b>sample</b>","__proto__":"provider data"}', 'Not saved'])
    await expect(breakdown.locator('b')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Show menu' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await page.setViewportSize({ width: 1100, height: 844 })
    await expect(page.getByRole('navigation', { name: 'Dashboard menu' })).toBeVisible()
    await expect(stats.getByRole('columnheader', { name: 'Chelsea (Away)' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1100)
    await page.getByRole('link', { name: 'Back to league results' }).click()
    await expect(page).toHaveURL(/\/dashboard\/leagues\/39\?season=2024$/)
    const noElo = page.getByRole('link', { name: /Match details: Chelsea vs Arsenal/ })
    const noEloRow = page.getByRole('row').filter({ has: noElo })
    await expect(noEloRow.getByRole('cell', { name: '—', exact: true })).toHaveCount(2)
    await noElo.press('Enter')
    await expect(page.getByRole('region', { name: 'Chelsea', exact: true }).locator('dd').first()).toHaveText('—')
    await expect(page.getByRole('region', { name: 'Arsenal', exact: true }).locator('dd').first()).toHaveText('—')
    await expect(page.getByText('Unknown venue')).toBeVisible()
    expect(new Set(requests)).toEqual(new Set([`GET ${detailsApi}`, 'GET /api/v1/football/matches/20240391']))
  })

  test('handles invalid and unknown fixtures without routing outside the dashboard', async ({ page }) => {
    const matchRequests: string[] = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/v1/football/matches/')) matchRequests.push(request.url())
    })
    await page.goto('/dashboard/matches/not-an-id')
    await fillAdminLogin(page)
    await expect(page.locator('.match-details').getByRole('alert')).toContainText('Invalid match ID.')
    expect(matchRequests).toEqual([])
    const missingResponse = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/football/matches/1')
    await page.goto('/dashboard/matches/1')
    const missing = await missingResponse
    expect(missing.status()).toBe(404)
    await expect(page.locator('.match-details').getByRole('alert')).toContainText('Match not found.')
    expect(new Set(matchRequests)).toEqual(new Set([missing.url()]))
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
    const statuses = await page.evaluate(async (authorization) => Promise.all([
      fetch('/api/v1/football/matches/0', { headers: { authorization } }),
      fetch('/api/v1/football/matches/20240390?limit=1', { headers: { authorization } }),
      fetch('/api/v1/football/matches/20240390'),
    ]).then((responses) => responses.map((response) => response.status)), missing.request().headers().authorization)
    expect(statuses).toEqual([400, 400, 401])
    await page.getByRole('link', { name: 'Back to Overview' }).click()
    await expect(page).toHaveURL(/\/dashboard$/)
  })

  test('rejects a malformed detail response and recovers on retry', async ({ page }) => {
    const requests = trackMatchRequests(page)
    await page.addInitScript(() => {
      const original = window.fetch.bind(window)
      let malformed = 'counts'
      window.addEventListener('try-batches', () => { malformed = 'batches' }, { once: true })
      window.addEventListener('restore-match', () => { malformed = '' }, { once: true })
      window.fetch = async (input, init) => {
        const response = await original(input, init)
        if (!malformed || new URL(String(input), location.href).pathname !== '/api/v1/football/matches/20240390') return response
        const badFields = malformed === 'counts' ? { homeShots: '10' } : { homeStatistics: [{ type: 'Direct Free Kicks' }] }
        return Response.json({ ...await response.json(), ...badFields })
      }
    })
    await page.goto('/dashboard/matches/20240390')
    await fillAdminLogin(page)
    await expect(page.locator('.match-details').getByRole('alert')).toContainText('The API returned an unexpected response.')
    expect(new Set(requests)).toEqual(new Set([`GET ${detailsApi}`]))
    await page.evaluate(() => window.dispatchEvent(new Event('try-batches')))
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.locator('.match-details').getByRole('alert')).toContainText('The API returned an unexpected response.')
    await page.evaluate(() => window.dispatchEvent(new Event('restore-match')))
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByRole('region', { name: 'Arsenal vs Chelsea' })).toBeVisible()
  })

  test('signs out when a protected match details request returns 401', async ({ page }) => {
    await page.addInitScript(() => {
      const original = window.fetch.bind(window)
      window.fetch = (input, init) => new URL(String(input), location.href).pathname === '/api/v1/football/matches/20240390'
        ? Promise.resolve(Response.json({ message: 'Unauthorized' }, { status: 401 })) : original(input, init)
    })
    await page.goto('/login')
    await fillLogin(page)
    await expect(page).toHaveURL(/\/dashboard$/)
    await page.goto('/dashboard/matches/20240390')
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible()
  })
})

test.describe('team profiles', () => {
  test.use({ timezoneId: 'Pacific/Kiritimati' })

  test('restores the deep link, shows overall stats and separate local-time lists', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/dashboard/teams?teamId=390')
    await expect(page).toHaveURL(/\/login$/)
    await fillLogin(page)
    await expect(page).toHaveURL(/\/dashboard\/teams\?teamId=390$/)
    const stats = page.getByRole('region', { name: 'Arsenal', exact: true })
    await expect(stats).toContainText(/Games played\s*4/)
    await expect(stats).toContainText(/Average goals for\s*2.5/)
    await expect(stats).toContainText(/Average goals against\s*0.5/)
    await expect(stats.locator('img')).toHaveAttribute('src', /mock-team.*\.svg(?:\?|$)/)
    const recent = page.getByRole('region', { name: 'Last 50 games overall' })
    const home = page.getByRole('region', { name: 'Home games from the last 50' })
    const away = page.getByRole('region', { name: 'Away games from the last 50' })
    await expect(page.getByText('History source: Saved data.')).toBeVisible()
    await expect(page.getByText(/Up to 50 completed games.*newest first/)).toBeVisible()
    await expect(recent.getByRole('listitem')).toHaveCount(4)
    await expect(home.getByRole('listitem')).toHaveCount(2)
    await expect(away.getByRole('listitem')).toHaveCount(2)
    await expect(home.locator('time').first()).toContainText('Aug 21, 2024')
    await expect(home.locator('time').first()).toHaveAttribute('datetime', '2024-08-20T15:00:00.000Z')
    await expect(home.getByText('2–1')).toHaveCount(2)
    await expect(away.getByText('0–3')).toHaveCount(2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    const team = page.getByRole('combobox', { name: 'Team' })
    await team.focus()
    await page.keyboard.type('bRENT')
    await expect(await openOptions(team)).toHaveText(['Brentford — England'])
    await team.press('Enter')
    await expect(page).toHaveURL(/teamId=393$/)
    await expect(page.getByRole('region', { name: 'Brentford' })).toContainText(/Average goals for\s*—/)
    await expect(recent.getByRole('status')).toHaveText('No completed games with scores are saved for this team.')
    await expect(home.getByRole('status')).toHaveText('No home games in the recent history shown above.')
    await expect(away.getByRole('status')).toHaveText('No away games in the recent history shown above.')
    await page.setViewportSize({ width: 1100, height: 844 })
    await expect(page.getByRole('link', { name: 'Team Profiles' })).toHaveAttribute('aria-current', 'page')
    await page.goto('/dashboard/teams?teamId=99999')
    await expect(page.getByRole('alert')).toContainText('Team not found.')
  })

  test('filters team choices by country and keeps compatible profiles through history and reload', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 })
    await page.goto('/dashboard/teams?teamId=390')
    await fillLogin(page)

    const country = page.getByRole('combobox', { name: 'Country', exact: true })
    const team = page.getByRole('combobox', { name: 'Team', exact: true })
    const arsenal = page.getByRole('heading', { name: 'Arsenal', exact: true })
    const barcelona = page.getByRole('heading', { name: 'Barcelona', exact: true })
    await expectOptions(country, ['All countries', 'England', 'Spain'])
    await expect(selectedLabel(country, 'All countries')).toBeVisible()
    await expect(selectedLabel(team, 'Arsenal — England')).toBeVisible()
    await expect(arsenal).toBeVisible()
    await expectOptions(team, 7)

    await country.press('Enter')
    await country.press('ArrowDown')
    await country.press('Enter')
    await expect(selectedLabel(country, 'England')).toBeVisible()
    await expect(selectedLabel(team, 'Arsenal — England')).toBeVisible()
    await expect(arsenal).toBeVisible()
    await expectOptions(team, ['Select a team', 'Arsenal — England', 'Brentford — England', 'Chelsea — England', 'Liverpool — England'])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)

    await country.press('Enter')
    await country.press('ArrowDown')
    await country.press('Enter')
    await expect(page).toHaveURL(/\/dashboard\/teams\?country=Spain$/)
    await expect(selectedLabel(team, 'Select a team')).toBeVisible()
    await expect(arsenal).toHaveCount(0)
    await expectOptions(team, ['Select a team', 'Barcelona — Spain', 'Real Madrid — Spain'])

    await page.goBack()
    await expect(selectedLabel(country, 'England')).toBeVisible()
    await expect(arsenal).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(/\/dashboard\/teams\?teamId=390$/)
    await expect(selectedLabel(country, 'All countries')).toBeVisible()
    await expect(arsenal).toBeVisible()
    await page.goForward()
    await page.goForward()
    await expect(selectedLabel(team, 'Select a team')).toBeVisible()

    await chooseOption(team, 'Barcelona — Spain')
    await expect(selectedLabel(country, 'Spain')).toBeVisible()
    await expect(barcelona).toBeVisible()
    await page.reload()
    await expect(selectedLabel(country, 'Spain')).toBeVisible()
    await expect(selectedLabel(team, 'Barcelona — Spain')).toBeVisible()
    await expect(barcelona).toBeVisible()

    await chooseOption(country, 'All countries')
    await expect(page).toHaveURL(/\/dashboard\/teams\?teamId=1400$/)
    await expectOptions(team, 7)
    await expect(selectedLabel(team, 'Barcelona — Spain')).toBeVisible()
    await expect(barcelona).toBeVisible()
  })

  test('ignores conflicting or stale URL filters and keeps uncategorized teams in All countries', async ({ page }) => {
    await page.addInitScript(() => {
      const fetchOriginal = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const response = await fetchOriginal(input, init)
        if (new URL(String(input), location.href).pathname !== '/api/v1/football/teams' || !response.ok) return response
        const list = await response.json()
        for (const row of list.rows) {
          if (row.id === 391) row.country = null
          if (row.id === 392) row.country = '   '
          if (row.id === 393) row.country = ' England '
        }
        return Response.json(list)
      }
    })
    await page.goto('/dashboard/teams?country=Spain&teamId=390')
    await fillLogin(page)

    const country = page.getByRole('combobox', { name: 'Country', exact: true })
    const team = page.getByRole('combobox', { name: 'Team', exact: true })
    await expectOptions(country, ['All countries', 'England', 'Spain'])
    await expect(selectedLabel(country, 'All countries')).toBeVisible()
    await expect(selectedLabel(team, 'Arsenal — England')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Arsenal', exact: true })).toBeVisible()
    await expect(await openOptions(team)).toContainText(['Chelsea', 'Liverpool'])
    await team.press('Escape')

    await chooseOption(country, 'England')
    await expectOptions(team, ['Select a team', 'Arsenal — England', 'Brentford — England'])

    await page.goto('/dashboard/teams?country=Stale&teamId=1400')
    await expectOptions(team, 7)
    await expect(selectedLabel(country, 'All countries')).toBeVisible()
    await expect(selectedLabel(team, 'Barcelona — Spain')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Barcelona', exact: true })).toBeVisible()

    await page.goto('/dashboard/teams?country=Spain&teamId=99999')
    await expect(selectedLabel(country, 'Spain')).toBeVisible()
    await expect(page.getByRole('alert')).toContainText('Team not found.')
  })

  for (const status of [200, 401]) {
    test(`handles loading team choices followed by ${status === 200 ? 'an empty list' : 'an expired session'}`, async ({ page }) => {
      await page.addInitScript((status) => {
        const release = new Promise<void>((resolve) => window.addEventListener('test:release-team-choices', () => resolve(), { once: true }))
        const fetchOriginal = window.fetch.bind(window)
        window.fetch = async (input, init) => {
          if (new URL(String(input), location.href).pathname !== '/api/v1/football/teams') return fetchOriginal(input, init)
          await release
          return status === 200
            ? Response.json({ rows: [], limit: 100, offset: 0, total: 0 })
            : Response.json({ message: 'Your session is no longer valid.' }, { status })
        }
      }, status)
      await page.goto('/dashboard/teams?country=England')
      await fillLogin(page)
      const country = page.getByRole('combobox', { name: 'Country', exact: true })
      const team = page.getByRole('combobox', { name: 'Team', exact: true })
      await expect(page.getByRole('main').getByRole('status')).toHaveText('Loading team choices…')
      await expect(country).toBeDisabled()
      await expect(team).toBeDisabled()
      await page.evaluate(() => window.dispatchEvent(new Event('test:release-team-choices')))
      if (status === 200) {
        await expect(page.getByRole('main').getByRole('status')).toHaveText('No imported teams are available.')
        await expect(selectedLabel(country, 'All countries')).toBeVisible()
        await expect(country).toBeDisabled()
        await expect(team).toBeDisabled()
      } else {
        await expect(page).toHaveURL(/\/login$/)
        expect(await page.evaluate(() => localStorage.getItem('football-stats.access-token'))).toBeNull()
      }
    })
  }

  test('caps overall history at 50 before splitting and allows one venue to contain all 50', async ({ page }) => {
    const profilePath = '/api/v1/football/teams/390/profile'
    await page.addInitScript(() => sessionStorage.setItem('football-stats.mock-dense-history', 'true'))
    await page.setViewportSize({ width: 1100, height: 844 })
    await page.goto('/dashboard/teams?teamId=390')
    const profileResponse = page.waitForResponse((response) => new URL(response.url()).pathname === profilePath)
    await fillAdminLogin(page)
    const response = await profileResponse
    expect(response.status()).toBe(200)
    expect(response.request().method()).toBe('GET')
    expect(response.request().headers().authorization).toMatch(/^Bearer \S+$/)
    expect(new URL(response.url()).search).toBe('')
    const { recent, home, away }: { recent: MatchRow[]; home: MatchRow[]; away: MatchRow[] } = await response.json()
    const kickoffs = (rows: MatchRow[]) => rows.map((row) => row.kickoffAt)
    expect(kickoffs(recent)).toEqual(Array.from({ length: 50 }, (_, i) => new Date(Date.UTC(2024, 10, 1, 51 - i)).toISOString()))
    expect(home).toEqual(recent.filter((row) => row.homeTeamId === 390))
    expect(away).toEqual(recent.filter((row) => row.awayTeamId === 390))
    expect(new Set([...home, ...away].map((row) => row.id)).size).toBe(50)

    await expect(page.getByText('History source: Live from API-Football.')).toBeVisible()
    const stats = page.getByRole('region', { name: 'Arsenal', exact: true })
    await expect(stats).toContainText(/Games played\s*56/)
    await expect(stats).toContainText(/Average goals for\s*2.04/)
    await expect(stats).toContainText('Games played and goal averages use all saved completed games with scores.')
    const overall = page.getByRole('region', { name: 'Last 50 games overall' })
    const atHome = page.getByRole('region', { name: 'Home games from the last 50' })
    const awayFromHome = page.getByRole('region', { name: 'Away games from the last 50' })
    await expect(overall.locator('time')).toHaveCount(25)
    await overall.getByRole('button', { name: 'Page 2' }).click()
    await expect(overall.locator('time').first()).toHaveAttribute('datetime', recent[25].kickoffAt)
    await expect(atHome.locator('time').first()).toHaveAttribute('datetime', home[0].kickoffAt)
    await expect(awayFromHome.locator('time').first()).toHaveAttribute('datetime', away[0].kickoffAt)
    await chooseOption(overall.getByRole('combobox', { name: 'Rows per page' }), '100')
    await chooseOption(atHome.getByRole('combobox', { name: 'Rows per page' }), '50')
    for (const [region, games] of [[overall, recent], [atHome, home], [awayFromHome, away]] as const) {
      await expect(region.locator('time')).toHaveCount(games.length)
      expect(await region.locator('time').evaluateAll((times) => times.map((time) => time.getAttribute('datetime')))).toEqual(kickoffs(games))
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1100)
    await chooseOption(page.getByRole('combobox', { name: 'Team' }), 'Chelsea — England')
    await expect(awayFromHome.locator('time')).toHaveCount(25)
    await awayFromHome.getByRole('button', { name: 'Page 2' }).click()
    await expect(awayFromHome.getByRole('status')).toHaveText('Showing 26–50 of 50')
    await expect(overall.getByRole('status')).toHaveText('Showing 1–25 of 50')
    await expect(atHome.getByRole('status')).toHaveText('No home games in the recent history shown above.')
  })

  test('keeps an empty successful live history separate from nonempty saved statistics', async ({ page }) => {
    await page.addInitScript(() => {
      sessionStorage.setItem('football-stats.mock-provider-state', 'empty')
      const release = new Promise<void>((resolve) => window.addEventListener('test:release-profile', () => resolve(), { once: true }))
      const fetchOriginal = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        if (new URL(String(input), location.href).pathname === '/api/v1/football/teams/390/profile') await release
        return fetchOriginal(input, init)
      }
    })
    await page.goto('/dashboard/teams?teamId=390')
    await fillAdminLogin(page)
    await expect(page.getByText('Loading team profile…')).toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new Event('test:release-profile')))
    await expect(page.getByText('History source: Live from API-Football.')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Arsenal', exact: true })).toContainText(/Games played\s*4/)
    const overall = page.getByRole('region', { name: 'Last 50 games overall' })
    await expect(overall.getByRole('status')).toHaveText('API-Football returned no completed games with scores for this team.')
    await expect(overall.getByRole('listitem')).toHaveCount(0)
  })

  test('shows saved history when live history is unavailable for an eligible account', async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem('football-stats.mock-provider-state', 'unconfigured'))
    await page.goto('/dashboard/teams?teamId=390')
    await fillAdminLogin(page)
    await expect(page.getByText('History source: Saved data.')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Last 50 games overall' }).getByRole('listitem')).toHaveCount(4)
  })
})
