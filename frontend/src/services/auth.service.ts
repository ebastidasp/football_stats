import { loginSchema, signupSchema, tokenResponseSchema, userSchema } from '../schemas/auth'
import { ApiError, http, type SessionOptions } from './http'
import type { ZodType } from 'zod'

function parseCredentials<T>(schema: ZodType<T>, values: unknown) {
  const validation = schema.safeParse(values)
  if (!validation.success) throw new ApiError(0, validation.error.issues[0]?.message || 'Check your details.')
  return validation.data
}

export const authService = {
  signup: (values: unknown, signal: AbortSignal) =>
    http.post('/auth/signup', tokenResponseSchema, { anonymous: true, signal }, parseCredentials(signupSchema, values)),
  login: (values: unknown, signal: AbortSignal) =>
    http.post('/auth/login', tokenResponseSchema, { anonymous: true, signal }, parseCredentials(loginSchema, values)),
  me: (options: SessionOptions) => http.get('/auth/me', userSchema, options),
  verifyCandidate: (candidateToken: string, signal: AbortSignal) =>
    http.get('/auth/me', userSchema, { candidateToken, signal }),
}
