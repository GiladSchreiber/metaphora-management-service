import { canSchedule, hasRole, isAdmin, type Worker } from './types'

interface NavItem {
  to: string
  label: string
}

/** Main menu by position. Admins see everything; workers see their own pages. */
export function navItems(worker: Worker): NavItem[] {
  const schedule = { to: canSchedule(worker) ? '/schedule/arrange' : '/schedule', label: 'סידור' }
  if (isAdmin(worker)) {
    return [
      { to: '/overview', label: 'סקירה' },
      { to: '/team', label: 'צוות' },
      { to: '/hours', label: 'שעות' },
      { to: '/income', label: 'הכנסות' },
      schedule,
      { to: '/cashflow', label: 'תזרים' },
      { to: '/contacts', label: 'אנשי קשר' },
      ...(hasRole(worker, 'employee') ? [{ to: '/report', label: 'דיווח' }] : []),
    ]
  }
  return [
    { to: '/report', label: 'דיווח' },
    { to: '/my-hours', label: 'השעות שלי' },
    schedule,
    { to: '/documents', label: 'מסמכים' },
  ]
}

export function homePath(worker: Worker): string {
  return navItems(worker)[0].to
}
