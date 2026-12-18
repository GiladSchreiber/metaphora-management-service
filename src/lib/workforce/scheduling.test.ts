import { describe, expect, it } from 'vitest'
import {
  arrangementWarnings,
  buildArrangementMessage,
  getEffectiveSlotsForWeek,
  getNextWeekStart,
  getWeekStart,
  getWeekTitle,
} from './scheduling'
import type { ScheduleAssignment, SlotTemplate, WeekSlot, WeekSlotOverride } from './types'

const WEEK = '2026-12-06' // Sunday

function template(partial: Partial<SlotTemplate> & Pick<SlotTemplate, 'id' | 'dayOfWeek' | 'label'>): SlotTemplate {
  return { group: 'main', startTime: '07:30', endTime: '14:00', sortOrder: 1, isActive: true, ...partial }
}

function slot(partial: Partial<WeekSlot> & Pick<WeekSlot, 'id' | 'dayOfWeek' | 'label'>): WeekSlot {
  return { group: 'main', startTime: '07:30', endTime: '14:00', sortOrder: 1, isCustom: false, ...partial }
}

function assign(slotId: string, employeeId: string | null, internshipNote: string | null = null): ScheduleAssignment {
  return { weekStart: WEEK, slotId, employeeId, internshipNote }
}

const workers = [
  { id: 'w1', name: 'דנה לוי' },
  { id: 'w2', name: 'יוסי כהן' },
]

describe('week helpers', () => {
  it('returns the Sunday of the week', () => {
    expect(getWeekStart(new Date(2026, 11, 10))).toBe('2026-12-06') // Thursday
    expect(getWeekStart(new Date(2026, 11, 6))).toBe('2026-12-06') // Sunday itself
    expect(getWeekStart(new Date(2026, 11, 12))).toBe('2026-12-06') // Saturday
  })

  it('returns next Sunday, across a month boundary', () => {
    expect(getNextWeekStart(new Date(2026, 11, 10))).toBe('2026-12-13')
    expect(getNextWeekStart(new Date(2026, 11, 29))).toBe('2027-01-03')
  })

  it('titles the week', () => {
    expect(getWeekTitle('2026-12-06')).toBe('סידור 06.12.26')
  })
})

describe('getEffectiveSlotsForWeek', () => {
  const templates = [
    template({ id: 't1', dayOfWeek: 1, label: 'ערב', sortOrder: 2 }),
    template({ id: 't2', dayOfWeek: 1, label: 'בוקר', sortOrder: 1 }),
    template({ id: 't3', dayOfWeek: 0, label: 'בוקר' }),
    template({ id: 't4', dayOfWeek: 2, label: 'מושבת', isActive: false }),
  ]

  it('keeps active templates, sorted by day and order', () => {
    const slots = getEffectiveSlotsForWeek(WEEK, templates, [])
    expect(slots.map(item => item.id)).toEqual(['t3', 't2', 't1'])
    expect(slots.every(item => !item.isCustom)).toBe(true)
  })

  it('hides a slot for that week only and adds custom slots', () => {
    const overrides: WeekSlotOverride[] = [
      { id: 'o1', weekStart: WEEK, slotId: 't1', isRemoved: true },
      { id: 'o2', weekStart: WEEK, isRemoved: false, dayOfWeek: 0, label: 'אירוע', group: 'support', startTime: '18:00', endTime: '23:00', sortOrder: 5 },
      { id: 'o3', weekStart: '2026-12-13', slotId: 't3', isRemoved: true },
    ]
    const slots = getEffectiveSlotsForWeek(WEEK, templates, overrides)
    expect(slots.map(item => item.id)).toEqual(['t3', 'o2', 't2'])
    expect(slots.find(item => item.id === 'o2')).toMatchObject({ isCustom: true, group: 'support', label: 'אירוע' })
  })
})

describe('buildArrangementMessage', () => {
  const slots = [
    slot({ id: 'a', dayOfWeek: 0, label: 'בוקר', startTime: '07:30', sortOrder: 1 }),
    slot({ id: 'b', dayOfWeek: 0, label: 'ערב', startTime: '20:00', sortOrder: 2 }),
    slot({ id: 'c', dayOfWeek: 0, label: 'תגבור', group: 'support', startTime: '21:00', sortOrder: 3 }),
    slot({ id: 'd', dayOfWeek: 6, label: 'אחמ"ש', group: 'duty', startTime: '10:00', sortOrder: 1 }),
    slot({ id: 'e', dayOfWeek: 6, label: 'אחמ"ש ערב', group: 'duty', startTime: '15:00', sortOrder: 2 }),
  ]

  it('puts kitchen slots on their own line with start and end times', () => {
    const kitchen = [
      slot({ id: 'm', dayOfWeek: 1, label: 'בוקר', startTime: '08:00', endTime: '16:00', sortOrder: 1 }),
      slot({ id: 'k', dayOfWeek: 1, label: 'מטבח בוקר', group: 'kitchen', startTime: '11:00', endTime: '16:00', sortOrder: 2 }),
    ]
    expect(buildArrangementMessage('t', kitchen, [{ slotId: 'k', employeeName: 'שי', internshipNote: null }]))
      .toBe(['*t*', '', 'שני:', '*בוקר*', 'מטבח: שי (11:00-16:00)'].join('\n'))
  })

  it('adds the trainee start time when they join after the shift starts', () => {
    const text = buildArrangementMessage('t', slots.filter(slot => slot.id === 'a'), [
      { slotId: 'a', employeeName: 'דנה', internshipNote: 'רון', internshipStart: '10:00' },
    ])
    expect(text).toContain('דנה (07:30) + רון (10:00)')
  })

  it('lists names with start times, bolds missing slots, and adds support and duty lines', () => {
    const text = buildArrangementMessage('סידור 06.12.26', slots, [
      { slotId: 'a', employeeName: 'דנה', internshipNote: 'רון' },
      { slotId: 'c', employeeName: 'יוסי', internshipNote: null },
      { slotId: 'd', employeeName: 'מאיה', internshipNote: null },
    ])
    expect(text).toBe([
      '*סידור 06.12.26*',
      '',
      'ראשון:',
      'דנה (07:30) + רון, *ערב*',
      'תגבור: יוסי (21:00)',
      '',
      'שבת:',
      'אחמ"ש: מאיה (10:00)',
    ].join('\n'))
  })

  it('leaves out an empty duty line', () => {
    const text = buildArrangementMessage('t', slots.filter(item => item.group === 'duty'), [])
    expect(text).toBe('*t*\n\nשבת:')
  })
})

describe('arrangementWarnings', () => {
  it('flags two slots on the same day', () => {
    const slots = [slot({ id: 'a', dayOfWeek: 2, label: 'בוקר' }), slot({ id: 'b', dayOfWeek: 2, label: 'צהריים' })]
    expect(arrangementWarnings(slots, [assign('a', 'w1'), assign('b', 'w1')], workers))
      .toEqual(['דנה משובץ 2× ביום שלישי'])
  })

  it('flags three evenings in a row', () => {
    const slots = [0, 1, 2].map(day => slot({ id: `e${day}`, dayOfWeek: day, label: 'ערב' }))
    const warnings = arrangementWarnings(slots, slots.map(item => assign(item.id, 'w2')), workers)
    expect(warnings).toContain('יוסי משובץ 3 ערבים רצופים')
  })

  it('does not flag two evenings with a gap', () => {
    const slots = [0, 2].map(day => slot({ id: `e${day}`, dayOfWeek: day, label: 'ערב' }))
    expect(arrangementWarnings(slots, slots.map(item => assign(item.id, 'w2')), workers)).toEqual([])
  })

  it('flags a late close followed by an early opening, including Saturday into Sunday', () => {
    const slots = [
      slot({ id: 'sat', dayOfWeek: 6, label: 'ערב' }),
      slot({ id: 'sun', dayOfWeek: 0, label: 'בוקר' }),
      slot({ id: 'tue', dayOfWeek: 2, label: 'תגבור ערב' }),
      slot({ id: 'wed', dayOfWeek: 3, label: 'פתיחה' }),
    ]
    const warnings = arrangementWarnings(slots, slots.map(item => assign(item.id, 'w1')), workers)
    expect(warnings).toContain('דנה סוגר ביום שבת ופותח מוקדם למחרת (ראשון)')
    expect(warnings).toContain('דנה סוגר ביום שלישי ופותח מוקדם למחרת (רביעי)')
  })

  it('ignores slots with only a trainee note', () => {
    const slots = [slot({ id: 'a', dayOfWeek: 1, label: 'בוקר' }), slot({ id: 'b', dayOfWeek: 1, label: 'ערב' })]
    expect(arrangementWarnings(slots, [assign('a', null, 'רון'), assign('b', null, 'רון')], workers)).toEqual([])
  })
})
