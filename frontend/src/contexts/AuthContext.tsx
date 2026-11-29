import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ZodType } from 'zod'
import { loginSchema, signupSchema } from '../schemas/auth'
import { api, ApiError } from '../services/api'
import { readExpiry } from '../utils/jwt'
import { AuthContext } from './auth-context'

const storageKey = 'football-stats.access-token'

function createSession(token: string, expiry = readExpiry(token)) {
  return { token, id: crypto.randomUUID(), expiry, expired: expiry <= Date.now() }
}

function readStoredSession() {
  const token = localStorage.getItem(storageKey)
  return token === null ? null : createSession(token)
}

async function updateStoredToken(update: () => void) {
  // Serialize writes across tabs where supported so compare-and-remove cannot race a sign-in.
  if (navigator.locks) await navigator.locks.request(storageKey, update)
  else update()
}

function parseCredentials<T>(schema: ZodType<T>, values: unknown) {
  const validation = schema.safeParse(values)
  if (!validation.success) throw new ApiError(0, validation.error.issues[0]?.message || 'Check your details.')
  return validation.data
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [session, setSession] = useState(readStoredSession)
  const sessionId = session?.id
  const storedToken = session?.token ?? null
  const expiry = session?.expiry ?? 0
  const token = session && !session.expired ? session.token : null
  const previousSessionId = useRef(sessionId)
  const profile = useQuery({
    queryKey: ['private', sessionId, 'profile'],
    queryFn: ({ signal }) => api.auth.me({ token: token!, signal }),
    enabled: !!token,
    retry: false,
  })
  const rejected = profile.error instanceof ApiError && profile.error.status === 401

  const syncSession = useCallback(() => {
    const next = readStoredSession()
    setSession((current) => current?.token === next?.token && current?.expired === next?.expired ? current : next)
  }, [])

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) syncSession()
    }
    window.addEventListener('storage', onStorage)
    // Catch writes between the initial read and listener registration too.
    const timer = window.setTimeout(syncSession, 0)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('storage', onStorage)
    }
  }, [syncSession])

  useEffect(() => {
    const previous = previousSessionId.current
    previousSessionId.current = sessionId
    if (previous && previous !== sessionId) queryClient.removeQueries({ queryKey: ['private', previous] })
  }, [sessionId, queryClient])

  const signOut = useCallback(() => {
    if (storedToken === null) return
    void updateStoredToken(() => {
      if (localStorage.getItem(storageKey) === storedToken) localStorage.removeItem(storageKey)
      syncSession()
    })
  }, [storedToken, syncSession])

  useEffect(() => {
    if (storedToken === null) return
    let timer: number
    function schedule() {
      timer = window.setTimeout(() => {
        if (rejected || expiry <= Date.now()) signOut()
        else schedule()
      }, rejected ? 0 : Math.max(0, Math.min(expiry - Date.now(), 2_147_483_647)))
    }
    schedule()
    return () => window.clearTimeout(timer)
  }, [storedToken, expiry, rejected, signOut])

  async function signIn(mode: 'login' | 'signup', values: unknown, signal: AbortSignal) {
    const { token: nextToken, message } = mode === 'signup'
      ? await api.auth.signup(parseCredentials(signupSchema, values), signal)
      : await api.auth.login(parseCredentials(loginSchema, values), signal)
    const nextExpiry = readExpiry(nextToken)
    if (nextExpiry <= Date.now()) throw new ApiError(0, 'The API returned an invalid or expired session.')
    const user = await api.auth.me({ token: nextToken, signal })
    await updateStoredToken(() => {
      signal.throwIfAborted()
      const next = createSession(nextToken, nextExpiry)
      if (next.expired) throw new ApiError(0, 'The API returned an invalid or expired session.')
      localStorage.setItem(storageKey, nextToken)
      queryClient.setQueryData(['private', next.id, 'profile'], user)
      setSession(next)
    })
    return message
  }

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
