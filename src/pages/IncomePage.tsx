import { useMemo } from 'react'
import { MonthPicker, PageHead } from '../components/workforce'
import { shortDate } from '../lib/workforce/dates'
import { averagePerTransaction, dailyIncome, formatAmount, formatAverage, tipsByDate } from '../lib/workforce/pay'
import { useWorkforceStore } from '../store/workforceStore'

export function IncomePage() {
  const shifts = useWorkforceStore(state => state.shifts)
  const workers = useWorkforceStore(state => state.workers)
  const month = useWorkforceStore(state => state.activeMonth)
  const setMonth = useWorkforceStore(state => state.setActiveMonth)

  const rows = useMemo(() => dailyIncome(shifts, month), [shifts, month])
  const tips = useMemo(() => tipsByDate(shifts), [shifts])
  const names = useMemo(() => new Map(workers.map(worker => [worker.id, worker.name])), [workers])

  const totals = useMemo(() => ({
    revenue: rows.reduce((sum, shift) => sum + (shift.revenue ?? 0), 0),
    credit: rows.reduce((sum, shift) => sum + (shift.credit ?? 0), 0),
    cash: rows.reduce((sum, shift) => sum + (shift.cash ?? 0), 0),
    tips: rows.reduce((sum, shift) => sum + (tips.get(shift.date) ?? 0), 0),
    transactions: rows.reduce((sum, shift) => sum + (shift.transactions ?? 0), 0),
    countedRevenue: rows.reduce((sum, shift) => sum + (shift.transactions ? shift.revenue ?? 0 : 0), 0),
  }), [rows, tips])
  const totalAverage = averagePerTransaction(totals.countedRevenue, totals.transactions)
  const average = (value: number | null) => (value == null ? '—' : `₪${formatAverage(value)}`)

  const firstName = (id: string) => (names.get(id) ?? '').trim().split(/\s+/)[0] || '—'

  return (
    <main className="page">
      <PageHead title="הכנסות" lede="לכל יום, הדיווח האחרון עם נתוני קופה. הטיפ הוא סך הטיפים שדווחו באותו יום.">
        <MonthPicker value={month} onChange={setMonth} allTime />
      </PageHead>

      {rows.length === 0 ? (
        <p className="empty">אין נתוני הכנסה לתקופה הזו.</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>תאריך</th>
                <th>עובד</th>
                <th className="num">X</th>
                <th className="num">אשראי</th>
                <th className="num">מזומן</th>
                <th className="num">טיפ</th>
                <th className="num">עסקאות</th>
                <th className="num">ממוצע לעסקה</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(shift => (
                <tr key={shift.id}>
                  <td>{shortDate(shift.date)}</td>
                  <td className="name-cell">{firstName(shift.employeeId)}</td>
                  <td className="num">₪{formatAmount(shift.revenue ?? 0)}</td>
                  <td className="num">₪{formatAmount(shift.credit ?? 0)}</td>
                  <td className="num">₪{formatAmount(shift.cash ?? 0)}</td>
                  <td className="num">₪{formatAmount(tips.get(shift.date) ?? 0)}</td>
                  <td className="num">{shift.transactions ?? '—'}</td>
                  <td className="num">{average(averagePerTransaction(shift.revenue, shift.transactions))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}>סה"כ</td>
                <td className="num">₪{formatAmount(totals.revenue)}</td>
                <td className="num">₪{formatAmount(totals.credit)}</td>
                <td className="num">₪{formatAmount(totals.cash)}</td>
                <td className="num">₪{formatAmount(totals.tips)}</td>
                <td className="num">{totals.transactions || '—'}</td>
                <td className="num">{average(totalAverage)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </main>
  )
}
