import { createContext } from 'react'
import type { User } from '../schemas/auth'

type Auth = {
  user: User | undefined
  token: string | null
  sessionId: string | undefined
  checking: boolean
  sessionError: boolean
  retrySession: () => Promise<{ data: { message?: string } | undefined }>
  signIn: (mode: 'login' | 'signup', values: unknown, signal: AbortSignal) => Promise<string | undefined>
  signOut: () => void
}

export const AuthContext = createContext<Auth | null>(null)
