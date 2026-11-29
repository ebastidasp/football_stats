import { expect, test, type Locator, type Page } from '@playwright/test'

const endpoint = '/api/football/predictions'
const dashboardPath = '/dashboard/predictions'
const first = (page: Page) => page.getByRole('combobox', { name: 'First team' })
const second = (page: Page) => page.getByRole('combobox', { name: 'Second team' })
const submit = (page: Page) => page.getByRole('button', { name: 'Get prediction' })
const fixture = (page: Page) => page.getByRole('region', { name: 'Next scheduled fixture' })
// Ant Design virtualizes the visible rows and exposes the active option separately to assistive technology.
const options = (page: Page) => page.locator('.ant-select-dropdown:visible .ant-select-item-option')

async function chooseTeam(page: Page, combobox: Locator, name: string, country: string) {
  await combobox.fill(name)
  await options(page).filter({ hasText: `${name} — ${country}` }).click()
}

async function login(page: Page, admin = true) {
  await page.getByLabel('Email', { exact: true }).fill(admin ? 'demo-admin@football-stats.test' : 'demo@football-stats.test')
  await page.getByLabel('Password', { exact: true }).fill('football-stats-demo')
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByRole('heading', { name: 'Predictions' })).toBeVisible()
}

test.use({ timezoneId: 'Pacific/Kiritimati', locale: 'en-US' })

test('restores a protected link and only fetches on submit, in either team order', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await page.clock.setFixedTime(new Date('2026-11-28T08:00:00Z'))
  const queries: string[] = []
  const catalogQueries: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/football/teams') catalogQueries.push(url.search)
    if (url.pathname === endpoint) {
      expect(request.method()).toBe('GET')
      expect(request.headers().authorization).toMatch(/^Bearer \S+$/)
      queries.push(url.search)
    }
  })
  await page.goto(dashboardPath)
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await expect(page).toHaveURL(dashboardPath)
  await page.getByRole('button', { name: 'Show menu' }).click()
  await expect(page.getByRole('link', { name: 'Predictions' })).toHaveAttribute('aria-current', 'page')
  await page.getByRole('link', { name: 'Predictions' }).click()
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  await first(page).press('ArrowDown')
  await expect(options(page)).toHaveText([
    'Arsenal — England', 'Barcelona — Spain', 'Brentford — England', 'Chelsea — England', 'Liverpool — England', 'Real Madrid — Spain',
  ])
  const initialCatalogQueries = [...catalogQueries]
  expect(initialCatalogQueries.length).toBeGreaterThan(0)
  await first(page).fill('arsen')
  await expect(options(page)).toHaveText(['Arsenal — England'])
  await first(page).press('Enter')
  await expect(first(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(options(page)).toHaveCount(0)
  await expect(submit(page)).toBeDisabled()

  await second(page).fill('Arsenal')
  await expect(options(page)).toHaveText(['Arsenal — England'])
  await expect(page.getByRole('option', { name: 'Arsenal — England' })).toBeDisabled()
  await second(page).press('Enter')
  await expect(submit(page)).toBeDisabled()

  await second(page).fill('  eNgLaNd  ')
  await expect(options(page)).toHaveText(['Arsenal — England', 'Brentford — England', 'Chelsea — England', 'Liverpool — England'])
  await options(page).filter({ hasText: 'Chelsea — England' }).click()
  await expect(submit(page)).toBeEnabled()

  await first(page).fill('Spain')
  await expect(options(page)).toHaveText(['Barcelona — Spain', 'Real Madrid — Spain'])
  await first(page).press('Tab')
  await expect(first(page)).not.toBeFocused()
  await expect(first(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(first(page)).toHaveValue('')
  await second(page).fill('not an imported team')
  await expect(page.getByRole('status').filter({ hasText: 'No matching teams' })).toBeVisible()
  await second(page).press('Escape')
  const form = page.locator('form').filter({ has: submit(page) })
  await expect(form.getByTitle('Arsenal — England', { exact: true })).toBeVisible()
  await expect(form.getByTitle('Chelsea — England', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await expect(submit(page)).toBeEnabled()
  expect(catalogQueries).toEqual(initialCatalogQueries)
  expect(queries).toEqual([])
  await submit(page).press('Enter')
  await expect(fixture(page)).toContainText('Arsenal (Home)')
  await expect(fixture(page)).toContainText('Chelsea (Away)')
  await expect(fixture(page).getByRole('listitem').filter({ hasText: 'Arsenal' }).locator('img.team-logo')).toBeVisible()
  await expect(fixture(page)).toContainText('Premier League · Season 2026')
  await expect(fixture(page).locator('time')).toHaveAttribute('datetime', '2026-12-01T20:00:00.000Z')
  await expect(fixture(page).locator('time')).toHaveText('Dec 2, 2026, 10:00 AM')
  await expect(fixture(page)).toContainText('55%')
  await expect(fixture(page)).toContainText('Favored team: Arsenal — Win or draw')
  await expect(fixture(page)).toContainText('Provider advice: Double chance: Arsenal or draw')
  await expect(fixture(page)).toContainText('not guarantees')
  await expect(page.locator('.ant-message-success').getByText('Football prediction loaded.', { exact: true })).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)

  await page.setViewportSize({ width: 1200, height: 900 })
  await expect(page.locator('#desktop-menu').getByRole('link', { name: 'Predictions' })).toBeVisible()
  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-theme', 'dark')
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })))
  await first(page).focus()
  await first(page).press('Tab')
  const clearFirst = page.getByRole('button', { name: 'Clear first team' })
  await expect(clearFirst).toBeFocused()
  await clearFirst.press('Enter')
  await expect(fixture(page)).toHaveCount(0)
  await chooseTeam(page, second(page), 'Arsenal', 'England')
  await chooseTeam(page, first(page), 'Chelsea', 'England')
  expect(queries).toEqual(['?teamA=390&teamB=391'])
  await submit(page).click()
  await expect(fixture(page)).toContainText('Arsenal (Home)')
  expect(queries).toEqual(['?teamA=390&teamB=391', '?teamA=390&teamB=391'])
  await page.getByRole('button', { name: 'Log out' }).click()
  await page.goto(dashboardPath)
  await login(page)
  await expect(first(page)).toBeVisible()
  await expect(page.getByText('Search by name or country', { exact: true })).toHaveCount(2)
  await expect(submit(page)).toBeDisabled()
  await expect(fixture(page)).toHaveCount(0)
  expect(queries).toHaveLength(2)
})

test('distinguishes a missing fixture from missing provider coverage and drops obsolete responses', async ({ page }) => {
  await page.addInitScript((path) => {
    const fetchOriginal = window.fetch.bind(window)
    const delayed = new Promise<void>((resolve) => window.addEventListener('release-prediction', () => resolve(), { once: true }))
    window.fetch = async (input, init) => {
      const url = new URL(String(input), location.href)
      const response = await fetchOriginal(input, init)
      if (url.pathname === path && url.search === '?teamA=390&teamB=391') {
        init?.signal?.addEventListener('abort', () => { document.documentElement.dataset.predictionAborted = 'yes' }, { once: true })
        await delayed
      }
      return response
    }
  }, endpoint)
  await page.goto(dashboardPath)
  await login(page)
  await chooseTeam(page, first(page), 'Arsenal', 'England')
  await chooseTeam(page, second(page), 'Chelsea', 'England')
  const requests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === endpoint) requests.push(url.search)
  })
  const response = page.waitForResponse((res) => new URL(res.url()).pathname === endpoint)
  await submit(page).evaluate((button) => {
    const form = button.closest('form')!
    form.requestSubmit()
    form.requestSubmit()
  })
  await response
  await expect(page.getByText('Looking up the next scheduled fixture', { exact: false })).toBeVisible()
  await chooseTeam(page, second(page), 'Barcelona', 'Spain')
  await expect(page.locator('html')).toHaveAttribute('data-prediction-aborted', 'yes')
  await submit(page).click()
  await expect(page.getByText('No upcoming fixture was found for these teams.')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('release-prediction')))
  await chooseTeam(page, first(page), 'Chelsea', 'England')
  await chooseTeam(page, second(page), 'Liverpool', 'England')
  await submit(page).click()
  await expect(fixture(page)).toContainText('Chelsea (Home)')
  await expect(fixture(page)).toContainText('Liverpool (Away)')
  await expect(fixture(page)).toContainText('No provider prediction is available for this fixture.')
  await expect(page.locator('.ant-message-success').getByText('No prediction is available for the next fixture.', { exact: true })).toHaveCount(1)
  await expect(page.locator('.ant-message').getByText('Football prediction loaded.', { exact: true })).toHaveCount(0)
  await expect(page.locator('.ant-message-error')).toHaveCount(0)
  await expect(page.getByText('Provider estimates')).toHaveCount(0)
  expect(requests).toHaveLength(3)
})

test('requires a live grant in both the page and mock API', async ({ page }) => {
  await page.goto(dashboardPath)
  await login(page, false)
  await expect(page.getByText('Live football import access is required.', { exact: false })).toBeVisible()
  await expect(submit(page)).toHaveCount(0)
  const statuses = await page.evaluate(async (path) => {
    const token = sessionStorage.getItem('football-stats.access-token')
    const url = `${path}?teamA=390&teamB=391`
    const denied = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    const unauthenticated = await fetch(url)
    return [denied.status, unauthenticated.status]
  }, endpoint)
  expect(statuses).toEqual([403, 401])
})

test('does not retry provider errors, preserves zero and null chances, and signs out on 401', async ({ page }) => {
  await page.addInitScript((path) => {
    const fetchOriginal = window.fetch.bind(window)
    let attempt = 0
    window.fetch = async (input, init) => {
      if (new URL(String(input), location.href).pathname !== path) return fetchOriginal(input, init)
      attempt++
      if (attempt === 1) return Response.json({ message: 'Busy' }, { status: 503 })
      if (attempt > 2) return Response.json({ message: 'Expired' }, { status: 401 })
      const data = await (await fetchOriginal(input, init)).json()
      return Response.json({ ...data, prediction: { homePercent: 0, drawPercent: null, awayPercent: 80.5, winner: null, advice: null } })
    }
  }, endpoint)
  await page.goto(dashboardPath)
  await login(page)
  await chooseTeam(page, first(page), 'Arsenal', 'England')
  await chooseTeam(page, second(page), 'Chelsea', 'England')
  await submit(page).click()
  await expect(page.locator('.prediction-feedback').getByRole('alert')).toContainText('disabled or busy')
  await expect(page.locator('.ant-message-error').getByText('Busy', { exact: true })).toHaveCount(1)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })))
  await submit(page).click()
  await expect(fixture(page).locator('.summary-grid strong')).toHaveText(['0%', 'Not available', '80.5%'])
  await submit(page).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.locator('.ant-message-error').getByText('Expired', { exact: true })).toHaveCount(1)
  expect(await page.evaluate(() => sessionStorage.getItem('football-stats.access-token'))).toBeNull()
})

test('explains an empty imported team catalog', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('football-stats.mock-empty', 'true'))
  await page.goto(dashboardPath)
  await login(page)
  await expect(page.getByRole('status')).toContainText('No imported teams are available.')
  await expect(submit(page)).toHaveCount(0)
})
