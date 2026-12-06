import { Link, useLocation } from 'react-router-dom'
import { useMe } from '../../store/authStore'
import { canSchedule, hasRole, isAdmin } from '../../lib/workforce/types'

export function ScheduleTabs() {
  const me = useMe()
  const { pathname, search } = useLocation()
  const week = new URLSearchParams(search).get('week') === 'current' ? 'current' : 'next'
  const scheduler = canSchedule(me)
  const reports = !isAdmin(me) || hasRole(me, 'employee')
  const weekBase = scheduler ? '/schedule/arrange' : '/schedule'

  const tabs = [
    { to: `${weekBase}?week=current`, label: 'שבוע נוכחי', on: pathname === weekBase && week === 'current' },
    { to: `${weekBase}?week=next`, label: 'שבוע הבא', on: pathname === weekBase && week === 'next' },
    ...(scheduler ? [{ to: '/schedule/templates', label: 'הגדרת משמרות', on: pathname === '/schedule/templates' }] : []),
    ...(scheduler ? [{ to: '/schedule?week=next', label: 'הסידור לעובדים', on: pathname === '/schedule' }] : []),
    ...(reports ? [{ to: '/schedule/availability', label: 'הגשת זמינות', on: pathname === '/schedule/availability' }] : []),
  ]

  return (
    <nav className="chips schedule-tabs" aria-label="סידור עבודה">
      {tabs.map(tab => (
        <Link key={tab.label} to={tab.to} className={tab.on ? 'chip chip-on' : 'chip'} aria-current={tab.on ? 'page' : undefined}>
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}
