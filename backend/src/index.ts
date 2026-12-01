import { API_PREFIX, createApp } from './app.js'
import { databaseConfig, serverConfig } from './config.js'
import { assertDatabaseReady, createDatabase, databaseError } from './database.js'
import { createApiFootballClient } from './services/api-football.client.js'

async function main() {
  const config = serverConfig()
  const db = createDatabase(databaseConfig())
  const { apiKey } = config.footballImport
  try {
    await assertDatabaseReady(db)
    const app = await createApp(db, { secret: config.secret, origin: config.origin,
      footballImport: { api: apiKey ? createApiFootballClient(apiKey) : undefined } })
    const server = app.listen(config.port, () => console.log(`API listening on port ${config.port} at ${API_PREFIX}`))
    server.once('error', async (error: NodeJS.ErrnoException) => {
      console.error('HTTP server error:', error.code ?? error.name)
      await db.close()
      process.exitCode = 1
    })
    const shutdown = () => { server.close(() => { void db.close() }) }
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  } catch (error) {
    await db.close()
    throw error
  }
}

main().catch((error: Error) => {
  console.error('Startup failed:', databaseError(error).code ?? error.message)
  process.exitCode = 1
})
