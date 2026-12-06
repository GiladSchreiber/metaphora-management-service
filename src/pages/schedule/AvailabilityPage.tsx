import { useEffect, useMemo, useState } from 'react'
import { Field } from '../../components/ui'
import { PageHead } from '../../components/workforce'
import { errorMessage } from '../../lib/format'
import { getEffectiveSlotsForWeek, getNextWeekStart, getWeekTitle, weekDayDate } from '../../lib/workforce/scheduling'
import { DAY_NAMES, SLOT_GROUP_LABELS } from '../../lib/workforce/types'
import type { AvailabilitySubmission, WeekSlot } from '../../lib/workforce/types'
import { useMe } from '../../store/authStore'
import { useScheduleStore } from '../../store/scheduleStore'
import { ScheduleTabs } from './ScheduleTabs'

interface Draft {
  isVacation: boolean
  selected: string[]
  blocked: number[]
  notes: string
}

function draftFrom(submission: AvailabilitySubmission | undefined): Draft {
  return {
    isVacation: submission?.isVacation ?? false,
    selected: submission?.selectedSlotIds ?? [],
    blocked: submission?.blockedDays ?? [],
    notes: submission?.notes ?? '',
  }
}

function DaySection({ dow, slots, draft, weekStart, onChange }: {
  dow: number
  slots: WeekSlot[]
  draft: Draft
  weekStart: string
  onChange: (draft: Draft) => void
}) {
  const ids = slots.map(slot => slot.id)
  const blocked = draft.blocked.includes(dow)
  const allSelected = !blocked && ids.every(id => draft.selected.includes(id))

  function toggleAll() {
    const selected = allSelected
      ? draft.selected.filter(id => !ids.includes(id))
      : [...new Set([...draft.selected, ...ids])]
    onChange({ ...draft, selected, blocked: draft.blocked.filter(day => day !== dow) })
  }

  function toggleBlocked() {
    if (blocked) onChange({ ...draft, blocked: draft.blocked.filter(day => day !== dow) })
    else onChange({ ...draft, blocked: [...draft.blocked, dow], selected: draft.selected.filter(id => !ids.includes(id)) })
  }

  function toggleSlot(id: string) {
    const selected = draft.selected.includes(id) ? draft.selected.filter(item => item !== id) : [...draft.selected, id]
    onChange({ ...draft, selected })
  }

  return (
    <section className={blocked ? 'avail-day avail-day-blocked' : 'avail-day'}>
      <div className="group-head">
        <h3>{DAY_NAMES[dow]} <span className="muted">{weekDayDate(weekStart, dow)}</span></h3>
        <div className="row-actions">
          <button type="button" className={allSelected ? 'chip chip-on' : 'chip'} aria-pressed={allSelected} onClick={toggleAll}>✓ כל היום</button>
          <button type="button" className={blocked ? 'chip avail-blocked-on' : 'chip'} aria-pressed={blocked} onClick={toggleBlocked}>✕ לא פנוי</button>
        </div>
      </div>
      {!blocked && (
        <div className="avail-slots">
          {slots.map(slot => {
            const on = draft.selected.includes(slot.id)
            return (
              <button key={slot.id} type="button" className={on ? 'avail-slot avail-slot-on' : 'avail-slot'} aria-pressed={on} onClick={() => toggleSlot(slot.id)}>
                <span className="avail-check" aria-hidden="true">{on ? '✓' : ''}</span>
                <span className="avail-label">{slot.label}</span>
                {slot.group !== 'main' && <span className={`tpl-group tpl-group-${slot.group}`}>{SLOT_GROUP_LABELS[slot.group]}</span>}
                <span className="ltr muted">{slot.startTime}–{slot.endTime}</span>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}

export function AvailabilityPage() {
  const me = useMe()
  const weekStart = getNextWeekStart()
  const title = getWeekTitle(weekStart)
  const templates = useScheduleStore(state => state.templates)
  const templatesLoaded = useScheduleStore(state => state.templatesLoaded)
  const loadTemplates = useScheduleStore(state => state.loadTemplates)
  const loadWeek = useScheduleStore(state => state.loadWeek)
  const saveSubmission = useScheduleStore(state => state.saveSubmission)
  const week = useScheduleStore(state => state.weeks[weekStart])

  // null = show what is saved. The form keeps its own copy once the worker changes something.
  const [form, setForm] = useState<Draft | null>(null)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { void loadTemplates() }, [loadTemplates])
  useEffect(() => { void loadWeek(weekStart) }, [loadWeek, weekStart])

  const seesDuty = me.roles.some(role => role === 'duty' || role === 'scheduler' || role === 'admin')
  const slots = useMemo(
    () => getEffectiveSlotsForWeek(weekStart, templates, week?.overrides ?? [])
      .filter(slot => seesDuty || slot.group !== 'duty'),
    [weekStart, templates, week?.overrides, seesDuty],
  )
  const existing = week?.submissions.find(item => item.employeeId === me.id)
  const draft = form ?? draftFrom(existing)

  async function submit() {
    setSaving(true)
    setError('')
    try {
      const visible = new Set(slots.map(slot => slot.id))
      await saveSubmission({
        employeeId: me.id,
        weekStart,
        isVacation: draft.isVacation,
        notes: draft.notes,
        submittedAt: new Date().toISOString(),
        selectedSlotIds: draft.isVacation ? [] : draft.selected.filter(id => visible.has(id)),
        blockedDays: draft.isVacation ? [] : draft.blocked,
      })
      setForm(null)
      setEditing(false)
    } catch (err) {
      setError(`השמירה נכשלה. ${errorMessage(err)}`)
    } finally {
      setSaving(false)
    }
  }

  const head = (
    <>
      <PageHead title="הגשת זמינות" lede={title} />
      <ScheduleTabs />
    </>
  )

  if (!week || !templatesLoaded) {
    return <main className="page">{head}<p className="loading">טוען…</p></main>
  }

  if (existing && !editing) {
    return (
      <main className="page">
        {head}
        <div className="form-card avail-done">
          <p className="avail-done-mark" aria-hidden="true">✓</p>
          <h3>ההגשה התקבלה</h3>
          <p>{existing.isVacation ? 'חופשה כל השבוע' : `${existing.selectedSlotIds.length} משמרות נבחרו`}</p>
          {existing.notes && <p className="muted">"{existing.notes}"</p>}
          <button type="button" className="btn btn-primary" onClick={() => { setForm(null); setEditing(true) }}>עדכון זמינות</button>
        </div>
      </main>
    )
  }

  return (
    <main className="page">
      {head}
      <label className="select-all avail-vacation">
        <input type="checkbox" className="check" checked={draft.isVacation} onChange={event => setForm({ ...draft, isVacation: event.target.checked })} />
        אני בחופשה כל השבוע
      </label>
      {!draft.isVacation && slots.length === 0 && <p className="empty">עוד לא הוגדרו משמרות לשבוע הזה.</p>}
      {!draft.isVacation && [0, 1, 2, 3, 4, 5, 6].map(dow => {
        const daySlots = slots.filter(slot => slot.dayOfWeek === dow)
        if (daySlots.length === 0) return null
        return <DaySection key={dow} dow={dow} slots={daySlots} draft={draft} weekStart={weekStart} onChange={setForm} />
      })}
      <Field label="הערות (לא חובה)">
        <textarea
          value={draft.notes}
          onChange={event => setForm({ ...draft, notes: event.target.value })}
          placeholder="כמה משמרות תרצו, בקשות מיוחדות…"
          rows={3}
        />
      </Field>
      {error && <p className="error">{error}</p>}
      <div className="form-actions">
        <button type="button" className="btn btn-primary" onClick={submit} disabled={saving}>{existing ? 'עדכון' : 'שליחה'}</button>
        {existing && <button type="button" className="btn btn-ghost" onClick={() => { setForm(null); setEditing(false) }}>ביטול</button>}
      </div>
    </main>
  )
}
