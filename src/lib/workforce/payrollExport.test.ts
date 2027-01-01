import { describe, expect, it } from 'vitest'
import { aggregateShifts, buildTipMap, shabbatTimesFor } from './pay'
import { buildPayrollTable, toCsv } from './payrollExport'
import type { HolidayPeriod, Shift, Worker } from './types'

function worker(id: string, name: string): Worker {
  return {
    id, name, email: `${id}@x.com`, roles: ['employee'], status: 'active',
    hourlyWage: 40, wageFrom: null, prevWage: null,
    idNumber: `id-${id}`, phone: '', bankNumber: '', bankBranch: '', bankAccount: '', createdAt: '',
  }
}

let sequence = 0
function shift(values: Partial<Shift> & Pick<Shift, 'employeeId' | 'date' | 'startTime' | 'endTime'>): Shift {
  return { id: `s${++sequence}`, type: 'general', submittedAt: '2026-05-01T00:00:00Z', ...values }
}

const getTimes = shabbatTimesFor([])

function table(workers: Worker[], shifts: Shift[], holidays: HolidayPeriod[]) {
  const tipMap = buildTipMap(shifts)
  const pay = workers.map(item => aggregateShifts(shifts.filter(s => s.employeeId === item.id), item, tipMap, getTimes, holidays))
  return buildPayrollTable({ title: 'מאי 2026', pay, shifts, holidays, getTimes })
}

describe('buildPayrollTable', () => {
  it('has the title, an empty row, and the Baroque columns without holidays', () => {
    const result = table([worker('a', 'דנה')], [shift({ employeeId: 'a', date: '2026-05-04', startTime: '09:00', endTime: '14:00' })], [])
    expect(result[0]).toEqual(['מאי 2026'])
    expect(result[1]).toEqual([])
    expect(result[2]).toEqual(['סה"כ', 'מוניות שבת', 'נסיעות', 'גלובאלי', 'סה"כ שכר שעתי', 'שעות שבת', 'שעות רגילות', 'משמרות', 'ת.ז.', 'שם'])
    expect(result[3]).toEqual([208, 0, 8, 0, 200, 0, 5, 1, 'id-a', 'דנה'])
  })

  it('shows only the global amount for an owner, with no hours', () => {
    const owner = { ...worker('o', 'אריאל'), roles: ['admin', 'owner'] as Worker['roles'] }
    const result = table([owner], [
      shift({ employeeId: 'o', date: '2026-05-04', startTime: '09:00', endTime: '14:00' }),
      shift({ employeeId: 'o', date: '2026-05-01', startTime: '00:00', endTime: '00:00', type: 'global', amount: 6000 }),
    ], [])
    expect(result[3]).toEqual([6000, 0, 0, 6000, '', '', '', '', 'id-o', 'אריאל'])
  })

  it('adds a column per named 200% holiday and a 150% column when used', () => {
    const holidays: HolidayPeriod[] = [
      { id: 'h1', startDate: '2026-05-04', startTime: '00:00', endDate: '2026-05-04', endTime: '23:59', rate: '200', label: 'פסח' },
      { id: 'h2', startDate: '2026-05-06', startTime: '00:00', endDate: '2026-05-06', endTime: '23:59', rate: '150' },
      { id: 'h3', startDate: '2026-05-20', startTime: '00:00', endDate: '2026-05-20', endTime: '23:59', rate: '200', label: 'שבועות' },
    ]
    const result = table(
      [worker('a', 'דנה'), worker('b', 'רון')],
      [
        shift({ employeeId: 'a', date: '2026-05-04', startTime: '09:00', endTime: '12:00' }),
        shift({ employeeId: 'b', date: '2026-05-06', startTime: '09:00', endTime: '11:00' }),
      ],
      holidays,
    )
    // No one worked שבועות, so it has no column.
    expect(result[2]).toEqual(['סה"כ', 'מוניות שבת', 'נסיעות', 'גלובאלי', 'סה"כ שכר שעתי', 'שעות חג', 'פסח', 'שעות שבת', 'שעות רגילות', 'משמרות', 'ת.ז.', 'שם'])
    expect(result[3].slice(5, 7)).toEqual([0, 3])
    expect(result[4].slice(5, 7)).toEqual([2, 0])
  })
})

describe('toCsv', () => {
  it('starts with a byte order mark and quotes cells with quotes or commas', () => {
    const csv = toCsv([['סה"כ', 'a,b', 3]])
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    expect(csv.slice(1)).toBe('"סה""כ","a,b",3')
  })
})
