import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Modal } from '../../components/ui'
import { PageHead } from '../../components/workforce'
import {
  arrangementWarnings,
  buildArrangementMessage,
  getCurrentWeekStart,
  getEffectiveSlotsForWeek,
  getNextWeekStart,
  getWeekTitle,
  internshipText,
  weekDayDate,
} from '../../lib/workforce/scheduling'
import { DAY_NAMES, isWorker } from '../../lib/workforce/types'
import type { ScheduleAssignment, WeekData, WeekSlot, Worker } from '../../lib/workforce/types'
import { useScheduleStore } from '../../store/scheduleStore'
import { useWorkforceStore } from '../../store/workforceStore'
import { ScheduleTabs } from './ScheduleTabs'

const firstName = (worker: Pick<Worker, 'name'> | undefined) => (worker?.name ?? '').trim().split(/\s+/)[0] || '?'

const EMPTY_WEEK: WeekData = { overrides: [], submissions: [], assignments: [], week: null }

/** A stable empty value keeps the store selector from re-rendering forever. */
function useWeek(weekStart: string): WeekData {
  return useScheduleStore(state => state.weeks[weekStart]) ?? EMPTY_WEEK
}

/** Store changes undo themselves and show a banner on failure. */
function quietly(promise: Promise<unknown>) {
  promise.catch(() => undefined)
}

function slotOption(slot: WeekSlot) {
  return `${DAY_NAMES[slot.dayOfWeek]} – ${slot.label} (${slot.startTime})`
}

// ── Single slot ───────────────────────────────────────────────────────────────

function SlotRow({ slot, weekStart, workers }: { slot: WeekSlot; weekStart: string; workers: Worker[] }) {
  const week = useWeek(weekStart)
  const setAssignment = useScheduleStore(state => state.setAssignment)
  const removeAssignment = useScheduleStore(state => state.removeAssignment)
  const [picking, setPicking] = useState(false)
  const assignment = week.assignments.find(item => item.slotId === slot.id)

  // Workers who offered this slot, plus whoever is assigned to it.
  const assignedId = assignment?.employeeId ?? null
  const offered = week.submissions
    .filter(submission => submission.selectedSlotIds.includes(slot.id))
    .map(submission => workers.find(worker => worker.id === submission.employeeId))
    .filter((worker): worker is Worker => !!worker)
  const assigned = assignedId && !offered.some(worker => worker.id === assignedId)
    ? workers.find(worker => worker.id === assignedId)
    : undefined
  const candidates = assigned ? [...offered, assigned] : offered

  const state = assignment?.employeeId ? 'assigned' : candidates.length ? 'available' : 'empty'

  function toggle(workerId: string) {
    setPicking(false)
    if (assignment?.employeeId === workerId) {
      if (assignment.internshipNote) {
        quietly(setAssignment({ ...assignment, employeeId: null }))
      } else {
        quietly(removeAssignment(weekStart, slot.id))
      }
      return
    }
    quietly(setAssignment({
      weekStart,
      slotId: slot.id,
      employeeId: workerId,
      internshipNote: assignment?.internshipNote ?? null,
      internshipStart: assignment?.internshipStart ?? null,
    }))
  }

  return (
    <div className={`arr-slot arr-slot-${state}`}>
      <div className="arr-slot-head">
        <span className="arr-slot-label">{slot.label}</span>
        <span className="arr-slot-time ltr">{slot.startTime}–{slot.endTime}</span>
      </div>
      <div className="arr-pills">
        {candidates.map(worker => {
          const selected = assignment?.employeeId === worker.id
          return (
            <button
              key={worker.id}
              type="button"
              className={selected ? 'arr-pill arr-pill-on' : 'arr-pill'}
              aria-pressed={selected}
              onClick={() => toggle(worker.id)}
            >
              {firstName(worker)}
              {selected && assignment?.internshipNote && <span className="arr-intern"> + {internshipText(assignment)}</span>}
            </button>
          )
        })}
        {!assignment?.employeeId && assignment?.internshipNote && (
          <span className="arr-intern">מתלמד/ת: {internshipText(assignment)}</span>
        )}
        <button type="button" className="arr-pill arr-pill-more" onClick={() => setPicking(open => !open)} aria-expanded={picking}>
          {candidates.length ? 'אחר…' : 'אין מועמדים · שיבוץ'}
        </button>
      </div>
      {picking && (
        <div className="arr-picker">
          {workers.map(worker => (
            <button key={worker.id} type="button" className="arr-pill" onClick={() => toggle(worker.id)}>
              {firstName(worker)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Day ───────────────────────────────────────────────────────────────────────

function DayCard({ dow, slots, weekStart, workers }: { dow: number; slots: WeekSlot[]; weekStart: string; workers: Worker[] }) {
  const daySlots = slots.filter(slot => slot.dayOfWeek === dow)
  if (daySlots.length === 0) return null
  return (
    <details className="collapsible arr-day" open>
      <summary>
        {DAY_NAMES[dow]} <span className="muted">{weekDayDate(weekStart, dow)}</span>
      </summary>
      <div>
        {daySlots.map(slot => <SlotRow key={slot.id} slot={slot} weekStart={weekStart} workers={workers} />)}
      </div>
    </details>
  )
}

// ── Trainees ──────────────────────────────────────────────────────────────────

function InternshipsModal({ slots, weekStart, onClose }: { slots: WeekSlot[]; weekStart: string; onClose: () => void }) {
  const { assignments } = useWeek(weekStart)
  const setAssignment = useScheduleStore(state => state.setAssignment)
  const removeAssignment = useScheduleStore(state => state.removeAssignment)
  type Row = { slotId: string; name: string; start: string }
  const [rows, setRows] = useState<Row[]>(() => {
    const existing = assignments.filter(item => item.internshipNote)
      .map(item => ({ slotId: item.slotId, name: item.internshipNote!, start: item.internshipStart ?? '' }))
    return existing.length ? existing : [{ slotId: '', name: '', start: '' }]
  })
  const slotStart = (slotId: string) => slots.find(slot => slot.id === slotId)?.startTime ?? ''

  const update = (index: number, patch: Partial<Row>) =>
    setRows(current => current.map((row, i) => (i === index ? { ...row, ...patch } : row)))

  function save() {
    // An empty start, or the shift's own start, means the trainee comes for the whole shift.
    const wanted = new Map(rows.filter(row => row.slotId && row.name.trim()).map(row => [row.slotId, {
      note: row.name.trim(),
      start: row.start && row.start !== slotStart(row.slotId) ? row.start : null,
    }]))
    for (const item of assignments) {
      if (!item.internshipNote && !wanted.has(item.slotId)) continue
      const next = wanted.get(item.slotId)
      const note = next?.note ?? null
      const start = next?.start ?? null
      if (note === item.internshipNote && start === (item.internshipStart ?? null)) continue
      if (!note && !item.employeeId) quietly(removeAssignment(weekStart, item.slotId))
      else quietly(setAssignment({ ...item, internshipNote: note, internshipStart: start }))
    }
    for (const [slotId, { note, start }] of wanted) {
      if (assignments.some(item => item.slotId === slotId)) continue
      quietly(setAssignment({ weekStart, slotId, employeeId: null, internshipNote: note, internshipStart: start }))
    }
    onClose()
  }

  return (
    <Modal title="התלמדויות" onClose={onClose}>
      {rows.map((row, index) => (
        <div key={index} className="arr-modal-row">
          <select value={row.slotId} onChange={event => update(index, { slotId: event.target.value })} aria-label="משמרת">
            <option value="">בחירת משמרת</option>
            {slots.map(slot => <option key={slot.id} value={slot.id}>{slotOption(slot)}</option>)}
          </select>
          <input value={row.name} onChange={event => update(index, { name: event.target.value })} placeholder="שם המתלמד/ת" aria-label="שם המתלמד/ת" />
          <input
            type="time"
            className="arr-intern-start"
            value={row.start || slotStart(row.slotId)}
            onChange={event => update(index, { start: event.target.value })}
            disabled={!row.slotId}
            aria-label="שעת התחלה של המתלמד/ת"
            title="שעת התחלה"
          />
          <button type="button" className="icon-btn" aria-label="הסרה" disabled={rows.length === 1}
            onClick={() => setRows(current => current.filter((_, i) => i !== index))}>–</button>
        </div>
      ))}
      <div className="form-actions">
        <button type="button" className="btn" onClick={() => setRows(current => [...current, { slotId: '', name: '', start: '' }])}>+ הוספה</button>
        <button type="button" className="btn btn-primary" onClick={save}>שמירה</button>
      </div>
    </Modal>
  )
}

// ── Add assignments by hand ───────────────────────────────────────────────────

function AddShiftsModal({ slots, weekStart, workers, onClose }: { slots: WeekSlot[]; weekStart: string; workers: Worker[]; onClose: () => void }) {
  const { assignments } = useWeek(weekStart)
  const setAssignment = useScheduleStore(state => state.setAssignment)
  type Row = { slotId: string; workerId: string }
  const [rows, setRows] = useState<Row[]>([{ slotId: '', workerId: '' }])

  const update = (index: number, patch: Partial<Row>) =>
    setRows(current => current.map((row, i) => (i === index ? { ...row, ...patch } : row)))

  function save() {
    for (const row of rows) {
      if (!row.slotId || !row.workerId) continue
      const existing = assignments.find(item => item.slotId === row.slotId)
      quietly(setAssignment({ weekStart, slotId: row.slotId, employeeId: row.workerId, internshipNote: existing?.internshipNote ?? null, internshipStart: existing?.internshipStart ?? null }))
    }
    onClose()
  }

  return (
    <Modal title="הוספת משמרות" onClose={onClose}>
      {rows.map((row, index) => (
        <div key={index} className="arr-modal-row">
          <select value={row.slotId} onChange={event => update(index, { slotId: event.target.value })} aria-label="משמרת">
            <option value="">בחירת משמרת</option>
            {slots.map(slot => <option key={slot.id} value={slot.id}>{slotOption(slot)}</option>)}
          </select>
          <select value={row.workerId} onChange={event => update(index, { workerId: event.target.value })} aria-label="עובד">
            <option value="">בחירת עובד</option>
            {workers.map(worker => <option key={worker.id} value={worker.id}>{worker.name}</option>)}
          </select>
          <button type="button" className="icon-btn" aria-label="הסרה" disabled={rows.length === 1}
            onClick={() => setRows(current => current.filter((_, i) => i !== index))}>–</button>
        </div>
      ))}
      <div className="form-actions">
        <button type="button" className="btn" onClick={() => setRows(current => [...current, { slotId: '', workerId: '' }])}>+ הוספה</button>
        <button type="button" className="btn btn-primary" onClick={save}>שמירה</button>
      </div>
    </Modal>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

type Status = 'submitted' | 'vacation' | 'missing'
const STATUS_LABELS: Record<Status, string> = { submitted: 'הגישו', vacation: 'חופשה', missing: 'לא הגישו' }

export function ArrangementPage() {
  const [params, setParams] = useSearchParams()
  const weekKey = params.get('week') === 'current' ? 'current' : 'next'
  const weekStart = weekKey === 'current' ? getCurrentWeekStart() : getNextWeekStart()
  const title = getWeekTitle(weekStart)

  const templates = useScheduleStore(state => state.templates)
  const loadTemplates = useScheduleStore(state => state.loadTemplates)
  const loadWeek = useScheduleStore(state => state.loadWeek)
  const saveWeek = useScheduleStore(state => state.saveWeek)
  const week = useWeek(weekStart)
  const loading = useScheduleStore(state => !!state.loadingWeeks[weekStart])
  const allWorkers = useWorkforceStore(state => state.workers)

  const [statusOpen, setStatusOpen] = useState<Status | null>(null)
  const [modal, setModal] = useState<'interns' | 'add' | null>(null)
  const [publishing, setPublishing] = useState(false)
  const [copied, setCopied] = useState(false)
  const [publishError, setPublishError] = useState('')

  useEffect(() => { void loadTemplates() }, [loadTemplates])
  useEffect(() => { void loadWeek(weekStart) }, [loadWeek, weekStart])
  useEffect(() => {
    if (!params.get('week')) setParams(current => { current.set('week', 'next'); return current }, { replace: true })
  }, [params, setParams])

  const workers = useMemo(
    () => allWorkers.filter(worker => worker.status === 'active' && isWorker(worker.roles))
      .sort((a, b) => a.name.localeCompare(b.name, 'he')),
    [allWorkers],
  )
  const slots = useMemo(() => getEffectiveSlotsForWeek(weekStart, templates, week.overrides), [weekStart, templates, week.overrides])
  const assignments = week.assignments
  const submissions = week.submissions
  const warnings = useMemo(() => arrangementWarnings(slots, assignments, workers), [slots, assignments, workers])

  const counts = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of assignments) if (item.employeeId) map.set(item.employeeId, (map.get(item.employeeId) ?? 0) + 1)
    return map
  }, [assignments])

  const statusList = useMemo(() => workers.flatMap(worker => {
    const submission = submissions.find(item => item.employeeId === worker.id)
    if (!submission && !worker.roles.some(role => role === 'employee' || role === 'duty')) return []
    // Placed in a shift by hand without submitting: not missing anymore.
    if (!submission && counts.has(worker.id)) return []
    const status: Status = submission ? (submission.isVacation ? 'vacation' : 'submitted') : 'missing'
    return [{ worker, status, count: submission?.selectedSlotIds.length ?? 0 }]
  }), [workers, submissions, counts])

  const summary = useMemo(() => workers
    .map(worker => ({
      worker,
      slots: assignments
        .filter(item => item.employeeId === worker.id)
        .map(item => slots.find(slot => slot.id === item.slotId))
        .filter((slot): slot is WeekSlot => !!slot)
        .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.sortOrder - b.sortOrder),
    }))
    .filter(item => item.slots.length > 0), [workers, assignments, slots])

  const notes = submissions.filter(item => item.notes.trim())
  const counterWorkers = workers
    .filter(worker => submissions.some(item => item.employeeId === worker.id && !item.isVacation) || counts.has(worker.id))
    .sort((a, b) => (counts.get(a.id) ?? 0) - (counts.get(b.id) ?? 0))

  async function publish() {
    setPublishing(true)
    setPublishError('')
    const message = buildArrangementMessage(title, slots, assignments.map((item: ScheduleAssignment) => ({
      slotId: item.slotId,
      employeeName: item.employeeId ? firstName(allWorkers.find(worker => worker.id === item.employeeId)) : null,
      internshipNote: item.internshipNote,
      internshipStart: item.internshipStart,
    })))
    // Start the clipboard write inside the click, before any await (Safari).
    const copy = navigator.clipboard?.writeText(message).then(() => true, () => false) ?? Promise.resolve(false)
    try {
      await saveWeek({ weekStart, title, isPublished: true, publishedAt: new Date().toISOString() })
      if (await copy) {
        setCopied(true)
        setTimeout(() => setCopied(false), 3000)
      }
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : 'הפרסום נכשל')
    } finally {
      setPublishing(false)
    }
  }

  const published = week.week?.isPublished ?? false

  return (
    <main className="page arrangement-page">
      <PageHead title={title} lede={published ? 'הסידור פורסם לעובדים' : 'הסידור עוד לא פורסם'} />
      <ScheduleTabs />
      {loading && <p className="muted">טוען…</p>}

      <div className="chips arr-status">
        {(Object.keys(STATUS_LABELS) as Status[]).map(status => {
          const count = statusList.filter(item => item.status === status).length
          if (!count) return null
          return (
            <button key={status} type="button" className={statusOpen === status ? `chip chip-on arr-status-${status}` : `chip arr-status-${status}`}
              onClick={() => setStatusOpen(open => (open === status ? null : status))} aria-expanded={statusOpen === status}>
              {STATUS_LABELS[status]} ({count})
            </button>
          )
        })}
      </div>
      {statusOpen && (
        <p className="arr-status-list">
          {statusList.filter(item => item.status === statusOpen)
            .map(item => (statusOpen === 'submitted' ? `${firstName(item.worker)} (${item.count})` : firstName(item.worker)))
            .join(', ')}
        </p>
      )}

      {notes.length > 0 && (
        <details className="collapsible">
          <summary>הערות עובדים ({notes.length})</summary>
          <div>
            {notes.map(item => (
              <p key={item.id} className="arr-note">
                <strong>{firstName(allWorkers.find(worker => worker.id === item.employeeId))}</strong> {item.notes}
              </p>
            ))}
          </div>
        </details>
      )}

      {summary.length > 0 && (
        <details className="collapsible">
          <summary>סיכום לפי עובד ({summary.length})</summary>
          <div className="arr-summary">
            {summary.map(({ worker, slots: workerSlots }) => (
              <div key={worker.id} className="arr-summary-card">
                <strong>{firstName(worker)}</strong> <span className="muted">{workerSlots.length} משמרות</span>
                {workerSlots.map(slot => (
                  <div key={slot.id} className="arr-summary-row">
                    <span>{DAY_NAMES[slot.dayOfWeek]}</span>
                    <span className="muted">{weekDayDate(weekStart, slot.dayOfWeek)}</span>
                    <span>{slot.label}</span>
                    <span className="ltr muted">{slot.startTime}–{slot.endTime}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </details>
      )}

      {counterWorkers.length > 0 && (
        <div className="arr-counters" aria-label="מספר משמרות לכל עובד">
          {counterWorkers.map(worker => {
            const count = counts.get(worker.id) ?? 0
            return (
              <span key={worker.id} className={count ? 'arr-counter' : 'arr-counter arr-counter-zero'}>
                {firstName(worker)} <b>{count}</b>
              </span>
            )
          })}
        </div>
      )}

      {slots.length === 0 && !loading && <p className="empty">אין משמרות מוגדרות. הוסיפו אותן בהגדרת משמרות.</p>}
      <div className="arr-days" style={loading ? { pointerEvents: 'none', opacity: 0.5 } : undefined}>
        {[0, 1, 2, 3, 4, 5, 6].map(dow => <DayCard key={dow} dow={dow} slots={slots} weekStart={weekStart} workers={workers} />)}
      </div>

      {warnings.length > 0 && (
        <div className="warning-list" role="status">
          {warnings.map(warning => <div key={warning} className="warning-item">⚠ {warning}</div>)}
        </div>
      )}

      {publishError && <p className="error">{publishError}</p>}
      <div className="arr-publish-bar">
        <button type="button" className="btn" onClick={() => setModal('interns')}>התלמדויות</button>
        <button type="button" className="btn" onClick={() => setModal('add')}>הוספת משמרות</button>
        <button type="button" className="btn btn-primary" onClick={publish} disabled={publishing}>
          {copied ? 'הועתק ✓' : published ? 'עדכון' : 'פרסום'}
        </button>
      </div>
      <p className="muted arr-publish-hint">הפרסום מציג את הסידור לעובדים ומעתיק אותו להדבקה ב-WhatsApp.</p>

      {modal === 'interns' && <InternshipsModal slots={slots} weekStart={weekStart} onClose={() => setModal(null)} />}
      {modal === 'add' && <AddShiftsModal slots={slots} weekStart={weekStart} workers={workers} onClose={() => setModal(null)} />}
    </main>
  )
}
