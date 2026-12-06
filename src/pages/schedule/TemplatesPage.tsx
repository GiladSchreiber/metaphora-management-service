import { useEffect, useState } from 'react'
import { ConfirmModal, PageHead } from '../../components/workforce'
import { DAY_NAMES, SLOT_GROUP_LABELS } from '../../lib/workforce/types'
import type { SlotGroup, SlotTemplate } from '../../lib/workforce/types'
import { useScheduleStore } from '../../store/scheduleStore'
import { ScheduleTabs } from './ScheduleTabs'

const GROUPS = Object.keys(SLOT_GROUP_LABELS) as SlotGroup[]

/** Store changes undo themselves and show a banner on failure. */
function quietly(promise: Promise<unknown>) {
  promise.catch(() => undefined)
}

interface SlotDraft {
  label: string
  group: SlotGroup
  startTime: string
  endTime: string
}

function SlotForm({ initial, submitLabel, onSubmit, onCancel, onDelete }: {
  initial: SlotDraft
  submitLabel: string
  onSubmit: (draft: SlotDraft) => void
  onCancel: () => void
  onDelete?: () => void
}) {
  const [draft, setDraft] = useState(initial)
  const [error, setError] = useState('')

  function submit() {
    if (!draft.label.trim()) { setError('יש להזין שם למשמרת'); return }
    if (!draft.startTime || !draft.endTime) { setError('יש להזין שעות'); return }
    onSubmit({ ...draft, label: draft.label.trim() })
  }

  return (
    <div className="tpl-form">
      <input value={draft.label} onChange={event => setDraft({ ...draft, label: event.target.value })} placeholder="שם המשמרת" aria-label="שם המשמרת" autoFocus />
      <div className="tpl-form-row">
        <select value={draft.group} onChange={event => setDraft({ ...draft, group: event.target.value as SlotGroup })} aria-label="סוג">
          {GROUPS.map(group => <option key={group} value={group}>{SLOT_GROUP_LABELS[group]}</option>)}
        </select>
        <input type="time" value={draft.startTime} onChange={event => setDraft({ ...draft, startTime: event.target.value })} aria-label="שעת התחלה" />
        <span>–</span>
        <input type="time" value={draft.endTime} onChange={event => setDraft({ ...draft, endTime: event.target.value })} aria-label="שעת סיום" />
      </div>
      {error && <p className="error">{error}</p>}
      <div className="form-actions">
        <button type="button" className="btn btn-primary" onClick={submit}>{submitLabel}</button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>ביטול</button>
        {onDelete && <button type="button" className="btn btn-danger" onClick={onDelete}>מחיקה</button>}
      </div>
    </div>
  )
}

function DaySection({ dayOfWeek, slots }: { dayOfWeek: number; slots: SlotTemplate[] }) {
  const addTemplate = useScheduleStore(state => state.addTemplate)
  const updateTemplate = useScheduleStore(state => state.updateTemplate)
  const deleteTemplate = useScheduleStore(state => state.deleteTemplate)
  const reorderTemplates = useScheduleStore(state => state.reorderTemplates)
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<SlotTemplate | null>(null)
  // While dragging, the order shown follows the pointer. It is saved on drop.
  const [dragOrder, setDragOrder] = useState<string[] | null>(null)
  const [dragged, setDragged] = useState<string | null>(null)

  const sorted = [...slots].sort((a, b) => a.sortOrder - b.sortOrder)
  const order = dragOrder ?? sorted.map(slot => slot.id)
  const ordered = order.map(id => slots.find(slot => slot.id === id)).filter((slot): slot is SlotTemplate => !!slot)

  function saveOrder(ids: string[]) {
    quietly(reorderTemplates(ids))
  }

  function move(id: string, offset: number) {
    const ids = sorted.map(slot => slot.id)
    const from = ids.indexOf(id)
    const to = from + offset
    if (to < 0 || to >= ids.length) return
    ids.splice(from, 1)
    ids.splice(to, 0, id)
    saveOrder(ids)
  }

  function dragEnter(targetId: string) {
    const id = dragged
    if (!id || id === targetId) return
    setDragOrder(current => {
      const ids = [...(current ?? sorted.map(slot => slot.id))]
      const from = ids.indexOf(id)
      const to = ids.indexOf(targetId)
      if (from === -1 || to === -1) return current
      ids.splice(from, 1)
      ids.splice(to, 0, id)
      return ids
    })
  }

  function dragEnd() {
    if (dragOrder) saveOrder(dragOrder)
    setDragged(null)
    setDragOrder(null)
  }

  function sortByTime() {
    saveOrder([...slots].sort((a, b) => a.startTime.localeCompare(b.startTime)).map(slot => slot.id))
  }

  const nextOrder = Math.max(0, ...slots.map(slot => slot.sortOrder)) + 1

  return (
    <section className="tpl-day">
      <div className="group-head">
        <h3>{DAY_NAMES[dayOfWeek]}</h3>
        <div className="row-actions">
          <button type="button" className="btn btn-ghost" onClick={sortByTime} disabled={slots.length < 2}>מיון לפי שעה</button>
          <button type="button" className="btn" onClick={() => { setAdding(true); setEditingId(null) }}>+ משמרת</button>
        </div>
      </div>
      <ul className="tpl-list">
        {ordered.map((slot, index) => (
          <li key={slot.id}>
            <div
              className={[
                'tpl-row',
                slot.isActive ? '' : 'tpl-off',
                dragged === slot.id ? 'tpl-dragging' : '',
              ].filter(Boolean).join(' ')}
              draggable
              onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; setDragged(slot.id) }}
              onDragEnter={event => { event.preventDefault(); dragEnter(slot.id) }}
              onDragOver={event => event.preventDefault()}
              onDragEnd={dragEnd}
            >
              <span className="tpl-handle" aria-hidden="true">⋮⋮</span>
              <button type="button" className="tpl-main" onClick={() => setEditingId(slot.id)}>
                <span className="tpl-label">{slot.label}</span>
                <span className="ltr muted">{slot.startTime}–{slot.endTime}</span>
                <span className={`tpl-group tpl-group-${slot.group}`}>{SLOT_GROUP_LABELS[slot.group]}</span>
                {!slot.isActive && <span className="muted">(מושבת)</span>}
              </button>
              <div className="tpl-actions">
                <button type="button" className="icon-btn" aria-label="למעלה" disabled={index === 0} onClick={() => move(slot.id, -1)}>▲</button>
                <button type="button" className="icon-btn" aria-label="למטה" disabled={index === ordered.length - 1} onClick={() => move(slot.id, 1)}>▼</button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={slot.isActive ? 'השבתה זמנית' : 'החזרה'}
                  title={slot.isActive ? 'השבתה זמנית' : 'החזרה'}
                  onClick={() => quietly(updateTemplate(slot.id, { isActive: !slot.isActive }))}
                >
                  {slot.isActive ? '✕' : '↺'}
                </button>
              </div>
            </div>
            {editingId === slot.id && (
              <SlotForm
                initial={{ label: slot.label, group: slot.group, startTime: slot.startTime, endTime: slot.endTime }}
                submitLabel="שמירה"
                onSubmit={draft => { quietly(updateTemplate(slot.id, draft)); setEditingId(null) }}
                onCancel={() => setEditingId(null)}
                onDelete={() => setDeleting(slot)}
              />
            )}
          </li>
        ))}
      </ul>
      {slots.length === 0 && !adding && <p className="muted">אין משמרות ביום הזה.</p>}
      {adding && (
        <SlotForm
          initial={{ label: '', group: 'main', startTime: '07:30', endTime: '14:00' }}
          submitLabel="הוספה"
          onSubmit={draft => {
            quietly(addTemplate({ ...draft, dayOfWeek, sortOrder: nextOrder, isActive: true }))
            setAdding(false)
          }}
          onCancel={() => setAdding(false)}
        />
      )}
      {deleting && (
        <ConfirmModal
          title="למחוק את המשמרת?"
          message={`"${deleting.label}" תוסר לצמיתות מהשבוע הקבוע. כדי להסיר אותה זמנית לחצו ✕.`}
          onConfirm={async () => {
            await deleteTemplate(deleting.id)
            setEditingId(null)
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </section>
  )
}

export function TemplatesPage() {
  const templates = useScheduleStore(state => state.templates)
  const loaded = useScheduleStore(state => state.templatesLoaded)
  const loadTemplates = useScheduleStore(state => state.loadTemplates)

  useEffect(() => { void loadTemplates() }, [loadTemplates])

  return (
    <main className="page templates-page">
      <PageHead title="הגדרת משמרות" lede="המשמרות הקבועות בכל שבוע. גררו או השתמשו בחצים כדי לשנות סדר." />
      <ScheduleTabs />
      {!loaded && <p className="loading">טוען…</p>}
      {loaded && [0, 1, 2, 3, 4, 5, 6].map(day => (
        <DaySection key={day} dayOfWeek={day} slots={templates.filter(template => template.dayOfWeek === day)} />
      ))}
    </main>
  )
}
