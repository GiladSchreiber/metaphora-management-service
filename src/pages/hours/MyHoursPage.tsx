import { useMemo, useState } from 'react'
import { ShiftForm } from '../../components/ShiftForm'
import { Modal } from '../../components/ui'
import { MonthPicker, PageHead, ShiftTypeBadge } from '../../components/workforce'
import { shortDate } from '../../lib/workforce/dates'
import { buildTipMap, formatAmount, formatHours, isWithinEditWindow, shabbatTimesFor, shiftPay } from '../../lib/workforce/pay'
import { canReportForOthers, type Shift, type ShiftInput } from '../../lib/workforce/types'
import { useMe } from '../../store/authStore'
import { useWorkforceStore } from '../../store/workforceStore'
import { copyShiftMessage } from './shiftMessage'

export function MyHoursPage() {
  const me = useMe()
  const shifts = useWorkforceStore(state => state.shifts)
  const workers = useWorkforceStore(state => state.workers)
  const shabbatSettings = useWorkforceStore(state => state.shabbatSettings)
  const holidays = useWorkforceStore(state => state.holidays)
  const month = useWorkforceStore(state => state.activeMonth)
  const setMonth = useWorkforceStore(state => state.setActiveMonth)
  const updateShift = useWorkforceStore(state => state.updateShift)
  const [editing, setEditing] = useState<Shift | null>(null)

  const getTimes = useMemo(() => shabbatTimesFor(shabbatSettings), [shabbatSettings])
  // Tips are shared with everyone who overlapped, so the pools use all shifts.
  const tipMap = useMemo(() => buildTipMap(shifts), [shifts])
  const myShifts = useMemo(() => shifts.filter(shift => shift.employeeId === me.id), [shifts, me.id])

  const months = useMemo(
    () => [...new Set(myShifts.map(shift => shift.date.slice(0, 7)))].sort((a, b) => b.localeCompare(a)),
    [myShifts],
  )

  const rows = useMemo(() => myShifts
    .filter(shift => shift.type !== 'nesia' && (!month || shift.date.startsWith(month)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.startTime.localeCompare(a.startTime))
    .map(shift => ({ shift, ...shiftPay(shift, me, tipMap, getTimes, holidays) })),
  [myShifts, month, me, tipMap, getTimes, holidays])

  const total = rows.reduce((sum, row) => sum + row.salary, 0)

  async function saveEdit(input: ShiftInput) {
    if (!editing) return
    const names = workers.filter(worker => worker.status === 'active').map(worker => worker.name)
    const copied = copyShiftMessage(input, me.name, names)
    await updateShift(editing.id, input)
    await copied
    setEditing(null)
  }

  return (
    <main className="page">
      <PageHead title="השעות שלי" lede="השכר מחושב לפי השעות, תוספת שבת וחג ו-70% מחלקכם בטיפ. לחיצה על שורה פותחת את הדיווח.">
        <MonthPicker value={month} onChange={setMonth} months={months} allTime />
      </PageHead>

      {rows.length === 0 ? (
        <p className="empty">לא דווחו משמרות לתקופה זו.</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>תאריך</th>
                <th>סוג</th>
                <th className="num">רגיל</th>
                <th className="num">שבת/חג</th>
                <th className="num">שכר</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ shift, hours, salary, isFlat }) => (
                <tr key={shift.id} className="row-link" onClick={() => setEditing(shift)}>
                  <td>{shortDate(shift.date)}</td>
                  <td><ShiftTypeBadge type={shift.type} /></td>
                  <td className="num">{isFlat ? '—' : formatHours(hours.regular + hours.support)}</td>
                  <td className="num">{isFlat ? '—' : formatHours(hours.shabbat + hours.holiday)}</td>
                  <td className="num">₪{formatAmount(salary)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={4}>סה"כ</td>
                <td className="num">₪{formatAmount(total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {editing && (
        <Modal title="עריכת דיווח" onClose={() => setEditing(null)}>
          {isWithinEditWindow(editing.submittedAt) ? (
            <ShiftForm
              employeeId={me.id}
              initialValues={editing}
              onSubmit={saveEdit}
              submitLabel="שמירת שינויים"
              showDutyShift={canReportForOthers(me)}
              isEdit
            />
          ) : (
            <div className="edit-closed">
              <p className="edit-closed-title">חלון העריכה נסגר</p>
              <p className="muted">אפשר לערוך דיווח עד סוף היום שאחרי השליחה. לתיקון פנו למנהל.</p>
            </div>
          )}
        </Modal>
      )}
    </main>
  )
}
