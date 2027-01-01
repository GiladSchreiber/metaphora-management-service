import type { HolidayPeriod, Shift, ShiftType, Worker } from './types'

/**
 * Pay rules, ported unchanged from the Baroque worker service.
 * Change the numbers here if Metaphora pays differently.
 */
export const PAY_RULES = {
  /** Shabbat and holiday hours are paid as multiples of minimum wage. */
  minimumWage: 35.4,
  /** Hourly wage a new worker starts at. */
  defaultWage: 40,
  /** Workers get this part of the tips, shared by the hours worked together. The rest goes to the business. */
  workerTipShare: 0.7,
  /** Flat hourly rate for weekday shift-lead (אחמ"ש) hours. */
  supportHourlyRate: 50,
  /** Travel per worked shift, unless an admin sets a monthly amount. */
  travelPerShift: 8,
  /** Default Shabbat window when no month is set. */
  defaultFridayStart: '14:00',
  defaultSaturdayEnd: '20:00',
} as const

export const SHABBAT_RATE = PAY_RULES.minimumWage * 1.5
export const HOLIDAY_RATE = PAY_RULES.minimumWage * 2

export const SHIFT_TYPE_LABELS: Record<ShiftType, string> = {
  morning: 'בוקר',
  afternoon: 'צהריים',
  evening: 'ערב',
  support: 'אחמ"ש',
  manager: 'פיק',
  overlap: 'חפיפה',
  general: 'כללי',
  global: 'גלובלי',
  taxi: 'מוניות',
  cashier: 'נתוני קופה בלבד',
  nesia: 'נסיעות',
}

/** Entries with a fixed amount or register data only, no paid hours. */
export function isFlatShift(type: ShiftType): boolean {
  return type === 'global' || type === 'taxi' || type === 'cashier' || type === 'nesia'
}

/** Shift types that never share a tip pool. */
const TIP_INELIGIBLE = new Set<ShiftType>(['support', 'overlap', 'global', 'taxi', 'cashier', 'nesia'])

export interface HourSplit {
  regular: number
  shabbat: number
  holiday: number
  support: number
  /** Reporting only: Friday/Saturday hours outside holidays. */
  weekend: number
  /** Reporting only: all holiday hours, 150% and 200%. */
  holidayAll: number
}

export const NO_HOURS: HourSplit = { regular: 0, shabbat: 0, holiday: 0, support: 0, weekend: 0, holidayAll: 0 }

export function toMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map(Number)
  return hours * 60 + minutes
}

/** Shift length in minutes. An end time at or before the start crosses midnight. */
export function shiftMinutes(startTime: string, endTime: string): number {
  const start = toMinutes(startTime)
  let end = toMinutes(endTime)
  if (end <= start) end += 24 * 60
  return end - start
}

// Classify [startMs, endMs] into regular and Shabbat minutes, one calendar day at a time.
function classifyNonHolidayMinutes(
  startMs: number,
  endMs: number,
  fridayStartMins: number,
  saturdayEndMins: number,
): { regular: number; shabbat: number } {
  let regular = 0
  let shabbat = 0
  let cursor = startMs
  while (cursor < endMs) {
    const dt = new Date(cursor)
    const dayStart = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime()
    // Next midnight from the calendar, not dayStart + 24h: a DST fall-back day is 25 hours long.
    const dayEnd = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + 1).getTime()
    if (dayEnd <= cursor) break
    const segmentEnd = Math.min(endMs, dayEnd)
    const segStartMin = (cursor - dayStart) / 60000
    const segEndMin = (segmentEnd - dayStart) / 60000
    const segmentMinutes = segEndMin - segStartMin
    const dow = dt.getDay()
    if (dow === 5) {
      const regularMinutes = Math.max(0, Math.min(segEndMin, fridayStartMins) - segStartMin)
      regular += regularMinutes
      shabbat += Math.max(0, segmentMinutes - regularMinutes)
    } else if (dow === 6) {
      const shabbatMinutes = Math.max(0, Math.min(segEndMin, saturdayEndMins) - segStartMin)
      shabbat += shabbatMinutes
      regular += Math.max(0, segmentMinutes - shabbatMinutes)
    } else {
      regular += segmentMinutes
    }
    cursor = dayEnd
  }
  return { regular, shabbat }
}

/**
 * Split a shift into pay buckets.
 * shabbat = weekend hours + 150% holiday hours (paid 1.5× minimum wage).
 * holiday = 200% holiday hours (paid 2× minimum wage).
 * A shift-lead (support) shift puts its weekday hours in the support bucket.
 */
export function splitShiftHours(
  date: string,
  startTime: string,
  endTime: string,
  type: ShiftType,
  fridayStartMins = toMinutes(PAY_RULES.defaultFridayStart),
  saturdayEndMins = toMinutes(PAY_RULES.defaultSaturdayEnd),
  holidayPeriods: HolidayPeriod[] = [],
): HourSplit {
  if (isFlatShift(type)) return { ...NO_HOURS }

  const shiftStartMs = new Date(`${date}T${startTime}:00`).getTime()
  const shiftEndMs = shiftStartMs + shiftMinutes(startTime, endTime) * 60000

  const raw: { start: number; end: number; rate: HolidayPeriod['rate'] }[] = []
  for (const period of holidayPeriods) {
    const periodStart = new Date(`${period.startDate}T${period.startTime}:00`).getTime()
    const periodEnd = new Date(`${period.endDate}T${period.endTime}:00`).getTime()
    const overlapStart = Math.max(shiftStartMs, periodStart)
    const overlapEnd = Math.min(shiftEndMs, periodEnd)
    if (overlapEnd > overlapStart) raw.push({ start: overlapStart, end: overlapEnd, rate: period.rate })
  }
  raw.sort((a, b) => a.start - b.start)
  const intervals: typeof raw = []
  for (const interval of raw) {
    const last = intervals[intervals.length - 1]
    if (!last || interval.start >= last.end) {
      intervals.push({ ...interval })
    } else {
      last.end = Math.max(last.end, interval.end)
      if (interval.rate === '200') last.rate = '200'
    }
  }

  let holiday200Minutes = 0
  let holiday150Minutes = 0
  for (const interval of intervals) {
    const minutes = (interval.end - interval.start) / 60000
    if (interval.rate === '200') holiday200Minutes += minutes
    else holiday150Minutes += minutes
  }

  const gaps: { start: number; end: number }[] = []
  let cursor = shiftStartMs
  for (const interval of intervals) {
    if (interval.start > cursor) gaps.push({ start: cursor, end: interval.start })
    cursor = interval.end
  }
  if (cursor < shiftEndMs) gaps.push({ start: cursor, end: shiftEndMs })

  let regularMinutes = 0
  let shabbatMinutes = 0
  for (const gap of gaps) {
    const split = classifyNonHolidayMinutes(gap.start, gap.end, fridayStartMins, saturdayEndMins)
    regularMinutes += split.regular
    shabbatMinutes += split.shabbat
  }

  const regular = regularMinutes / 60
  const weekend = shabbatMinutes / 60
  const holiday150 = holiday150Minutes / 60
  const holiday200 = holiday200Minutes / 60
  const result: HourSplit = {
    regular,
    shabbat: weekend + holiday150,
    holiday: holiday200,
    support: 0,
    weekend,
    holidayAll: holiday150 + holiday200,
  }
  if (type === 'support') return { ...result, regular: 0, support: regular }
  return result
}

/** Wage on a date: the previous wage applies before a recorded raise. */
export function resolveWage(
  worker: Pick<Worker, 'hourlyWage' | 'wageFrom' | 'prevWage'>,
  date: string,
): number {
  if (worker.wageFrom && worker.prevWage != null && date < worker.wageFrom) return worker.prevWage
  return worker.hourlyWage
}

/** Overlap (חפיפה) hours are paid minimum wage. Other types use the worker's wage. */
export function regularHourRate(
  type: ShiftType,
  worker: Pick<Worker, 'hourlyWage' | 'wageFrom' | 'prevWage'>,
  date: string,
): number {
  if (type === 'overlap') return PAY_RULES.minimumWage
  return resolveWage(worker, date)
}

/**
 * salary = regularPay + shabbat × 1.5 min wage + holiday × 2 min wage
 *        + support × support rate + tips (the worker's 70%)
 */
export function salaryFromParts(parts: {
  regularPay: number
  shabbat: number
  holiday: number
  support: number
  tips: number
}): number {
  return (
    parts.regularPay
    + parts.shabbat * SHABBAT_RATE
    + parts.holiday * HOLIDAY_RATE
    + parts.support * PAY_RULES.supportHourlyRate
    + parts.tips
  )
}

export function calcSalary(
  regular: number,
  shabbat: number,
  support: number,
  tips: number,
  hourlyWage: number,
  holiday = 0,
): number {
  return salaryFromParts({ regularPay: regular * hourlyWage, shabbat, holiday, support, tips })
}

/**
 * Tips per date: date → (worker id → tips received that date).
 *
 * Tips reported on a shift form a pool shared by every tip-eligible shift that
 * overlaps its time window, in proportion to the overlap. Overlap uses absolute
 * times, so a shift that crosses midnight pools with the rest of that night.
 * Each share is credited to the date of the receiving worker's own shift.
 * Pass all shifts so pools at month boundaries are complete.
 */
export function buildTipMap(allShifts: Shift[]): Map<string, Map<string, number>> {
  const result = new Map<string, Map<string, number>>()
  const add = (date: string, workerId: string, amount: number) => {
    let byWorker = result.get(date)
    if (!byWorker) { byWorker = new Map(); result.set(date, byWorker) }
    byWorker.set(workerId, (byWorker.get(workerId) ?? 0) + amount)
  }

  const eligible = allShifts
    .filter(shift => !TIP_INELIGIBLE.has(shift.type))
    .map(shift => {
      const startMs = new Date(`${shift.date}T${shift.startTime}:00`).getTime()
      return {
        date: shift.date,
        workerId: shift.employeeId,
        tips: shift.tips ?? 0,
        startMs,
        endMs: startMs + shiftMinutes(shift.startTime, shift.endTime) * 60000,
      }
    })

  for (const pool of eligible) {
    if (pool.tips <= 0) continue
    const parts: { date: string; workerId: string; minutes: number }[] = []
    let totalMinutes = 0
    for (const other of eligible) {
      const overlap = Math.min(other.endMs, pool.endMs) - Math.max(other.startMs, pool.startMs)
      if (overlap > 0) {
        const minutes = overlap / 60000
        parts.push({ date: other.date, workerId: other.workerId, minutes })
        totalMinutes += minutes
      }
    }
    if (totalMinutes === 0) continue
    for (const part of parts) add(part.date, part.workerId, pool.tips * (part.minutes / totalMinutes))
  }
  return result
}

export type ShabbatTimes = (date: string) => { fridayStartMins: number; saturdayEndMins: number }

/**
 * An owner (position בעלים, e.g. Ariel) is paid only by the global entries an admin adds.
 * Their hours are kept for reference but not paid, and their share of the tips, training
 * shifts included, goes to the business instead of the other workers.
 */
export function isOwner(worker: Pick<Worker, 'roles'> | undefined): boolean {
  return worker?.roles.includes('owner') === true
}

/** The worker's tips for a date: 70% of their share of the pools, nothing for an owner. */
function workerTipsOn(
  date: string,
  worker: Pick<Worker, 'id' | 'roles'>,
  tipMap: Map<string, Map<string, number>>,
): number {
  if (isOwner(worker)) return 0
  return (tipMap.get(date)?.get(worker.id) ?? 0) * PAY_RULES.workerTipShare
}

/** Hours and pay of one shift. Tips are the worker's part for that date. */
export function shiftPay(
  shift: Shift,
  worker: Pick<Worker, 'id' | 'hourlyWage' | 'wageFrom' | 'prevWage' | 'roles'> | undefined,
  tipMap: Map<string, Map<string, number>>,
  getTimes: ShabbatTimes,
  holidayPeriods: HolidayPeriod[],
): { hours: HourSplit; tips: number; salary: number; isFlat: boolean; ownerHours: boolean } {
  if (isFlatShift(shift.type)) {
    const salary = shift.type === 'cashier' ? 0 : shift.amount ?? 0
    return { hours: { ...NO_HOURS }, tips: 0, salary, isFlat: true, ownerHours: false }
  }
  const { fridayStartMins, saturdayEndMins } = getTimes(shift.date)
  const hours = splitShiftHours(shift.date, shift.startTime, shift.endTime, shift.type, fridayStartMins, saturdayEndMins, holidayPeriods)
  // An owner's hours are shown but not paid: their pay is the global entries.
  if (!worker || isOwner(worker)) return { hours, tips: 0, salary: 0, isFlat: false, ownerHours: isOwner(worker) }
  const tips = workerTipsOn(shift.date, worker, tipMap)
  const wage = regularHourRate(shift.type, worker, shift.date)
  return { hours, tips, salary: calcSalary(hours.regular, hours.shabbat, hours.support, tips, wage, hours.holiday), isFlat: false, ownerHours: false }
}

export interface WorkerPay {
  worker: Worker
  regular: number
  shabbat: number
  holiday: number
  support: number
  weekend: number
  holidayAll: number
  tips: number
  global: number
  taxi: number
  shiftCount: number
  hourlySalary: number
  /** Travel: per-shift default, or the monthly amount an admin set. */
  nesia: number
  salary: number
}

/** Pay of one worker for a period. Pass only that worker's shifts for the period. */
export function aggregateShifts(
  shifts: Shift[],
  worker: Worker,
  tipMap: Map<string, Map<string, number>>,
  getTimes: ShabbatTimes,
  holidayPeriods: HolidayPeriod[],
): WorkerPay {
  const owner = isOwner(worker)
  let regular = 0, shabbat = 0, holiday = 0, support = 0, weekend = 0, holidayAll = 0
  let globalAmount = 0, taxiAmount = 0, shiftCount = 0, regularPay = 0
  let nesiaOverride: number | null = null

  for (const shift of shifts) {
    if (shift.type === 'global') globalAmount += shift.amount ?? 0
    else if (shift.type === 'taxi') taxiAmount += shift.amount ?? 0
    else if (shift.type === 'nesia') nesiaOverride = shift.amount ?? 0
    else if (shift.type === 'cashier') continue
    else {
      const { fridayStartMins, saturdayEndMins } = getTimes(shift.date)
      const hours = splitShiftHours(shift.date, shift.startTime, shift.endTime, shift.type, fridayStartMins, saturdayEndMins, holidayPeriods)
      regular += hours.regular
      regularPay += hours.regular * regularHourRate(shift.type, worker, shift.date)
      shabbat += hours.shabbat
      holiday += hours.holiday
      support += hours.support
      weekend += hours.weekend
      holidayAll += hours.holidayAll
      shiftCount++
    }
  }

  let tips = 0
  const workedDates = new Set(shifts.filter(shift => !isFlatShift(shift.type)).map(shift => shift.date))
  for (const date of workedDates) tips += workerTipsOn(date, worker, tipMap)

  // An owner's hours are not paid, and get no automatic travel: only what an admin enters (global).
  const hourlySalary = owner ? 0 : salaryFromParts({ regularPay, shabbat, holiday, support, tips })
  const nesia = nesiaOverride ?? (owner ? 0 : shiftCount * PAY_RULES.travelPerShift)

  return {
    worker,
    regular, shabbat, holiday, support, weekend, holidayAll, tips,
    global: globalAmount,
    taxi: taxiAmount,
    shiftCount,
    hourlySalary,
    nesia,
    salary: hourlySalary + globalAmount + taxiAmount + nesia,
  }
}

/**
 * Tips of a period that stay with the business: the business part (30%) of every pool,
 * and the owners' shares. Pass all shifts (for whole pools) and the period's dates.
 */
export function businessTips(
  allShifts: Shift[],
  workers: Pick<Worker, 'id' | 'roles'>[],
  inPeriod: (date: string) => boolean,
): number {
  const tipMap = buildTipMap(allShifts)
  const owners = new Set(workers.filter(isOwner).map(worker => worker.id))
  let total = 0
  for (const [date, byWorker] of tipMap) {
    if (!inPeriod(date)) continue
    for (const [workerId, share] of byWorker) {
      total += owners.has(workerId) ? share : share * (1 - PAY_RULES.workerTipShare)
    }
  }
  return total
}

/** Shabbat window for a date: the month's setting, else the latest earlier month, else the default. */
export function shabbatTimesFor(settings: { month: string; fridayStart: string; saturdayEnd: string }[]): ShabbatTimes {
  const sorted = [...settings].sort((a, b) => b.month.localeCompare(a.month))
  return date => {
    const month = date.slice(0, 7)
    const setting = sorted.find(item => item.month <= month)
    return {
      fridayStartMins: toMinutes(setting?.fridayStart ?? PAY_RULES.defaultFridayStart),
      saturdayEndMins: toMinutes(setting?.saturdayEnd ?? PAY_RULES.defaultSaturdayEnd),
    }
  }
}

// ---------------------------------------------------------------------------
// Income
// ---------------------------------------------------------------------------

function effectiveEndMinutes(shift: Pick<Shift, 'startTime' | 'endTime'>): number {
  return toMinutes(shift.startTime) + shiftMinutes(shift.startTime, shift.endTime)
}

/**
 * One register report per day: the shift with revenue that ended last.
 * The last closer reports the day's cumulative X, so earlier reports are not added.
 */
export function dailyIncome(shifts: Shift[], month = ''): Shift[] {
  const byDate = new Map<string, Shift>()
  for (const shift of shifts) {
    if (shift.revenue == null || (month && !shift.date.startsWith(month))) continue
    const existing = byDate.get(shift.date)
    if (!existing || effectiveEndMinutes(shift) > effectiveEndMinutes(existing)) byDate.set(shift.date, shift)
  }
  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date))
}

/** All tips reported per date, before they are shared. */
export function tipsByDate(shifts: Shift[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const shift of shifts) map.set(shift.date, (map.get(shift.date) ?? 0) + (shift.tips ?? 0))
  return map
}

// ---------------------------------------------------------------------------
// Edit window and WhatsApp text
// ---------------------------------------------------------------------------

/** A worker can edit a report until the end of the day after they sent it. */
export function isWithinEditWindow(submittedAt: string, now = Date.now()): boolean {
  const sent = new Date(submittedAt)
  const endOfNextDay = new Date(sent.getFullYear(), sent.getMonth(), sent.getDate() + 1, 23, 59, 59, 999)
  return now <= endOfNextDay.getTime()
}

/** First name, plus the last-name initial when another worker has the same first name. */
export function displayFirstName(fullName: string, allNames: string[]): string {
  const parts = fullName.trim().split(/\s+/)
  const first = parts[0] ?? ''
  const duplicate = allNames.some(name => name !== fullName && name.trim().split(/\s+/)[0] === first)
  if (!duplicate || parts.length < 2) return first
  return `${first} ${parts[1][0]}.`
}

export function formatAmount(amount: number): string {
  return Math.round(amount).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

export function formatHours(hours: number): string {
  if (hours === 0) return '—'
  return hours % 1 === 0 ? String(hours) : hours.toFixed(1)
}

/** X divided by the number of transactions, or null when either is missing. */
export function averagePerTransaction(revenue: number | null | undefined, transactions: number | null | undefined): number | null {
  if (revenue == null || !transactions) return null
  return revenue / transactions
}

/** Average amounts keep one decimal when it matters (e.g. 47.5). */
export function formatAverage(amount: number): string {
  const rounded = Math.round(amount * 10) / 10
  return rounded % 1 === 0 ? formatAmount(rounded) : rounded.toFixed(1)
}

/** The text copied after a report, for the team WhatsApp group. */
export function buildShiftMessage(input: Omit<Shift, 'id' | 'submittedAt' | 'employeeId'>, workerName: string): string {
  const hours = isFlatShift(input.type) ? 0 : shiftMinutes(input.startTime, input.endTime) / 60
  const hoursText = hours % 1 === 0 ? String(hours) : hours.toFixed(1)
  const dateText = new Intl.DateTimeFormat('he-IL', { weekday: 'long', day: 'numeric', month: 'long' })
    .format(new Date(`${input.date}T00:00:00`))
  const lines = [
    `📋 ${dateText}`,
    workerName,
    SHIFT_TYPE_LABELS[input.type],
    ...(hours > 0 ? [`${hoursText} שעות (${input.startTime}–${input.endTime})`] : []),
  ]
  const hasSplitTip = input.tipsCash != null || input.tipsCredit != null
  if (input.revenue != null || input.cash != null || input.credit != null || input.tips != null || input.transactions != null) {
    lines.push('', 'פרטי קופה:')
    if (input.revenue != null) lines.push(`סה"כ: ₪${formatAmount(input.revenue)}`)
    if (input.credit != null) lines.push(`אשראי: ₪${formatAmount(input.credit)}`)
    if (input.cash != null) lines.push(`מזומן: ₪${formatAmount(input.cash)}`)
    if (hasSplitTip) {
      lines.push(`טיפ במזומן: ₪${formatAmount(input.tipsCash ?? 0)}`)
      lines.push(`טיפ באשראי: ₪${formatAmount(input.tipsCredit ?? 0)}`)
    } else if (input.tips != null) {
      lines.push(`טיפ: ₪${formatAmount(input.tips)}`)
    }
    if (input.transactions != null) lines.push(`עסקאות: ${input.transactions}`)
    const average = averagePerTransaction(input.revenue, input.transactions)
    if (average != null) lines.push(`ממוצע לעסקה: ₪${formatAverage(average)}`)
  }
  return lines.join('\n')
}
