import { z } from 'zod'

// Decoding is only for scheduling expiry; the API verifies the JWT and identity.
export function readExpiry(token: string) {
  try {
    const parts = token.split('.')
    if (parts.length !== 3 || parts.some((part) => !part)) return 0
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))
    const expiry = z.object({ exp: z.number().positive().max(Number.MAX_SAFE_INTEGER / 1000) }).safeParse(payload)
    return expiry.success ? expiry.data.exp * 1000 : 0
  } catch {
    return 0
  }
}
