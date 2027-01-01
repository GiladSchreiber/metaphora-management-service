import { useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { PlusIcon } from '../../components/icons'
import { Select } from '../../components/Select'
import { MonthPicker, PageHead, ShiftTypeBadge } from '../../components/workforce'
import { errorMessage } from '../../lib/format'
import { currentMonth, dateWithDay, monthName, shortDate } from '../../lib/workforce/dates'
import {
  aggregateShifts, buildTipMap, formatAmount, formatHours, isOwner, shabbatTimesFor, shiftPay, type WorkerPay,
} from '../../lib/workforce/pay'
import { buildPayrollTable, downloadCsv, toCsv } from '../../lib/workforce/payrollExport'
import { isWorker, type Shift } from '../../lib/workforce/types'
import { useWorkforceStore } from '../../store/workforceStore'
import { HolidaysModal } from './HolidaysModal'
import { ShabbatModal } from './ShabbatModal'

type View = 'worker' | 'date'

/** Entries that are not shifts of their own in the by-date view. */
const NOT_IN_DATE_VIEW = new Set<Shift['type']>(['cashier', 'nesia', 'global'])

export function HoursPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const workers = useWorkforceStore(state => state.workers)
  const shifts = useWorkforceStore(state => state.shifts)
  const shabbatSettings = useWorkforceStore(state => state.shabbatSettings)
  const holidays = useWorkforceStore(state => state.holidays)
  const month = useWorkforceStore(state => state.activeMonth)
  const setActiveMonth = useWorkforceStore(state => state.setActiveMonth)

  const view: View = params.get('view') === 'date' ? 'date' : 'worker'
  const selectedId = params.get('worker') ?? ''
  const modal = params.get('modal')

  function setParam(key: string, value: string | null, extra?: (next: URLSearchParams) => void) {
    setParams(current => {
      const next = new URLSearchParams(current)
      if (value) next.set(key, value)
      else next.delete(key)
      extra?.(next)
      return next
    }, { replace: true })
  }

  const getTimes = useMemo(() => shabbatTimesFor(shabbatSettings), [shabbatSettings])
  // All shifts, so tip pools that cross midnight or a month boundary stay whole.
  const tipMap = useMemo(() => buildTipMap(shifts), [shifts])
  const activeWorkers = useMemo(
    () => workers
      .filter(worker => worker.status === 'active' && isWorker(worker.roles))
      .sort((a, b) => a.name.localeCompare(b.name, 'he')),
    [workers],
  )
  const workerById = useMemo(() => new Map(workers.map(worker => [worker.id, worker])), [workers])
  const monthShifts = useMemo(() => shifts.filter(shift => !month || shift.date.startsWith(month)), [shifts, month])

  const summary = useMemo((): WorkerPay[] => activeWorkers.map(worker =>
    aggregateShifts(monthShifts.filter(shift => shift.employeeId === worker.id), worker, tipMap, getTimes, holidays)),
  [activeWorkers, monthShifts, tipMap, getTimes, holidays])

  const selected = selectedId ? workerById.get(selectedId) : undefined
  const selectedIndex = summary.findIndex(item => item.worker.id === selectedId)

  function exportCsv() {
    const title = month ? monthName(month) : 'כל הזמן'
    const table = buildPayrollTable({ title, pay: summary, shifts: monthShifts, holidays, getTimes })
    downloadCsv(`שעות_${month || 'כל'}.csv`, toCsv(table))
  }

  const settingsMonth = month || currentMonth()

  return (
    <main className="page">
      <PageHead title="שעות ושכר">
        {selected ? (
          <button type="button" className="btn" onClick={() => navigate(`/hours/new?worker=${selected.id}`)}>
            <PlusIcon /> רשומה
          </button>
        ) : (
          <button type="button" className="btn" onClick={exportCsv}>הורדה לאקסל</button>
        )}
      </PageHead>

      <div className="toolbar hours-toolbar">
        <div className="segmented">
          <button type="button" className={view === 'worker' ? 'on' : ''} onClick={() => setParam('view', null, next => next.delete('worker'))}>לפי עובד</button>
          <button type="button" className={view === 'date' ? 'on' : ''} onClick={() => setParam('view', 'date', next => next.delete('worker'))}>לפי תאריך</button>
        </div>
        <div className="filters">
          <MonthPicker value={month} onChange={value => { setActiveMonth(value); setParam('worker', null) }} allTime />
          {view === 'worker' && (
            <div className="worker-picker">
              <Select
                value={selectedId}
                onChange={value => setParam('worker', value || null)}
                options={[{ value: '', label: 'כל העובדים' }, ...activeWorkers.map(worker => ({ value: worker.id, label: worker.name }))]}
                ariaLabel="עובד"
              />
              {selectedId && (
                <>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={selectedIndex <= 0}
                    onClick={() => setParam('worker', summary[selectedIndex - 1].worker.id)}
                    aria-label="העובד הקודם"
                  >›</button>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={selectedIndex === -1 || selectedIndex >= summary.length - 1}
                    onClick={() => setParam('worker', summary[selectedIndex + 1].worker.id)}
                    aria-label="העובד הבא"
                  >‹</button>
                </>
              )}
            </div>
          )}
        </div>
        <div className="row-actions">
          <button type="button" className="btn btn-ghost" onClick={() => setParam('modal', 'shabbat')}>שעות שבת</button>
          <button type="button" className="btn btn-ghost" onClick={() => setParam('modal', 'holidays')}>שעות חג</button>
        </div>
      </div>

      {view === 'date' ? (
        <ByDate
          shifts={monthShifts}
          render={dayShifts => dayShifts.map(shift => ({
            shift,
            name: workerById.get(shift.employeeId)?.name ?? '?',
            ...shiftPay(shift, workerById.get(shift.employeeId), tipMap, getTimes, holidays),
          }))}
          onOpen={id => navigate(`/hours/${id}`)}
        />
      ) : selected ? (
        <WorkerDetail
          key={`${selected.id}-${month}`}
          pay={aggregateShifts(monthShifts.filter(shift => shift.employeeId === selected.id), selected, tipMap, getTimes, holidays)}
          rows={monthShifts
            .filter(shift => shift.employeeId === selected.id && shift.type !== 'nesia')
            .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
            .map(shift => ({ shift, ...shiftPay(shift, selected, tipMap, getTimes, holidays) }))}
          month={month}
          onOpen={id => navigate(`/hours/${id}`)}
        />
      ) : summary.every(item => item.shiftCount === 0 && item.salary === 0) ? (
        <p className="empty">לא דווחו משמרות בתקופה זו.</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>עובד</th>
                <th className="num">שע׳ רגיל</th>
                <th className="num">שע׳ שבת/חג</th>
                <th className="num">שכר</th>
              </tr>
            </thead>
            <tbody>
              {summary.map(item => (
                <tr key={item.worker.id} className="row-link" onClick={() => setParam('worker', item.worker.id)}>
                  <td className="name-cell">{item.worker.name}</td>
                  <td className="num">{formatHours(item.regular + item.support)}</td>
                  <td className="num">{formatHours(item.shabbat + item.holiday)}</td>
                  <td className="num">{item.salary > 0 ? `₪${formatAmount(item.salary)}` : '—'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>סה"כ</td>
                <td className="num">₪{formatAmount(summary.reduce((sum, item) => sum + item.salary, 0))}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {modal === 'shabbat' && <ShabbatModal initialMonth={settingsMonth} onClose={() => setParam('modal', null)} />}
      {modal === 'holidays' && <HolidaysModal initialMonth={settingsMonth} onClose={() => setParam('modal', null)} />}
    </main>
  )
}

interface PayRow {
  shift: Shift
  hours: { regular: number; support: number; shabbat: number; holiday: number }
  salary: number
  isFlat: boolean
  /** An owner's hours: shown, not paid. */
  ownerHours: boolean
}

function WorkerDetail({ pay, rows, month, onOpen }: {
  pay: WorkerPay
  rows: PayRow[]
  month: string
  onOpen: (id: string) => void
}) {
  const setTravel = useWorkforceStore(state => state.setTravel)
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  async function commit() {
    setEditing(false)
    const amount = Number(value)
    if (value.trim() === '' || !Number.isFinite(amount) || amount < 0 || amount === Math.round(pay.nesia)) return
    setError('')
    try {
      await setTravel(pay.worker.id, month, amount)
    } catch (err) {
      setError(`שמירת הנסיעות נכשלה. ${errorMessage(err)}`)
    }
  }

  return (
    <>
      {error && <p className="error">{error}</p>}
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>תאריך</th>
              <th>סוג</th>
              <th className="num">שע׳ רגיל</th>
              <th className="num">שע׳ שבת/חג</th>
              <th className="num">שכר</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={5} className="muted">אין משמרות בתקופה זו</td></tr>
            )}
            {rows.map(({ shift, hours, salary, isFlat, ownerHours }) => (
              <tr key={shift.id} className="row-link" onClick={() => onOpen(shift.id)}>
                <td>{shortDate(shift.date)}</td>
                <td><ShiftTypeBadge type={shift.type} /></td>
                <td className="num">{isFlat ? '—' : formatHours(hours.regular + hours.support)}</td>
                <td className="num">{isFlat ? '—' : formatHours(hours.shabbat + hours.holiday)}</td>
                <td className="num">{ownerHours ? '—' : `₪${formatAmount(salary)}`}</td>
              </tr>
            ))}
            {/* An owner gets no automatic travel; show the row only if an amount was set. */}
            {pay.shiftCount > 0 && (!isOwner(pay.worker) || pay.nesia > 0) && (
              <tr
                className={month ? 'row-link travel-row' : 'travel-row'}
                title={month ? 'לחיצה לעריכה' : 'בחרו חודש כדי לערוך נסיעות'}
                onClick={() => {
                  if (!month || editing) return
                  setValue(String(Math.round(pay.nesia)))
                  setEditing(true)
                  setTimeout(() => inputRef.current?.select(), 0)
                }}
              >
                <td>—</td>
                <td><ShiftTypeBadge type="nesia" /></td>
                <td className="num">—</td>
                <td className="num">—</td>
                <td className="num">
                  {editing ? (
                    <input
                      ref={inputRef}
                      className="travel-input"
                      type="number"
                      inputMode="decimal"
                      min="0"
                      value={value}
                      aria-label="נסיעות לחודש"
                      onClick={event => event.stopPropagation()}
                      onChange={event => setValue(event.target.value)}
                      onBlur={() => void commit()}
                      onKeyDown={event => {
                        if (event.key === 'Enter') event.currentTarget.blur()
                        if (event.key === 'Escape') setEditing(false)
                      }}
                    />
                  ) : `₪${formatAmount(pay.nesia)}`}
                </td>
              </tr>
            )}
          </tbody>
          {(rows.length > 0 || pay.salary > 0) && (
            <tfoot>
              <tr>
                <td colSpan={4}>סה"כ</td>
                <td className="num">₪{formatAmount(pay.salary)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </>
  )
}

function ByDate({ shifts, render, onOpen }: {
  shifts: Shift[]
  render: (dayShifts: Shift[]) => (PayRow & { name: string })[]
  onOpen: (id: string) => void
}) {
  const days = useMemo(() => {
    const grouped = new Map<string, Shift[]>()
    for (const shift of shifts) {
      if (NOT_IN_DATE_VIEW.has(shift.type)) continue
      grouped.set(shift.date, [...(grouped.get(shift.date) ?? []), shift])
    }
    return [...grouped.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, dayShifts]) => [date, [...dayShifts].sort((a, b) => a.startTime.localeCompare(b.startTime))] as const)
  }, [shifts])

  if (days.length === 0) return <p className="empty">לא דווחו משמרות בתקופה זו.</p>

  return (
    <div className="hours-days">
      {days.map(([date, dayShifts]) => {
        const rows = render(dayShifts)
        return (
          <section key={date} className="hours-day">
            <h3 className="hours-day-title">{dateWithDay(date)}</h3>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>סוג</th>
                    <th>עובד</th>
                    <th className="num">שע׳ רגיל</th>
                    <th className="num">שע׳ שבת/חג</th>
                    <th className="num">שכר</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ shift, name, hours, salary, isFlat, ownerHours }) => (
                    <tr key={shift.id} className="row-link" onClick={() => onOpen(shift.id)}>
                      <td><ShiftTypeBadge type={shift.type} /></td>
                      <td className="name-cell">{name}</td>
                      <td className="num">{isFlat ? '—' : formatHours(hours.regular + hours.support)}</td>
                      <td className="num">{isFlat ? '—' : formatHours(hours.shabbat + hours.holiday)}</td>
                      <td className="num">{ownerHours ? '—' : `₪${formatAmount(salary)}`}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={4}>סה"כ יום</td>
                    <td className="num">₪{formatAmount(rows.reduce((sum, row) => sum + row.salary, 0))}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
        )
      })}
    </div>
  )
}
