import { useEffect } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAppStore } from '../store/appStore'
import { useMe } from '../store/authStore'
import { useScheduleStore } from '../store/scheduleStore'
import { useWorkforceStore } from '../store/workforceStore'
import { navItems } from '../lib/workforce/nav'
import { isAdmin } from '../lib/workforce/types'

export function AppShell() {
  const me = useMe()
  const admin = isAdmin(me)
  const refreshAppData = useAppStore(state => state.refresh)
  const appLoading = useAppStore(state => state.loading)
  const appError = useAppStore(state => state.error)
  const loadWorkforce = useWorkforceStore(state => state.load)
  const workforceLoaded = useWorkforceStore(state => state.loaded)
  const workforceError = useWorkforceStore(state => state.error)
  const scheduleError = useScheduleStore(state => state.error)
  const clearScheduleError = useScheduleStore(state => state.clearError)

  useEffect(() => {
    // Cash flow and contacts belong to admins only.
    if (admin) void refreshAppData()
    void loadWorkforce(admin)
  }, [admin, refreshAppData, loadWorkforce])

  const error = appError || workforceError
  const links = navItems(me)

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <h1 className="brand-name">
            <img className="brand-logo" src="/logo.webp" width={438} height={312} alt="מטאפורה" />
          </h1>
        </div>
        <nav className="nav" aria-label="ראשי">
          {links.map(link => (
            <NavLink
              key={link.to}
              to={link.to}
              className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
        <NavLink
          to="/profile"
          className={({ isActive }) => (isActive ? 'nav-user active' : 'nav-user')}
          aria-label="הפרופיל שלי"
          title={me.name}
        >
          {me.name.trim().charAt(0)}
        </NavLink>
      </header>
      <div className="shell-main">
        {error && <p className="banner" role="alert">{error}</p>}
        {scheduleError && (
          <p className="banner" role="alert">
            {scheduleError}{' '}
            <button type="button" className="link-btn" onClick={clearScheduleError}>סגירה</button>
          </p>
        )}
        {(admin && appLoading) || (!workforceLoaded && !workforceError) ? <p className="loading page">טוען…</p> : <Outlet />}
      </div>
    </div>
  )
}
