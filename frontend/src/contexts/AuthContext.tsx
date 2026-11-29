import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ZodType } from 'zod'
import { loginSchema, signupSchema } from '../schemas/auth'
import { api, ApiError } from '../services/api'
import { readExpiry } from '../utils/jwt'
import { AuthContext } from './auth-context'

const storageKey = 'football-stats.access-token'

function parseCredentials<T>(schema: ZodType<T>, values: unknown) {
  const validation = schema.safeParse(values)
  if (!validation.success) throw new ApiError(0, validation.error.issues[0]?.message || 'Check your details.')
  return validation.data
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [session, setSession] = useState(() => {
    const token = sessionStorage.getItem(storageKey)
    return token && readExpiry(token) > Date.now() ? { token, id: crypto.randomUUID() } : null
  })
  const sessionId = session?.id
  const token = session?.token ?? null
  const profile = useQuery({
    queryKey: ['private', sessionId, 'profile'],
    queryFn: ({ signal }) => api.auth.me({ token: token!, signal }),
    enabled: !!token,
    retry: false,
  })
  const rejected = profile.error instanceof ApiError && profile.error.status === 401

  useEffect(() => {
    if (!token || rejected) {
      sessionStorage.removeItem(storageKey)
      if (rejected) {
        const timer = window.setTimeout(() => {
          queryClient.removeQueries({ queryKey: ['private', sessionId] })
          setSession((current) => current?.id === sessionId ? null : current)
        }, 0)
        return () => window.clearTimeout(timer)
      }
      return
    }
    let timer: number
    function schedule() {
      const remaining = readExpiry(token!) - Date.now()
      timer = window.setTimeout(() => {
        if (readExpiry(token!) <= Date.now()) {
          sessionStorage.removeItem(storageKey)
          queryClient.removeQueries({ queryKey: ['private', sessionId] })
          setSession((current) => current?.id === sessionId ? null : current)
        } else schedule()
      }, Math.max(0, Math.min(remaining, 2_147_483_647)))
    }
    schedule()
    return () => window.clearTimeout(timer)
  }, [token, rejected, sessionId, queryClient])

  async function signIn(mode: 'login' | 'signup', values: unknown, signal: AbortSignal) {
    const { token: nextToken, message } = mode === 'signup'
      ? await api.auth.signup(parseCredentials(signupSchema, values), signal)
      : await api.auth.login(parseCredentials(loginSchema, values), signal)
    if (readExpiry(nextToken) <= Date.now()) throw new ApiError(0, 'The API returned an invalid or expired session.')
    const user = await api.auth.me({ token: nextToken, signal })
    signal.throwIfAborted()
    const id = crypto.randomUUID()
    queryClient.removeQueries({ queryKey: ['private'] })
    queryClient.setQueryData(['private', id, 'profile'], user)
    sessionStorage.setItem(storageKey, nextToken)
    setSession({ token: nextToken, id })
    return message
  }

  const signOut = useCallback(() => {
    sessionStorage.removeItem(storageKey)
    setSession(null)
    queryClient.removeQueries({ queryKey: ['private'] })
  }, [queryClient])

  return (
    <AuthContext.Provider value={{
      user: rejected || !token ? undefined : profile.data,
      token: rejected ? null : token,
      sessionId,
      checking: !!token && profile.isPending,
      sessionError: !!token && profile.isError && !rejected && !profile.data,
      retrySession: () => profile.refetch({ throwOnError: true, cancelRefetch: false }),
      signIn,
      signOut,
    }}>
      {children}
    </AuthContext.Provider>
  )
}
