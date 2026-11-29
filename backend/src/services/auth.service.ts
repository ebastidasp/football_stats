import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { UniqueConstraintError } from 'sequelize'
import type { Database } from '../database.js'
import { HttpError } from '../http-error.js'
import type { UserRole } from '../models/user.js'

const scryptOptions = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }
const keyLength = 64
const dummySalt = randomBytes(16)
const issuer = 'football-stats-api'
const audience = 'football-stats-web'
const expired = () => new HttpError(401, 'Your session is no longer valid.')

const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email())
const nameSchema = z.string().trim().min(1).max(80).refine((name) => !name.includes('\0'))
const passwordSchema = z.string().min(8).max(256)
const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(256),
})
const signupSchema = loginSchema.extend({
  name: nameSchema,
  password: passwordSchema,
  confirmPassword: z.string(),
}).refine(({ password, confirmPassword }) => password === confirmPassword, { path: ['confirmPassword'] })

export type UserProfile = { id: string; name: string; email: string; role: UserRole; canImportFootball: boolean }
export const profileAttributes = ['id', 'name', 'email', 'role', 'can_import_football'] as const
export function userProfile({ id, name, email, role, can_import_football }: {
  id: string; name: string; email: string; role?: UserRole; can_import_football?: boolean
}): UserProfile {
  return { id, name, email, role: role!, canImportFootball: role === 'admin' || can_import_football === true }
}

function passwordHasher() {
  // Bound memory use even when requests come from multiple IPs.
  let inFlight = 0
  return async (password: string, salt: Buffer) => {
    if (inFlight >= 2) throw new HttpError(503, 'Authentication is busy. Please try again.')
    inFlight++
    try {
      return await new Promise<Buffer>((resolve, reject) => {
        scrypt(password, salt, keyLength, scryptOptions, (error, key) => error ? reject(error) : resolve(key))
      })
    }
    finally { inFlight-- }
  }
}

async function encodePassword(password: string, hash: ReturnType<typeof passwordHasher>) {
  const salt = randomBytes(16)
  const key = await hash(password, salt)
  return `scrypt-v1:${salt.toString('hex')}:${key.toString('hex')}`
}

const seedSchema = z.object({ ADMIN_EMAIL: emailSchema, ADMIN_PASSWORD: passwordSchema, ADMIN_NAME: nameSchema.default('Administrator') })

export async function seedAdmin({ models: { User } }: Pick<Database, 'models'>, env: NodeJS.ProcessEnv) {
  const parsed = seedSchema.safeParse(env)
  if (!parsed.success) throw new HttpError(400, 'Set a valid ADMIN_EMAIL and ADMIN_PASSWORD (8–256 characters), and optionally ADMIN_NAME (1–80 characters).')
  const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password, ADMIN_NAME: name } = parsed.data
  const existing = async () => {
    const user = await User.findOne({ where: { email }, attributes: ['role'] })
    if (!user) return false
    if (user.get().role !== 'admin') throw new HttpError(409, 'An existing regular account uses ADMIN_EMAIL; refusing to elevate or overwrite it.')
    return true
  }
  if (await existing()) return false
  const password_hash = await encodePassword(password, passwordHasher())
  try {
    await User.create({ id: randomUUID(), name, email, password_hash, role: 'admin' })
    return true
  } catch (error) {
    // A concurrent seed or signup may have claimed the email while hashing.
    if (error instanceof UniqueConstraintError && await existing()) return false
    throw error
  }
}

export function createAuthService({ models: { User: Users } }: Database, secret: string) {
  const hash = passwordHasher()

  function issue(id: string) {
    return { token: jwt.sign({}, secret, { algorithm: 'HS256', subject: id, issuer, audience, expiresIn: '60m' }) }
  }

  return {
    async signup(input: unknown) {
      const parsed = signupSchema.safeParse(input)
      if (!parsed.success) throw new HttpError(400, 'Check your account details.')
      const { name, email, password } = parsed.data
      const password_hash = await encodePassword(password, hash)
      const id = randomUUID()
      try {
        await Users.create({ id, name, email, password_hash })
      } catch (error) {
        if (error instanceof UniqueConstraintError && 'email' in error.fields) {
          throw new HttpError(409, 'An account with that email already exists.')
        }
        throw error
      }
      return issue(id)
    },

    async login(input: unknown) {
      const parsed = loginSchema.safeParse(input)
      if (!parsed.success) throw new HttpError(400, 'Check your email and password.')
      const { email, password } = parsed.data
      const user = (await Users.findOne({ where: { email }, attributes: ['id', 'password_hash'] }))?.get()
      const stored = user?.password_hash.match(/^scrypt-v1:([a-f0-9]{32}):([a-f0-9]{128})$/)
      const key = await hash(password, stored ? Buffer.from(stored[1], 'hex') : dummySalt)
      const matches = timingSafeEqual(key, stored ? Buffer.from(stored[2], 'hex') : Buffer.alloc(keyLength))
      if (!user || !stored || !matches) throw new HttpError(401, 'Incorrect email or password.')
      return issue(user.id)
    },

    async authenticate(header?: string): Promise<UserProfile> {
      const token = header?.match(/^Bearer (\S+)$/i)?.[1]
      if (!token) throw expired()
      let payload: string | jwt.JwtPayload
      try { payload = jwt.verify(token, secret, { algorithms: ['HS256'], issuer, audience }) }
      catch { throw expired() }
      if (typeof payload === 'string' || typeof payload.exp !== 'number' || !z.uuid().safeParse(payload.sub).success) {
        throw expired()
      }
      const user = (await Users.findByPk(payload.sub!, { attributes: [...profileAttributes] }))?.get()
      if (!user) throw expired()
      return userProfile(user)
    },
  }
}

export type AuthService = ReturnType<typeof createAuthService>
