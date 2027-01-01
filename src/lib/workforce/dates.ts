function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export function toDateString(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Before 08:00 it is still yesterday's shift for workers reporting after midnight. */
export function shiftDateToday(now = new Date()): string {
  const date = new Date(now)
  if (date.getHours() < 8) date.setDate(date.getDate() - 1)
  return toDateString(date)
}

export function currentTime(now = new Date()): string {
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`
}

export function currentMonth(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
}

export function monthName(month: string): string {
  const [year, value] = month.split('-').map(Number)
  return new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric' }).format(new Date(year, value - 1, 1))
}

/** The last `count` months, newest first. */
export function recentMonths(count = 24, now = new Date()): string[] {
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - index, 1)
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`
  })
}

/** Months from `back` before to `ahead` after the current one. */
export function monthsAround(back = 6, ahead = 6, now = new Date()): string[] {
  const result: string[] = []
  for (let offset = -back; offset <= ahead; offset++) {
    const date = new Date(now.getFullYear(), now.getMonth() + offset, 1)
    result.push(`${date.getFullYear()}-${pad(date.getMonth() + 1)}`)
  }
  return result
}

/** 4.12 */
export function shortDate(date: string): string {
  const [, month, day] = date.split('-').map(Number)
  return `${day}.${month}`
}

/** 04.12.26, יום שישי */
export function dateWithDay(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  const dow = new Date(year, month - 1, day).getDay()
  const days = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']
  return `${pad(day)}.${pad(month)}.${String(year).slice(2)}, יום ${days[dow]}`
}

/** "8 שעות" */
export function hoursLabel(startTime: string, endTime: string): string {
  const [sh, sm] = startTime.split(':').map(Number)
  const [eh, em] = endTime.split(':').map(Number)
  let minutes = eh * 60 + em - (sh * 60 + sm)
  if (minutes < 0) minutes += 24 * 60
  const hours = minutes / 60
  return `${hours % 1 === 0 ? hours : hours.toFixed(1)} שעות`
}

/** A new entry goes into the month on screen: its last day for a past month, else today. */
export function defaultEntryDate(activeMonth: string, today = shiftDateToday()): string {
  if (!activeMonth || activeMonth >= today.slice(0, 7)) return today
  const [year, month] = activeMonth.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${activeMonth}-${String(lastDay).padStart(2, '0')}`
}
