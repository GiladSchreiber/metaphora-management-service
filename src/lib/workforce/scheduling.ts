import { toDateString } from './dates'
import { DAY_NAMES } from './types'
import type { ScheduleAssignment, SlotGroup, SlotTemplate, WeekSlot, WeekSlotOverride } from './types'

/** Database dates may come back with a time part. */
export function normalizeWeekStart(weekStart: string): string {
  return weekStart ? weekStart.slice(0, 10) : weekStart
}

/** Sunday of the week that contains `date`. */
export function getWeekStart(date: Date): string {
  const day = new Date(date)
  day.setHours(0, 0, 0, 0)
  day.setDate(day.getDate() - day.getDay())
  return toDateString(day)
}

export function getCurrentWeekStart(now = new Date()): string {
  return getWeekStart(now)
}

export function getNextWeekStart(now = new Date()): string {
  const day = new Date(now)
  day.setDate(day.getDate() - day.getDay() + 7)
  return toDateString(day)
}

/** "סידור 07.12.26" */
export function getWeekTitle(weekStart: string): string {
  const [year, month, day] = weekStart.split('-')
  return `סידור ${day}.${month}.${year.slice(2)}`
}

/** "08.12" for a day of the week. */
export function weekDayDate(weekStart: string, dayOfWeek: number): string {
  const [year, month, day] = weekStart.split('-').map(Number)
  const date = new Date(year, month - 1, day + dayOfWeek)
  return `${String(date.getDate()).padStart(2, '0')}.${String(date.getMonth() + 1).padStart(2, '0')}`
}

export function isPastDay(weekStart: string, dayOfWeek: number, now = new Date()): boolean {
  const [year, month, day] = weekStart.split('-').map(Number)
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  return new Date(year, month - 1, day + dayOfWeek) < today
}

/** Template slots for the week, minus the ones hidden this week, plus the ones added. */
export function getEffectiveSlotsForWeek(
  weekStart: string,
  templates: SlotTemplate[],
  overrides: WeekSlotOverride[],
): WeekSlot[] {
  const weekOverrides = overrides.filter(item => item.weekStart === weekStart)
  const removed = new Set(weekOverrides.filter(item => item.isRemoved && item.slotId).map(item => item.slotId!))
  const fromTemplates: WeekSlot[] = templates
    .filter(template => template.isActive && !removed.has(template.id))
    .map(template => ({
      id: template.id,
      dayOfWeek: template.dayOfWeek,
      label: template.label,
      group: template.group,
      startTime: template.startTime,
      endTime: template.endTime,
      sortOrder: template.sortOrder,
      isCustom: false,
    }))
  const custom: WeekSlot[] = weekOverrides
    .filter(item => !item.isRemoved && !item.slotId)
    .map(item => ({
      id: item.id,
      dayOfWeek: item.dayOfWeek ?? 0,
      label: item.label ?? '',
      group: (item.group ?? 'main') as SlotGroup,
      startTime: item.startTime ?? '00:00',
      endTime: item.endTime ?? '00:00',
      sortOrder: item.sortOrder ?? 99,
      isCustom: true,
    }))
  return [...fromTemplates, ...custom].sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.sortOrder - b.sortOrder)
}

/** Starting weekly slots. Change them on the arrangement settings page. */
export function defaultTemplates(): SlotTemplate[] {
  const keys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
  return keys.flatMap((key, dayOfWeek) => [
    { id: `t-${key}-1`, dayOfWeek, label: 'בוקר', group: 'main' as const, startTime: '08:00', endTime: '16:00', sortOrder: 1, isActive: true },
    { id: `t-${key}-2`, dayOfWeek, label: 'מטבח בוקר', group: 'kitchen' as const, startTime: '11:00', endTime: '16:00', sortOrder: 2, isActive: true },
  ])
}

interface AssignmentDisplay {
  slotId: string
  employeeName: string | null
  internshipNote: string | null
  internshipStart?: string | null
}

/** "רון", or "רון (10:00)" when the trainee joins after the shift starts. */
export function internshipText(assignment: { internshipNote: string | null; internshipStart?: string | null }): string {
  if (!assignment.internshipNote) return ''
  return assignment.internshipStart ? `${assignment.internshipNote} (${assignment.internshipStart})` : assignment.internshipNote
}

/** The WhatsApp text of a published arrangement. Missing slots are bold. */
export function buildArrangementMessage(title: string, slots: WeekSlot[], assignments: AssignmentDisplay[]): string {
  const bySlot = new Map(assignments.map(item => [item.slotId, item]))
  const lines = [`*${title}*`, '']
  const part = (slot: WeekSlot, withEnd: boolean) => {
    const assignment = bySlot.get(slot.id)
    if (!assignment?.employeeName) return `*${slot.label}*`
    let text = `${assignment.employeeName} (${withEnd ? `${slot.startTime}-${slot.endTime}` : slot.startTime})`
    if (assignment.internshipNote) text += ` + ${internshipText(assignment)}`
    return text
  }
  for (let dow = 0; dow < 7; dow++) {
    const daySlots = slots.filter(slot => slot.dayOfWeek === dow).sort((a, b) => a.sortOrder - b.sortOrder)
    if (daySlots.length === 0) continue
    lines.push(`${DAY_NAMES[dow]}:`)
    const main = daySlots.filter(slot => slot.group === 'main').map(slot => part(slot, false))
    if (main.length) lines.push(main.join(', '))
    const kitchen = daySlots.filter(slot => slot.group === 'kitchen').map(slot => part(slot, true))
    if (kitchen.length) lines.push(`מטבח: ${kitchen.join(', ')}`)
    const support = daySlots.filter(slot => slot.group === 'support').map(slot => part(slot, false))
    if (support.length) lines.push(`תגבור: ${support.join(', ')}`)
    const duty = daySlots
      .filter(slot => slot.group === 'duty' && bySlot.get(slot.id)?.employeeName)
      .map(slot => `${bySlot.get(slot.id)!.employeeName} (${slot.startTime})`)
    if (duty.length) lines.push(`אחמ"ש: ${duty.join(', ')}`)
    lines.push('')
  }
  return lines.join('\n').trim()
}

/**
 * Arrangement problems: two slots on one day, three evenings in a row,
 * and a late close followed by an early opening.
 */
export function arrangementWarnings(
  slots: WeekSlot[],
  assignments: ScheduleAssignment[],
  workers: { id: string; name: string }[],
): string[] {
  const warnings: string[] = []
  const firstName = (id: string) => (workers.find(worker => worker.id === id)?.name ?? '').split(' ')[0] || '?'
  const slotOf = (id: string) => slots.find(slot => slot.id === id)

  const perDay = new Map<string, number>()
  for (const assignment of assignments) {
    const slot = slotOf(assignment.slotId)
    if (!assignment.employeeId || !slot) continue
    const key = `${slot.dayOfWeek}|${assignment.employeeId}`
    perDay.set(key, (perDay.get(key) ?? 0) + 1)
  }
  for (const [key, count] of perDay) {
    if (count < 2) continue
    const [dow, workerId] = key.split('|')
    warnings.push(`${firstName(workerId)} משובץ ${count}× ביום ${DAY_NAMES[Number(dow)]}`)
  }

  const isLateClose = (label: string) => label.includes('ערב') && (label.includes('תגבור') || label.includes('משמרת') || label.trim() === 'ערב')
  const isEarlyOpen = (label: string) => label.includes('בוקר') || label.includes('פתיחה')

  for (const worker of workers) {
    const workerSlots = assignments
      .filter(assignment => assignment.employeeId === worker.id)
      .map(assignment => slotOf(assignment.slotId))
      .filter((slot): slot is WeekSlot => !!slot)

    const evenings = [...new Set(workerSlots.filter(slot => slot.label.includes('ערב')).map(slot => slot.dayOfWeek))].sort((a, b) => a - b)
    let streak = 1
    for (let index = 1; index < evenings.length; index++) {
      streak = evenings[index] === evenings[index - 1] + 1 ? streak + 1 : 1
      if (streak >= 3) {
        warnings.push(`${firstName(worker.id)} משובץ ${streak} ערבים רצופים`)
        break
      }
    }

    const lateDays = new Set(workerSlots.filter(slot => isLateClose(slot.label)).map(slot => slot.dayOfWeek))
    const earlyDays = new Set(workerSlots.filter(slot => isEarlyOpen(slot.label)).map(slot => slot.dayOfWeek))
    for (const day of lateDays) {
      const next = (day + 1) % 7
      if (earlyDays.has(next)) {
        warnings.push(`${firstName(worker.id)} סוגר ביום ${DAY_NAMES[day]} ופותח מוקדם למחרת (${DAY_NAMES[next]})`)
      }
    }
  }
  return warnings
}
