import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { authService } from '../services/auth.service'
import { ApiError } from '../services/http'
import { tokenService } from '../services/token.service'
import { readExpiry } from '../utils/jwt'
import { AuthContext } from './auth-context'

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [session, setSession] = useState(tokenService.getSession)
  const sessionId = session?.id
  const expiry = session?.expiry ?? 0
  const active = !!session && !session.expired
  const previousSessionId = useRef(sessionId)
  const profile = useQuery({
    queryKey: ['private', sessionId, 'profile'],
    queryFn: ({ signal }) => authService.me({ sessionId, signal }),
    enabled: active,
    retry: false,
  })
  const rejected = profile.error instanceof ApiError && profile.error.status === 401

  useEffect(() => {
    const syncSession = () => setSession(tokenService.getSession())
    const unsubscribe = tokenService.subscribe(syncSession)
    // Catch storage changes between the initial read and listener registration.
    const timer = window.setTimeout(syncSession, 0)
    return () => {
      window.clearTimeout(timer)
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    const previous = previousSessionId.current
    previousSessionId.current = sessionId
    if (previous && previous !== sessionId) queryClient.removeQueries({ queryKey: ['private', previous] })
  }, [sessionId, queryClient])

  const signOut = useCallback(() => {
    if (sessionId) void tokenService.clear(sessionId)
  }, [sessionId])

  useEffect(() => {
    if (!sessionId) return
    let timer: number
    function schedule() {
      timer = window.setTimeout(() => {
        if (rejected || expiry <= Date.now()) signOut()
        else schedule()
      }, rejected ? 0 : Math.max(0, Math.min(expiry - Date.now(), 2_147_483_647)))
    }
    schedule()
    return () => window.clearTimeout(timer)
  }, [sessionId, expiry, rejected, signOut])

  async function signIn(mode: 'login' | 'signup', values: unknown, signal: AbortSignal) {
    const { token: nextToken, message } = mode === 'signup'
      ? await authService.signup(values, signal)
      : await authService.login(values, signal)
    const invalidSession = () => new ApiError(0, 'The API returned an invalid or expired session.')
    if (readExpiry(nextToken) <= Date.now()) throw invalidSession()
    const user = await authService.verifyCandidate(nextToken, signal)
    const saved = await tokenService.save(nextToken, signal, (next) => {
      queryClient.setQueryData(['private', next.id, 'profile'], user)
      setSession(next)
    })
    if (!saved) throw invalidSession()
    return message
  }

  return (
    <AuthContext.Provider value={{
      user: rejected || !active ? undefined : profile.data,
      sessionId: active && !rejected ? sessionId : undefined,
      checking: active && profile.isPending,
      sessionError: active && profile.isError && !rejected && !profile.data,
      retrySession: () => profile.refetch({ throwOnError: true, cancelRefetch: false }),
      signIn,
      signOut,
    }}>
      {children}
    </AuthContext.Provider>
  )
}
