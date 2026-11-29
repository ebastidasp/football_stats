import type { QueryInterface } from 'sequelize'
import { assertDatabaseReady, databaseError } from '../src/database.js'
import { HttpError } from '../src/http-error.js'
import { defineModels } from '../src/models/index.js'
import { seedAdmin } from '../src/services/auth.service.js'

export async function up(query: QueryInterface): Promise<void> {
  const env = process.env
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = env
  // Older .env templates define both variables as empty placeholders.
  if ((ADMIN_EMAIL === undefined && ADMIN_PASSWORD === undefined) ||
      (ADMIN_EMAIL === '' && ADMIN_PASSWORD === '')) return

  const db = { models: defineModels(query.sequelize) }
  try {
    await assertDatabaseReady(db)
    const created = await seedAdmin(db, env)
    console.log(created ? 'Administrator created.' : 'Administrator already exists; no changes made.')
  } catch (error) {
    const message = error instanceof HttpError ? error.message
      : databaseError(error).code ?? 'Check database configuration and run npm run db:migrate first.'
    throw new Error(message)
  }
}

export async function down(): Promise<never> {
  // A repeat run may have found a pre-existing admin, and the email is not a safe undo key.
  throw new Error('Administrator bootstrap cannot be undone automatically; no accounts were changed.')
}
