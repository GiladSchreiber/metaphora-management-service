import { useState } from 'react'
import { EditIcon, PlusIcon, TrashIcon } from '../../components/icons'
import { Field, Modal } from '../../components/ui'
import { MonthPicker } from '../../components/workforce'
import { errorMessage } from '../../lib/format'
import { monthsAround, shortDate } from '../../lib/workforce/dates'
import type { HolidayInput, HolidayPeriod, HolidayRate } from '../../lib/workforce/types'
import { useWorkforceStore } from '../../store/workforceStore'

const EMPTY: HolidayInput = { startDate: '', startTime: '', endDate: '', endTime: '', rate: '150' }

/** Keep the export column name to at most five words. */
function limitWords(text: string, max = 5): string {
  const words = text.split(/\s+/).filter(Boolean)
  return words.length <= max ? text : words.slice(0, max).join(' ')
}

function validate(form: HolidayInput): string {
  if (!form.startDate) return 'תאריך התחלה נדרש'
  if (!form.startTime) return 'שעת התחלה נדרשת'
  if (!form.endDate) return 'תאריך סיום נדרש'
  if (!form.endTime) return 'שעת סיום נדרשת'
  const start = new Date(`${form.startDate}T${form.startTime}:00`).getTime()
  const end = new Date(`${form.endDate}T${form.endTime}:00`).getTime()
  if (end <= start) return 'הסיום חייב להיות אחרי ההתחלה'
  return ''
}

/** Holiday periods paid at 150% or 200%. */
export function HolidaysModal({ initialMonth, onClose }: { initialMonth: string; onClose: () => void }) {
  const periods = useWorkforceStore(state => state.holidays)
  const createHoliday = useWorkforceStore(state => state.createHoliday)
  const updateHoliday = useWorkforceStore(state => state.updateHoliday)
  const deleteHoliday = useWorkforceStore(state => state.deleteHoliday)
  const [month, setMonth] = useState(initialMonth)
  const [form, setForm] = useState<HolidayInput | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const monthPeriods = periods.filter(period => period.startDate.startsWith(month) || period.endDate.startsWith(month))

  function close() {
    setForm(null)
    setEditingId(null)
    setError('')
  }

  function startEdit(period: HolidayPeriod) {
    const { id, ...rest } = period
    setForm(rest)
    setEditingId(id)
    setError('')
  }

  function startAdd() {
    setForm({ ...EMPTY, startDate: `${month}-01`, endDate: `${month}-01` })
    setEditingId(null)
    setError('')
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
      return true
    } catch (err) {
      setError(errorMessage(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (!form) return
    const problem = validate(form)
    if (problem) { setError(problem); return }
    const ok = await run(() => editingId ? updateHoliday(editingId, form) : createHoliday(form))
    if (ok) close()
  }

  const patch = (values: Partial<HolidayInput>) => setForm(current => current && { ...current, ...values })

  return (
    <Modal title="שעות חג" onClose={onClose}>
      <div className="field">
        <span>חודש</span>
        <MonthPicker value={month} onChange={value => { setMonth(value); close() }} months={monthsAround(6, 6)} />
      </div>

      {monthPeriods.length > 0 ? (
        <ul className="list holiday-list">
          {monthPeriods.map(period => (
            <li key={period.id} className="holiday-item">
              <span className="holiday-dates">
                <span className="ltr">{shortDate(period.startDate)} {period.startTime}</span>
                {' — '}
                <span className="ltr">{shortDate(period.endDate)} {period.endTime}</span>
                {period.rate === '200' && period.label ? ` · ${period.label}` : ''}
              </span>
              <span className={period.rate === '200' ? 'badge badge-warn' : 'badge'}>{period.rate}%</span>
              <span className="contact-actions">
                <button type="button" className="icon-btn" onClick={() => startEdit(period)} aria-label="עריכה"><EditIcon /></button>
                <button type="button" className="icon-btn" onClick={() => void run(() => deleteHoliday(period.id))} disabled={busy} aria-label="מחיקה"><TrashIcon /></button>
              </span>
            </li>
          ))}
        </ul>
      ) : !form && <p className="empty">אין חגים בחודש הזה.</p>}

      {form ? (
        <div className="form-card holiday-form">
          <h3 className="section-title">{editingId ? 'עריכת חג' : 'הוספת חג'}</h3>
          <div className="field-row">
            <Field label="תאריך התחלה">
              <input type="date" value={form.startDate} onChange={event => patch({ startDate: event.target.value })} />
            </Field>
            <Field label="שעת התחלה">
              <input type="time" value={form.startTime} onChange={event => patch({ startTime: event.target.value })} />
            </Field>
            <Field label="תאריך סיום">
              <input type="date" value={form.endDate} onChange={event => patch({ endDate: event.target.value })} />
            </Field>
            <Field label="שעת סיום">
              <input type="time" value={form.endTime} onChange={event => patch({ endTime: event.target.value })} />
            </Field>
          </div>
          <div className="field">
            <span>תשלום</span>
            <div className="segmented">
              {(['150', '200'] as HolidayRate[]).map(rate => (
                <button
                  key={rate}
                  type="button"
                  className={form.rate === rate ? 'on' : ''}
                  onClick={() => patch({ rate, label: rate === '200' ? form.label : undefined })}
                >
                  {rate}%
                </button>
              ))}
            </div>
          </div>
          {form.rate === '200' && (
            <Field label="שם בדוח השעות">
              <input placeholder="לדוגמה: ראש השנה" value={form.label ?? ''} onChange={event => patch({ label: limitWords(event.target.value) })} />
            </Field>
          )}
          {error && <p className="error">{error}</p>}
          <div className="form-actions">
            <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>שמירה</button>
            <button type="button" className="btn btn-ghost" onClick={close}>ביטול</button>
          </div>
        </div>
      ) : (
        <>
          {error && <p className="error">{error}</p>}
          <button type="button" className="btn" onClick={startAdd}><PlusIcon /> הוספת חג</button>
        </>
      )}
    </Modal>
  )
}
