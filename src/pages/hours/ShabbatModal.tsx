import { useState, type FormEvent } from 'react'
import { Field, Modal } from '../../components/ui'
import { MonthPicker } from '../../components/workforce'
import { errorMessage } from '../../lib/format'
import { monthsAround } from '../../lib/workforce/dates'
import { PAY_RULES } from '../../lib/workforce/pay'
import { useWorkforceStore } from '../../store/workforceStore'

/** Shabbat hours per month. A month without a setting uses the latest earlier one. */
export function ShabbatModal({ initialMonth, onClose }: { initialMonth: string; onClose: () => void }) {
  const settings = useWorkforceStore(state => state.shabbatSettings)
  const save = useWorkforceStore(state => state.saveShabbatSetting)
  // Show the hours that actually apply to the chosen month.
  const effective = (value: string) => settings
    .filter(item => item.month <= value)
    .sort((a, b) => b.month.localeCompare(a.month))[0]
  const [month, setMonth] = useState(initialMonth)
  const [fridayStart, setFridayStart] = useState<string>(effective(initialMonth)?.fridayStart ?? PAY_RULES.defaultFridayStart)
  const [saturdayEnd, setSaturdayEnd] = useState<string>(effective(initialMonth)?.saturdayEnd ?? PAY_RULES.defaultSaturdayEnd)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function chooseMonth(value: string) {
    setMonth(value)
    setFridayStart(effective(value)?.fridayStart ?? PAY_RULES.defaultFridayStart)
    setSaturdayEnd(effective(value)?.saturdayEnd ?? PAY_RULES.defaultSaturdayEnd)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!fridayStart || !saturdayEnd) { setError('יש למלא את שתי השעות'); return }
    setBusy(true)
    setError('')
    try {
      await save({ month, fridayStart, saturdayEnd })
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <Modal title="שעות שבת" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="field">
          <span>חודש</span>
          <MonthPicker value={month} onChange={chooseMonth} months={monthsAround(6, 6)} />
        </div>
        <div className="field-row">
          <Field label="שישי — כניסת שבת">
            <input type="time" value={fridayStart} onChange={event => setFridayStart(event.target.value)} />
          </Field>
          <Field label="שבת — צאת שבת">
            <input type="time" value={saturdayEnd} onChange={event => setSaturdayEnd(event.target.value)} />
          </Field>
        </div>
        <p className="field-hint">השעות חלות גם על החודשים הבאים, עד שמגדירים חודש אחר.</p>
        {error && <p className="error">{error}</p>}
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>שמירה</button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>ביטול</button>
        </div>
      </form>
    </Modal>
  )
}
