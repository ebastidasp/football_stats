import { Fragment, type ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import type { User } from '../schemas/auth'

type ProtectedRouteProps = {
  element: ReactNode
  roles?: readonly User['role'][]
}

// Render under the session boundary, once verification has settled.
export function ProtectedRoute({ element, roles }: ProtectedRouteProps) {
  const { user, sessionId } = useAuth()
  const location = useLocation()

  if (!user) return <Navigate to="/login" replace state={{ from: location }} />
  if (roles && !roles.includes(user.role)) return <Navigate to="/dashboard" replace />

  return <Fragment key={sessionId}>{element}</Fragment>
}
