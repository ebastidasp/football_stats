import { useEffect } from 'react'
import { ApiError } from '../services/http'
import { useAuth } from './useAuth'

export function useSignOutOnUnauthorized(...errors: unknown[]) {
  const { signOut } = useAuth()
  const unauthorized = errors.some((error) => error instanceof ApiError && error.status === 401)
  useEffect(() => {
    if (unauthorized) signOut()
  }, [unauthorized, signOut])
}
