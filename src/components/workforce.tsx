import { useState, type ReactNode } from 'react'
import { Select } from './Select'
import { Modal } from './ui'
import { monthName, recentMonths } from '../lib/workforce/dates'
import { isFlatShift, SHIFT_TYPE_LABELS } from '../lib/workforce/pay'
import { ROLE_LABELS, ROLE_ORDER, type Role, type ShiftType } from '../lib/workforce/types'
import { errorMessage } from '../lib/format'

/** Month filter. Pass `months` to limit the choices; `allTime` adds "כל הזמן" ('' value). */
export function MonthPicker({
  value,
  onChange,
  months = recentMonths(24),
  allTime = false,
}: {
  value: string
  onChange: (month: string) => void
  months?: string[]
  allTime?: boolean
}) {
  const options = [
    ...(allTime ? [{ value: '', label: 'כל הזמן' }] : []),
    ...months.map(month => ({ value: month, label: monthName(month) })),
  ]
  if (value && !months.includes(value)) options.push({ value, label: monthName(value) })
  return <Select value={value} onChange={onChange} options={options} ariaLabel="חודש" />
}

export function RoleBadges({ roles }: { roles: Role[] }) {
  const sorted = ROLE_ORDER.filter(role => roles.includes(role))
  return (
    <span className="role-badges">
      {sorted.map(role => (
        <span key={role} className={`role-badge role-${role}`}>{ROLE_LABELS[role]}</span>
      ))}
    </span>
  )
}

export function ShiftTypeBadge({ type }: { type: ShiftType }) {
  return <span className={isFlatShift(type) ? 'shift-type shift-type-flat' : 'shift-type'}>{SHIFT_TYPE_LABELS[type]}</span>
}

/** Ask before a destructive action. Shows the error if the action fails. */
export function ConfirmModal({
  title,
  message,
  confirmLabel = 'מחיקה',
  onConfirm,
  onClose,
}: {
  title: string
  message?: ReactNode
  confirmLabel?: string
  onConfirm: () => Promise<void> | void
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function confirm() {
    setBusy(true)
    setError('')
    try {
      await onConfirm()
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      {message && <p>{message}</p>}
      {error && <p className="error">{error}</p>}
      <div className="form-actions">
        <button type="button" className="btn btn-danger" onClick={confirm} disabled={busy}>{confirmLabel}</button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>ביטול</button>
      </div>
    </Modal>
  )
}

export function PageHead({ title, lede, children }: { title: string; lede?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h2 className="page-title">{title}</h2>
        {lede && <p className="lede">{lede}</p>}
      </div>
      {children && <div className="page-tools">{children}</div>}
    </div>
  )
}
