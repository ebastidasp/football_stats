import { footballImportConfig } from '../config.js'
import { createApiFootballClient } from '../services/api-football.client.js'
import { captureLeagueCatalog } from '../services/football-catalog.service.js'

try {
  const { apiKey } = footballImportConfig()
  if (!apiKey) throw new Error('API_FOOTBALL_KEY must be set.')
  const count = await captureLeagueCatalog(createApiFootballClient(apiKey))
  console.log(`Captured ${count} competitions in seeders/football-league-catalog.json.`)
} catch (error) {
  console.error('Football league discovery failed:', (error as NodeJS.ErrnoException).code ?? (error as Error).message)
  process.exitCode = 1
}
