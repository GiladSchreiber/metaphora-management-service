import { isOwner, splitShiftHours, type ShabbatTimes, type WorkerPay } from './pay'
import type { HolidayPeriod, Shift } from './types'

const round1 = (value: number) => Math.round(value * 10) / 10

/**
 * The monthly hours sheet for the accountant, one row per worker.
 * Columns run from the total to the name, like the Baroque export, so the name
 * ends up on the right when the file opens in Excel.
 * An owner is paid only the global entries, so their hours and shifts are left empty.
 * Each named 200% holiday gets its own column. "שעות חג" (150%) appears only when someone has such hours.
 */
export function buildPayrollTable(input: {
  title: string
  pay: WorkerPay[]
  /** Shifts of the exported period. */
  shifts: Shift[]
  holidays: HolidayPeriod[]
  getTimes: ShabbatTimes
}): (string | number)[][] {
  const { title, pay, shifts, holidays, getTimes } = input

  const byName = new Map<string, HolidayPeriod[]>()
  for (const period of holidays) {
    if (period.rate !== '200') continue
    const name = period.label?.trim() || 'חג 200%'
    byName.set(name, [...(byName.get(name) ?? []), period])
  }

  const hoursByName = new Map<string, Map<string, number>>()
  for (const [name, periods] of byName) {
    const perWorker = new Map<string, number>()
    for (const { worker } of pay) {
      if (isOwner(worker)) continue
      let hours = 0
      for (const shift of shifts) {
        if (shift.employeeId !== worker.id) continue
        const { fridayStartMins, saturdayEndMins } = getTimes(shift.date)
        hours += splitShiftHours(shift.date, shift.startTime, shift.endTime, shift.type, fridayStartMins, saturdayEndMins, periods).holiday
      }
      if (hours > 0) perWorker.set(worker.id, hours)
    }
    if (perWorker.size > 0) hoursByName.set(name, perWorker)
  }
  const holidayNames = [...hoursByName.keys()]
  const showHoliday150 = pay.some(item => !isOwner(item.worker) && item.holidayAll - item.holiday > 0.0001)

  const headers = [
    'סה"כ',
    'מוניות שבת',
    'נסיעות',
    'גלובאלי',
    'סה"כ שכר שעתי',
    ...(showHoliday150 ? ['שעות חג'] : []),
    ...holidayNames,
    'שעות שבת',
    'שעות רגילות',
    'משמרות',
    'ת.ז.',
    'שם',
  ]
  const rows = pay.map(item => {
    const owner = isOwner(item.worker)
    const hours = (value: number) => (owner ? '' : value)
    return [
      Math.round(item.salary),
      Math.round(item.taxi),
      Math.round(item.nesia),
      Math.round(item.global),
      hours(Math.round(item.hourlySalary)),
      ...(showHoliday150 ? [hours(round1(item.holidayAll - item.holiday))] : []),
      ...holidayNames.map(name => hours(round1(hoursByName.get(name)?.get(item.worker.id) ?? 0))),
      hours(round1(item.weekend)),
      hours(round1(item.regular + item.support)),
      hours(item.shiftCount),
      item.worker.idNumber,
      item.worker.name,
    ]
  })
  return [[title], [], headers, ...rows]
}

function csvCell(value: string | number): string {
  const text = String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** CSV with a UTF-8 byte order mark, so Excel shows Hebrew correctly. */
export function toCsv(table: (string | number)[][]): string {
  return '﻿' + table.map(row => row.map(csvCell).join(',')).join('\r\n')
}

export function downloadCsv(fileName: string, csv: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
