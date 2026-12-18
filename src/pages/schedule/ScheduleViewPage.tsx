import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PageHead } from '../../components/workforce'
import {
  getCurrentWeekStart,
  getEffectiveSlotsForWeek,
  getNextWeekStart,
  getWeekTitle,
  internshipText,
  isPastDay,
  weekDayDate,
} from '../../lib/workforce/scheduling'
import { DAY_NAMES, hasRole, isAdmin } from '../../lib/workforce/types'
import { useMe } from '../../store/authStore'
import { useScheduleStore } from '../../store/scheduleStore'
import { useWorkforceStore } from '../../store/workforceStore'
import { ScheduleTabs } from './ScheduleTabs'

export function ScheduleViewPage() {
  const me = useMe()
  const [params] = useSearchParams()
  const weekKey = params.get('week') === 'current' ? 'current' : 'next'
  const weekStart = weekKey === 'current' ? getCurrentWeekStart() : getNextWeekStart()
  const title = getWeekTitle(weekStart)

  const templates = useScheduleStore(state => state.templates)
  const loadTemplates = useScheduleStore(state => state.loadTemplates)
  const loadWeek = useScheduleStore(state => state.loadWeek)
  const week = useScheduleStore(state => state.weeks[weekStart])
  const workers = useWorkforceStore(state => state.workers)

  // An admin who does not work shifts has no "my shifts".
  const works = !isAdmin(me) || hasRole(me, 'employee')
  const [myOnly, setMyOnly] = useState(works)
  // Days the user opened or closed. Past days of the current week start closed.
  const [toggled, setToggled] = useState<Set<string>>(new Set())

  useEffect(() => { void loadTemplates() }, [loadTemplates])
  useEffect(() => { void loadWeek(weekStart) }, [loadWeek, weekStart])

  const slots = useMemo(
    () => getEffectiveSlotsForWeek(weekStart, templates, week?.overrides ?? []),
    [weekStart, templates, week?.overrides],
  )
  const assignments = useMemo(() => week?.assignments ?? [], [week?.assignments])
  const mySlotIds = useMemo(
    () => new Set(assignments.filter(item => item.employeeId === me.id).map(item => item.slotId)),
    [assignments, me.id],
  )

  const firstName = (id: string | null) => (id ? workers.find(worker => worker.id === id)?.name.trim().split(/\s+/)[0] ?? null : null)
  const past = (dow: number) => weekKey === 'current' && isPastDay(weekStart, dow)
  const collapsed = (dow: number) => past(dow) !== toggled.has(`${weekStart}:${dow}`)
  const toggleDay = (dow: number) => setToggled(current => {
    const next = new Set(current)
    const key = `${weekStart}:${dow}`
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })

  const head = (
    <>
      <PageHead title={title} />
      <ScheduleTabs />
    </>
  )

  if (!week) return <main className="page">{head}<p className="loading">טוען…</p></main>

  if (!week.week?.isPublished) {
    return (
      <main className="page">
        {head}
        <div className="notice-card">
          <p><strong>הסידור עוד לא פורסם</strong></p>
          <p className="muted">הוא יופיע כאן אחרי שהמנהל יפרסם אותו.</p>
        </div>
      </main>
    )
  }

  const showMine = works && myOnly

  return (
    <main className="page">
      {head}
      {works && (
        <div className="toolbar">
          <div className="segmented" role="group" aria-label="תצוגה">
            <button type="button" className={myOnly ? 'on' : ''} aria-pressed={myOnly} onClick={() => setMyOnly(true)}>המשמרות שלי</button>
            <button type="button" className={myOnly ? '' : 'on'} aria-pressed={!myOnly} onClick={() => setMyOnly(false)}>כל המשמרות</button>
          </div>
          <span className="muted">{mySlotIds.size} משמרות שלי</span>
        </div>
      )}

      {showMine ? (
        mySlotIds.size === 0 ? <p className="empty">לא שובצת השבוע.</p> : (
          <ul className="list">
            {slots.filter(slot => mySlotIds.has(slot.id)).map(slot => {
              const assignment = assignments.find(item => item.slotId === slot.id)
              return (
                <li key={slot.id} className={past(slot.dayOfWeek) ? 'view-mine view-past' : 'view-mine'}>
                  <strong>{DAY_NAMES[slot.dayOfWeek]}</strong>
                  <span className="muted">{weekDayDate(weekStart, slot.dayOfWeek)}</span>
                  <span>{slot.label}</span>
                  <span className="ltr">{slot.startTime}–{slot.endTime}</span>
                  {assignment?.internshipNote && <span className="arr-intern">+ {internshipText(assignment)}</span>}
                </li>
              )
            })}
          </ul>
        )
      ) : (
        [0, 1, 2, 3, 4, 5, 6].map(dow => {
          const daySlots = slots.filter(slot => slot.dayOfWeek === dow)
          if (daySlots.length === 0) return null
          const closed = collapsed(dow)
          return (
            <section key={dow} className={past(dow) ? 'view-day view-past' : 'view-day'}>
              <button type="button" className="view-day-head" onClick={() => toggleDay(dow)} aria-expanded={!closed}>
                <strong>{DAY_NAMES[dow]}</strong>
                <span className="muted">{weekDayDate(weekStart, dow)}</span>
                <span className="view-chevron" aria-hidden="true">{closed ? '▼' : '▲'}</span>
              </button>
              {!closed && daySlots.map(slot => {
                const assignment = assignments.find(item => item.slotId === slot.id)
                const name = firstName(assignment?.employeeId ?? null)
                if (!name && slot.group === 'duty') return null
                const mine = assignment?.employeeId === me.id
                return (
                  <div key={slot.id} className={mine ? 'view-slot view-slot-mine' : name ? 'view-slot' : 'view-slot view-slot-empty'}>
                    <span>{slot.label}</span>
                    <span className="ltr muted">{slot.startTime}–{slot.endTime}</span>
                    <span className="view-assignee">
                      {name ?? '—'}
                      {assignment?.internshipNote && <span className="arr-intern"> + {internshipText(assignment)}</span>}
                    </span>
                  </div>
                )
              })}
            </section>
          )
        })
      )}
    </main>
  )
}
