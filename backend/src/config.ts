import 'dotenv/config'
import { z } from 'zod'

export function requiredEnv(name: string, env = process.env) {
  const value = env[name]?.trim()
  if (!value) throw new Error(`${name} must be set.`)
  return value
}

export function databaseConfig(env = process.env) {
  const host = requiredEnv('POSTGRES_HOST', env)
  const database = requiredEnv('POSTGRES_DB', env)
  const username = requiredEnv('POSTGRES_USER', env)
  const password = env.POSTGRES_PASSWORD
  if (!password) throw new Error('POSTGRES_PASSWORD must be set.')

  const port = Number(env.POSTGRES_PORT ?? '5432')
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('POSTGRES_PORT must be an integer from 1 to 65535.')
  }
  const ssl = env.POSTGRES_SSL ?? 'false'
  if (ssl !== 'true' && ssl !== 'false') throw new Error('POSTGRES_SSL must be true or false.')

  return { host, port, database, username, password, ssl: ssl === 'true' }
}

export function sequelizeOptions({ ssl, ...connection }: ReturnType<typeof databaseConfig>, poolMax = 5) {
  return {
    ...connection,
    dialect: 'postgres' as const, logging: false as const, pool: { max: poolMax, acquire: 10_000 },
    dialectOptions: { connectionTimeoutMillis: 5_000, ssl: ssl ? { rejectUnauthorized: true } : false },
  }
}

export function footballImportConfig(env = process.env) {
  const apiKey = env.API_FOOTBALL_KEY?.trim() || undefined
  if (apiKey && !/^[\x21-\x7e]+$/.test(apiKey)) throw new Error('API_FOOTBALL_KEY must be a single printable token.')

  return { apiKey }
}

export function serverConfig() {
  const secret = requiredEnv('JWT_SECRET')
  if (Buffer.byteLength(secret) < 32) throw new Error('JWT_SECRET must be at least 32 bytes.')
  const port = z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? '3000')
  const origin = new URL(process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173')
  if (!['http:', 'https:'].includes(origin.protocol) || origin.href !== `${origin.origin}/`) {
    throw new Error('FRONTEND_ORIGIN must be an HTTP(S) origin without a path.')
  }
  return { port, secret, origin: origin.origin, footballImport: footballImportConfig() }
}
