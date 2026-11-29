import { BarChartOutlined, CalendarOutlined, DownloadOutlined, LineChartOutlined, LogoutOutlined, MenuFoldOutlined, MenuOutlined, TeamOutlined, UserSwitchOutlined } from '@ant-design/icons'
import { Button, Drawer, Spin } from 'antd'
import { Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useStickyHeader } from '../hooks/useStickyHeader'
import { Brand } from './Brand'
import ThemeToggle from './common/ThemeToggle'

const desktop = '(min-width: 992px)'

export function DashboardLayout() {
  const { user, signOut } = useAuth()
  const headerRef = useStickyHeader()
  const [wide, setWide] = useState(() => matchMedia(desktop).matches)
  const [desktopOpen, setDesktopOpen] = useState(true)
  const [mobileOpen, setMobileOpen] = useState(false)
  const expanded = wide ? desktopOpen : mobileOpen

  useEffect(() => {
    const media = matchMedia(desktop)
    const update = () => { setWide(media.matches); setMobileOpen(false) }
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  const closeMenu = () => setMobileOpen(false)
  const nav = <nav aria-label="Dashboard menu" className="dashboard-links">
    <NavLink to="/dashboard" end onClick={closeMenu}><BarChartOutlined aria-hidden="true" /> Overview</NavLink>
    <NavLink to="/dashboard/today" onClick={closeMenu}><CalendarOutlined aria-hidden="true" /> Today’s Games</NavLink>
    <NavLink to="/dashboard/downloads" onClick={closeMenu}><DownloadOutlined aria-hidden="true" /> Downloads</NavLink>
    <NavLink to="/dashboard/teams" onClick={closeMenu}><TeamOutlined aria-hidden="true" /> Team Profiles</NavLink>
    <NavLink to="/dashboard/predictions" onClick={closeMenu}><LineChartOutlined aria-hidden="true" /> Predictions</NavLink>
    {user?.role === 'admin' && <NavLink to="/dashboard/admin/users" onClick={closeMenu}><UserSwitchOutlined aria-hidden="true" /> Manage Users</NavLink>}
  </nav>

  return (
    <div className="dashboard-shell">
      <header className="dashboard-header" ref={headerRef}>
        <Button icon={expanded ? <MenuFoldOutlined /> : <MenuOutlined />} aria-label={expanded ? 'Hide menu' : 'Show menu'} aria-expanded={expanded} aria-controls={expanded ? (wide ? 'desktop-menu' : 'mobile-menu') : undefined} onClick={() => wide ? setDesktopOpen(!desktopOpen) : setMobileOpen(!mobileOpen)} />
        <Brand to="/dashboard" />
        <div className="dashboard-actions"><ThemeToggle /><Button icon={<LogoutOutlined aria-hidden="true" />} onClick={signOut}>Log out</Button></div>
      </header>
      {wide && desktopOpen && <aside id="desktop-menu" className="sidebar"><span className="eyebrow">Football workspace</span>{nav}</aside>}
      <Drawer id="mobile-menu" title="Football workspace" placement="left" size={280} open={!wide && mobileOpen} onClose={closeMenu} styles={{ body: { overscrollBehavior: 'contain' } }}>{nav}</Drawer>
      <main className="dashboard-main">
        <Suspense fallback={<div className="status" role="status"><Spin /> Loading page…</div>}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  )
}
