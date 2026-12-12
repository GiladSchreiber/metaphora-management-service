import { useState, type FormEvent } from 'react'
import { Field } from './ui'
import { Select } from './Select'
import { errorMessage } from '../lib/format'
import { currentTime, shiftDateToday } from '../lib/workforce/dates'
import { SHIFT_TYPE_LABELS } from '../lib/workforce/pay'
import type { ShiftInput, ShiftType } from '../lib/workforce/types'

const BASE_TYPES: ShiftType[] = ['morning', 'afternoon', 'evening', 'manager', 'overlap', 'general', 'taxi', 'cashier']

/** Shift types offered in the form, in display order. */
function shiftTypeOptions(adminMode: boolean, showDutyShift: boolean): ShiftType[] {
  const types = [...BASE_TYPES]
  // אחמ"ש comes right after the three time-of-day shifts.
  if (showDutyShift) types.splice(3, 0, 'support')
  if (adminMode) types.unshift('global')
  return types
}

interface ShiftFormProps {
  employeeId: string
  initialValues?: Partial<ShiftInput>
  onSubmit: (input: ShiftInput) => Promise<void>
  submitLabel?: string
  /** Admins can add a fixed amount (גלובלי). It is first and the default. */
  adminMode?: boolean
  /** Shows the אחמ"ש shift type. */
  showDutyShift?: boolean
  isEdit?: boolean
  /**
   * Lets a shift lead file the register report for the worker who held the shift,
   * so the tips are shared over that worker's hours.
   */
  reportForOptions?: { value: string; label: string }[]
}

interface FormErrors {
  date?: string
  startTime?: string
  endTime?: string
  amount?: string
}

const toText = (value: number | undefined) => (value == null ? '' : String(value))
const toNumber = (value: string) => (value.trim() === '' ? undefined : Number(value))
const toCount = (value: string) => (value.trim() === '' ? undefined : Math.max(0, Math.round(Number(value))))

function MoneyInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <Field label={label}>
      <input type="number" inputMode="decimal" min="0" step="any" placeholder="0" value={value} onChange={event => onChange(event.target.value)} />
    </Field>
  )
}

export function ShiftForm({
  employeeId,
  initialValues,
  onSubmit,
  submitLabel = 'שליחת דיווח',
  adminMode = false,
  showDutyShift = false,
  isEdit = false,
  reportForOptions,
}: ShiftFormProps) {
  const types = shiftTypeOptions(adminMode, showDutyShift)
  // Keep the current type selectable when editing a shift of a type not offered here.
  if (initialValues?.type && !types.includes(initialValues.type)) types.push(initialValues.type)

  const [date, setDate] = useState(initialValues?.date ?? shiftDateToday())
  const [type, setType] = useState<ShiftType>(initialValues?.type ?? (adminMode ? 'global' : 'morning'))
  const [startTime, setStartTime] = useState(initialValues?.startTime ?? '')
  const [endTime, setEndTime] = useState(initialValues?.endTime ?? currentTime())
  const [amount, setAmount] = useState(toText(initialValues?.amount))
  const [revenue, setRevenue] = useState(toText(initialValues?.revenue))
  const [cash, setCash] = useState(toText(initialValues?.cash))
  const [credit, setCredit] = useState(toText(initialValues?.credit))
  // Reports from before the split only have a total tip; it shows as the cash tip.
  const legacyTip = initialValues?.tipsCash == null && initialValues?.tipsCredit == null ? initialValues?.tips : undefined
  const [tipsCash, setTipsCash] = useState(toText(initialValues?.tipsCash ?? legacyTip))
  const [tipsCredit, setTipsCredit] = useState(toText(initialValues?.tipsCredit))
  const [transactions, setTransactions] = useState(toText(initialValues?.transactions))
  const [registerOpen, setRegisterOpen] = useState(
    Boolean(initialValues?.revenue || initialValues?.cash || initialValues?.credit || initialValues?.tips || initialValues?.transactions),
  )
  const [repeatMonthly, setRepeatMonthly] = useState(false)
  const [reportForId, setReportForId] = useState(initialValues?.employeeId ?? employeeId)
  const [showHelp, setShowHelp] = useState(false)
  const [errors, setErrors] = useState<FormErrors>({})
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState('')

  const isFixed = type === 'global' || type === 'taxi'
  const isCashier = type === 'cashier'

  function validate(): boolean {
    const next: FormErrors = {}
    if (!date) next.date = 'תאריך נדרש'
    if (isFixed) {
      if (!amount || Number(amount) <= 0) next.amount = 'סכום נדרש'
    } else if (!isCashier) {
      if (!startTime) next.startTime = 'שעת התחלה נדרשת'
      if (!endTime) next.endTime = 'שעת סיום נדרשת'
      if (startTime && endTime && startTime === endTime) next.endTime = 'שעת הסיום חייבת להיות שונה משעת ההתחלה'
    }
    setErrors(next)
    return Object.keys(next).length === 0
  }

  function registerTips(fixed: boolean): Pick<ShiftInput, 'tips' | 'tipsCash' | 'tipsCredit'> {
    if (fixed) return { tips: undefined, tipsCash: undefined, tipsCredit: undefined }
    const cashTip = toNumber(tipsCash)
    const creditTip = toNumber(tipsCredit)
    const total = cashTip == null && creditTip == null ? undefined : (cashTip ?? 0) + (creditTip ?? 0)
    return { tips: total, tipsCash: cashTip, tipsCredit: creditTip }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !validate()) return
    setSubmitError('')
    setBusy(true)
    try {
      await onSubmit({
        employeeId: reportForOptions ? reportForId : employeeId,
        date,
        type,
        startTime: isFixed || isCashier ? '00:00' : startTime,
        endTime: isFixed || isCashier ? '00:00' : endTime,
        amount: isFixed ? toNumber(amount) : undefined,
        repeatMonthly: type === 'global' && !isEdit ? repeatMonthly : undefined,
        revenue: isFixed ? undefined : toNumber(revenue),
        cash: isFixed ? undefined : toNumber(cash),
        credit: isFixed ? undefined : toNumber(credit),
        ...registerTips(isFixed),
        transactions: isFixed ? undefined : toCount(transactions),
      })
    } catch (err) {
      setSubmitError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const registerFields = (
    <div className="field-row">
      <MoneyInput label="X (סך הכל)" value={revenue} onChange={setRevenue} />
      <MoneyInput label="אשראי" value={credit} onChange={setCredit} />
      <MoneyInput label="מזומן" value={cash} onChange={setCash} />
      <MoneyInput label="טיפ במזומן" value={tipsCash} onChange={setTipsCash} />
      <MoneyInput label="טיפ באשראי" value={tipsCredit} onChange={setTipsCredit} />
      <Field label="מספר עסקאות">
        <input type="number" inputMode="numeric" min="0" step="1" placeholder="0" value={transactions} onChange={event => setTransactions(event.target.value)} />
      </Field>
    </div>
  )

  return (
    <form className="shift-form" onSubmit={submit} noValidate>
      {reportForOptions && reportForOptions.length > 0 && (
        <div className="field">
          <span className="shift-form-label">
            דיווח עבור
            <button type="button" className="help-btn" aria-label="מידע" aria-expanded={showHelp} onClick={() => setShowHelp(value => !value)}>?</button>
          </span>
          {showHelp && <p className="field-hint">בעל המשמרת. שנו רק אם אתם ממלאים פרטי קופה וטיפ עבור עובד אחר.</p>}
          <Select value={reportForId} onChange={setReportForId} options={reportForOptions} ariaLabel="דיווח עבור" />
        </div>
      )}

      <Field label="תאריך">
        <input type="date" value={date} max={shiftDateToday()} onChange={event => setDate(event.target.value)} />
      </Field>
      {errors.date && <p className="field-error">{errors.date}</p>}

      <div className="field">
        <span>סוג משמרת</span>
        <Select
          value={type}
          onChange={value => setType(value as ShiftType)}
          options={types.map(value => ({ value, label: SHIFT_TYPE_LABELS[value] }))}
          ariaLabel="סוג משמרת"
        />
      </div>

      {isFixed && (
        <>
          <Field label="סכום (₪)">
            <input type="number" inputMode="decimal" min="0" step="any" placeholder="0" value={amount} onChange={event => setAmount(event.target.value)} />
          </Field>
          {errors.amount && <p className="field-error">{errors.amount}</p>}
          {!isEdit && type === 'global' && (
            <label className="check-row">
              <input type="checkbox" className="check" checked={repeatMonthly} onChange={event => setRepeatMonthly(event.target.checked)} />
              <span>חזרה כל חודש (12 חודשים)</span>
            </label>
          )}
        </>
      )}

      {isCashier && registerFields}

      {!isFixed && !isCashier && (
        <>
          <div className="field-row">
            <div>
              <Field label="שעת התחלה">
                <input type="time" value={startTime} onChange={event => setStartTime(event.target.value)} />
              </Field>
              {errors.startTime && <p className="field-error">{errors.startTime}</p>}
            </div>
            <div>
              <Field label="שעת סיום">
                <input type="time" value={endTime} onChange={event => setEndTime(event.target.value)} />
              </Field>
              {errors.endTime && <p className="field-error">{errors.endTime}</p>}
            </div>
          </div>
          <div className="register-section">
            <button type="button" className="register-toggle" aria-expanded={registerOpen} onClick={() => setRegisterOpen(open => !open)}>
              <span>נתוני קופה</span>
              <span className={registerOpen ? 'chevron chevron-open' : 'chevron'} aria-hidden="true">‹</span>
            </button>
            {registerOpen && registerFields}
          </div>
        </>
      )}

      {submitError && <p className="error">{submitError}</p>}
      <button type="submit" className="btn btn-primary btn-wide" disabled={busy}>{busy ? 'שומר…' : submitLabel}</button>
    </form>
  )
}
