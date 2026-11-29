import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import { lazy, Suspense } from 'react'
import { Navigate, NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useStickyHeader } from '../hooks/useStickyHeader'
import { Brand } from '../components/Brand'
import { DashboardLayout } from '../components/DashboardLayout'
import { About } from '../pages/About'
import { Home } from '../pages/Home'
import ThemeToggle from '../components/common/ThemeToggle'
import { Notice } from '../components/common/Notice'

const AuthPage = lazy(() => import('../pages/AuthPage'))
const Dashboard = lazy(() => import('../pages/Dashboard'))
const Downloads = lazy(() => import('../pages/Downloads'))
const TodayGames = lazy(() => import('../pages/TodayGames'))
const AdminUsers = lazy(() => import('../pages/AdminUsers'))
const LeagueMatchups = lazy(() => import('../pages/LeagueMatchups'))
const MatchDetails = lazy(() => import('../pages/MatchDetails'))
const TeamProfiles = lazy(() => import('../pages/TeamProfiles'))
const Predictions = lazy(() => import('../pages/Predictions'))
const dashboardPaths = new Set(['/dashboard', '/dashboard/downloads', '/dashboard/today', '/dashboard/teams', '/dashboard/predictions', '/dashboard/admin/users'])

function SessionGate({ guest = false }: { guest?: boolean }) {
  const { user, checking, sessionError, retrySession, signOut, sessionId } = useAuth()
  const location = useLocation()
  if (checking) return <div className="status" role="status"><CircularProgress size={20} aria-hidden="true" /> Checking your session…</div>
  if (sessionError) return (
    <div className="status">
      <Notice severity="error" title="Could not verify your session." />
      <Button onClick={retrySession}>Try again</Button>
      <Button onClick={signOut}>Clear session</Button>
    </div>
  )
  if (guest && user) {
    const from = location.state?.from
    const next = typeof from?.pathname === 'string' && (dashboardPaths.has(from.pathname) || /^\/dashboard\/(?:leagues\/[0-9]+|matches\/[^/]+)\/?$/.test(from.pathname))
      ? { pathname: from.pathname, search: typeof from.search === 'string' ? from.search : '', hash: typeof from.hash === 'string' ? from.hash : '' }
      : '/dashboard'
    return <Navigate to={next} replace />
  }
  if (!guest && !user) return <Navigate to="/login" replace state={{ from: location }} />
  return <Outlet key={guest ? undefined : sessionId} />
}

function AdminGate() {
  const { user } = useAuth()
  return user?.role === 'admin' ? <Outlet /> : <>
    <h1>Access denied</h1>
    <Notice severity="error" title="Only administrators can manage user access." />
    <NavLink to="/dashboard">Back to Overview</NavLink>
  </>
}

function PublicLayout() {
  const headerRef = useStickyHeader()
  return (
    <div className="public-shell">
      <header className="site-header" ref={headerRef}>
        <div className="wrap header-inner">
          <Brand />
          <nav aria-label="Main navigation" className="public-nav">
            <Button component={NavLink} variant="text" to="/" end>Home</Button>
            <Button component={NavLink} variant="text" to="/about">About</Button>
          </nav>
          <div className="header-actions">
            <ThemeToggle />
            <Button component={NavLink} variant="text" to="/login">Log in</Button>
            <Button component={NavLink} variant="contained" to="/signup" sx={{ borderRadius: '999px' }}>Sign up</Button>
          </div>
        </div>
      </header>
      <main className="wrap public-main"><Outlet /></main>
      <footer className="site-footer"><div className="wrap footer-inner"><span>◈ Football Stats</span><span>A home for league data worldwide.</span></div></footer>
    </div>
  )
}

export function AppRoutes() {
  return (
    <Suspense fallback={<div className="status" role="status"><CircularProgress size={20} aria-hidden="true" /> Loading page…</div>}>
      <Routes>
        <Route element={<SessionGate guest />}>
          <Route element={<PublicLayout />}>
            <Route index element={<Home />} />
            <Route path="about" element={<About />} />
            <Route path="login" element={<AuthPage key="login" mode="login" />} />
            <Route path="signup" element={<AuthPage key="signup" mode="signup" />} />
          </Route>
        </Route>
        <Route element={<SessionGate />}>
          <Route path="dashboard" element={<DashboardLayout />}>
            <Route index element={<Dashboard />} />
            <Route path="downloads" element={<Downloads />} />
            <Route path="today" element={<TodayGames />} />
            <Route path="leagues/:leagueId" element={<LeagueMatchups />} />
            <Route path="matches/:matchId" element={<MatchDetails />} />
            <Route path="teams" element={<TeamProfiles />} />
            <Route path="predictions" element={<Predictions />} />
            <Route element={<AdminGate />}>
              <Route path="admin/users" element={<AdminUsers />} />
            </Route>
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  )
}
