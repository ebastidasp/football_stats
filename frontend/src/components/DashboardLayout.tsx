import BarChart from '@mui/icons-material/BarChart'
import CalendarToday from '@mui/icons-material/CalendarToday'
import Close from '@mui/icons-material/Close'
import Download from '@mui/icons-material/Download'
import Groups from '@mui/icons-material/Groups'
import Logout from '@mui/icons-material/Logout'
import ManageAccounts from '@mui/icons-material/ManageAccounts'
import Menu from '@mui/icons-material/Menu'
import MenuOpen from '@mui/icons-material/MenuOpen'
import ShowChart from '@mui/icons-material/ShowChart'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import Drawer from '@mui/material/Drawer'
import IconButton from '@mui/material/IconButton'
import List from '@mui/material/List'
import ListItemButton from '@mui/material/ListItemButton'
import { useTheme } from '@mui/material/styles'
import { Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useStickyHeader } from '../hooks/useStickyHeader'
import { Brand } from './Brand'
import ThemeToggle from './common/ThemeToggle'

const links = [
  { to: '/dashboard', label: 'Overview', icon: BarChart, end: true },
  { to: '/dashboard/today', label: 'Today’s Games', icon: CalendarToday },
  { to: '/dashboard/downloads', label: 'Downloads', icon: Download },
  { to: '/dashboard/teams', label: 'Team Profiles', icon: Groups },
  { to: '/dashboard/predictions', label: 'Predictions', icon: ShowChart },
  { to: '/dashboard/admin/users', label: 'Manage Users', icon: ManageAccounts, adminOnly: true },
]

export function DashboardLayout() {
  const { user, signOut } = useAuth()
  const headerRef = useStickyHeader()
  const desktop = useTheme().breakpoints.up('lg').replace('@media ', '')
  const [wide, setWide] = useState(() => matchMedia(desktop).matches)
  const [desktopOpen, setDesktopOpen] = useState(true)
  const [mobileOpen, setMobileOpen] = useState(false)
  const expanded = wide ? desktopOpen : mobileOpen

  useEffect(() => {
    const media = matchMedia(desktop)
    const update = () => { setWide(media.matches); setMobileOpen(false) }
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [desktop])

  const closeMenu = () => setMobileOpen(false)
  const nav = <List component="nav" aria-label="Dashboard menu" disablePadding
    sx={{ display: 'grid', gap: 0.5, ...(wide ? {} : { overflowY: 'auto', overscrollBehavior: 'contain', p: 1.5 }) }}>
    {links.filter(({ adminOnly }) => !adminOnly || user?.role === 'admin').map(({ to, label, icon: Icon, end }) =>
      <ListItemButton key={to} component={NavLink} to={to} end={end} onClick={closeMenu} sx={{
        gap: 1, borderRadius: 1, color: 'text.primary', textDecoration: 'none',
        '&.active': { bgcolor: 'primary.main', color: 'primary.contrastText', fontWeight: 700 },
        '&.active:hover': { bgcolor: 'primary.main' },
      }}><Icon fontSize="small" /> {label}</ListItemButton>)}
  </List>

  return (
    <div className="dashboard-shell">
      <header className="dashboard-header" ref={headerRef}>
        <IconButton aria-label={expanded ? 'Hide menu' : 'Show menu'} aria-expanded={expanded}
          aria-haspopup={wide ? undefined : 'dialog'} aria-controls={expanded ? (wide ? 'desktop-menu' : 'mobile-menu') : undefined}
          onClick={() => wide ? setDesktopOpen(!desktopOpen) : setMobileOpen(!mobileOpen)}>
          {expanded ? <MenuOpen /> : <Menu />}
        </IconButton>
        <Brand to="/dashboard" />
        <div className="dashboard-actions"><ThemeToggle /><Button size="small" startIcon={<Logout fontSize="small" />} onClick={signOut}>Log out</Button></div>
      </header>
      {wide && desktopOpen && <aside id="desktop-menu" className="sidebar"><span className="eyebrow">Football workspace</span>{nav}</aside>}
      <Drawer anchor="left" open={!wide && mobileOpen} onClose={closeMenu}
        slotProps={{ paper: { id: 'mobile-menu', role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'workspace-label', sx: { width: 'min(280px, 100vw)' } } }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', px: 2, py: 1, borderBottom: 1, borderColor: 'divider' }}>
          <span id="workspace-label" className="eyebrow">Football workspace</span>
          <IconButton aria-label="Close menu" onClick={closeMenu}><Close /></IconButton>
        </Box>
        {nav}
      </Drawer>
      <main className="dashboard-main">
        <Suspense fallback={<div className="status" role="status"><CircularProgress size={20} aria-hidden="true" /> Loading page…</div>}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  )
}
