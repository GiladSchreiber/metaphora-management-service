// Israel time, so the DST fall-back day (2026-10-25) is really 25 hours long.
const g = globalThis as unknown as { process?: { env: Record<string, string | undefined> } }
if (g.process) g.process.env.TZ = 'Asia/Jerusalem'

import { describe, expect, it } from 'vitest'
import {
  aggregateShifts, averagePerTransaction, buildShiftMessage, buildTipMap, businessTips, calcSalary, dailyIncome, HOLIDAY_RATE, isWithinEditWindow,
  PAY_RULES, resolveWage, SHABBAT_RATE, shabbatTimesFor, shiftPay, splitShiftHours,
} from './pay'
import type { Shift, Worker } from './types'

let sequence = 0
function shift(values: Partial<Shift> & Pick<Shift, 'employeeId' | 'startTime' | 'endTime' | 'type'>): Shift {
  return { id: `s${++sequence}`, date: '2026-05-04', submittedAt: '2026-05-04T10:00:00Z', ...values }
}

function worker(values: Partial<Worker> = {}): Worker {
  return {
    id: 'A', name: 'א', email: 'a@x.com', roles: ['employee'], status: 'active',
    hourlyWage: 40, wageFrom: null, prevWage: null,
    idNumber: '', phone: '', bankNumber: '', bankBranch: '', bankAccount: '', createdAt: '',
    ...values,
  }
}

const getTimes = shabbatTimesFor([])

/** Tips of one date, per worker. */
function tipsOn(shifts: Shift[], date = '2026-05-04') {
  return buildTipMap(shifts).get(date) ?? new Map<string, number>()
}

describe('splitShiftHours', () => {
  it('weekday — all hours are regular', () => {
    const h = splitShiftHours('2026-05-04', '09:00', '16:00', 'general')
    expect(h.regular).toBeCloseTo(7)
    expect(h.shabbat).toBe(0)
  })

  it('friday — before 14:00 regular, after shabbat', () => {
    const h = splitShiftHours('2026-05-01', '10:00', '18:00', 'general')
    expect(h.regular).toBeCloseTo(4)
    expect(h.shabbat).toBeCloseTo(4)
  })

  it('saturday — before 20:00 shabbat, after regular', () => {
    const h = splitShiftHours('2026-05-02', '11:00', '22:00', 'general')
    expect(h.shabbat).toBeCloseTo(9)
    expect(h.regular).toBeCloseTo(2)
  })

  it('uses the Shabbat window passed in', () => {
    const h = splitShiftHours('2026-05-01', '10:00', '18:00', 'general', 16 * 60, 20 * 60)
    expect(h.regular).toBeCloseTo(6)
    expect(h.shabbat).toBeCloseTo(2)
  })

  it('support — weekday hours go to support, Shabbat hours stay Shabbat', () => {
    const weekday = splitShiftHours('2026-05-04', '09:00', '14:00', 'support')
    expect(weekday.support).toBeCloseTo(5)
    expect(weekday.regular).toBe(0)
    const saturday = splitShiftHours('2026-05-02', '09:00', '14:00', 'support')
    expect(saturday.shabbat).toBeCloseTo(5)
    expect(saturday.support).toBe(0)
  })

  it('fixed-amount and register-only entries have no hours', () => {
    for (const type of ['global', 'taxi', 'cashier', 'nesia'] as const) {
      const h = splitShiftHours('2026-05-04', '00:00', '00:00', type)
      expect(h.regular + h.shabbat + h.support + h.holiday).toBe(0)
    }
  })

  it('crossing midnight adds 24 hours to the end', () => {
    expect(splitShiftHours('2026-05-04', '21:00', '01:00', 'evening').regular).toBeCloseTo(4)
  })

  it('saturday crossing midnight — shabbat until 20:00, then regular', () => {
    const h = splitShiftHours('2026-05-02', '11:00', '00:30', 'general')
    expect(h.shabbat).toBeCloseTo(9)
    expect(h.regular).toBeCloseTo(4.5)
  })

  it('holiday on Saturday — 200% hours go to holiday, not weekend', () => {
    const holiday = [{ id: 'h1', startDate: '2026-05-02', startTime: '00:00', endDate: '2026-05-02', endTime: '23:59', rate: '200' as const }]
    const h = splitShiftHours('2026-05-02', '11:00', '18:00', 'general', 14 * 60, 20 * 60, holiday)
    expect(h.weekend).toBe(0)
    expect(h.holidayAll).toBeCloseTo(7)
    expect(h.shabbat).toBe(0)
    expect(h.holiday).toBeCloseTo(7)
  })

  it('150% holiday — paid as Shabbat, reported as holiday', () => {
    const holiday = [{ id: 'h2', startDate: '2026-05-04', startTime: '00:00', endDate: '2026-05-04', endTime: '23:59', rate: '150' as const }]
    const h = splitShiftHours('2026-05-04', '09:00', '14:00', 'general', 14 * 60, 20 * 60, holiday)
    expect(h.holidayAll).toBeCloseTo(5)
    expect(h.shabbat).toBeCloseTo(5)
    expect(h.holiday).toBe(0)
  })

  it('overlapping holidays — the higher rate wins', () => {
    const holidays = [
      { id: 'a', startDate: '2026-05-04', startTime: '08:00', endDate: '2026-05-04', endTime: '12:00', rate: '150' as const },
      { id: 'b', startDate: '2026-05-04', startTime: '10:00', endDate: '2026-05-04', endTime: '14:00', rate: '200' as const },
    ]
    const h = splitShiftHours('2026-05-04', '08:00', '14:00', 'general', 14 * 60, 20 * 60, holidays)
    expect(h.holiday).toBeCloseTo(6)
    expect(h.shabbat).toBe(0)
  })
})

describe('splitShiftHours across the Israel DST fall-back day', () => {
  it('terminates for a late shift crossing midnight', () => {
    const r = splitShiftHours('2026-10-25', '18:00', '02:00', 'evening')
    expect(Number.isFinite(r.regular + r.shabbat)).toBe(true)
    expect(r.regular + r.shabbat).toBeGreaterThan(0)
  })

  it('terminates for a zero-length shift', () => {
    const r = splitShiftHours('2026-10-25', '20:11', '20:11', 'morning')
    expect(Number.isFinite(r.regular)).toBe(true)
  })

  it('terminates for a span covering the transition', () => {
    const r = splitShiftHours('2026-10-24', '22:00', '21:00', 'evening')
    expect(Number.isFinite(r.regular + r.shabbat)).toBe(true)
  })
})

describe('calcSalary', () => {
  it('regular hours × wage', () => {
    expect(calcSalary(7, 0, 0, 0, 45)).toBeCloseTo(315)
  })

  it('Shabbat hours use 1.5× minimum wage whatever the wage', () => {
    expect(calcSalary(0, 6, 0, 0, 45)).toBeCloseTo(6 * SHABBAT_RATE)
    expect(calcSalary(0, 6, 0, 0, 40)).toBeCloseTo(6 * SHABBAT_RATE)
  })

  it('200% holiday hours use 2× minimum wage', () => {
    expect(calcSalary(0, 0, 0, 0, 45, 3)).toBeCloseTo(3 * HOLIDAY_RATE)
  })

  it('support hours use the flat rate', () => {
    expect(calcSalary(0, 0, 5, 0, 45)).toBeCloseTo(5 * PAY_RULES.supportHourlyRate)
  })

  it('adds the tips in full, with no per-hour threshold', () => {
    expect(calcSalary(7, 0, 0, 140, 45)).toBeCloseTo(315 + 140)
    expect(calcSalary(0, 0, 5, 80, 45)).toBeCloseTo(5 * PAY_RULES.supportHourlyRate + 80)
  })
})

describe('buildTipMap', () => {
  it('a single worker keeps the whole pool', () => {
    expect(tipsOn([shift({ employeeId: 'A', startTime: '09:00', endTime: '16:00', type: 'morning', tips: 120 })]).get('A')).toBeCloseTo(120)
  })

  it('no tips — no entries', () => {
    expect(buildTipMap([shift({ employeeId: 'A', startTime: '09:00', endTime: '16:00', type: 'morning' })]).size).toBe(0)
  })

  it('splits by overlap time, including the reporter', () => {
    const map = tipsOn([
      shift({ employeeId: 'A', startTime: '09:00', endTime: '15:00', type: 'morning', tips: 120 }),
      shift({ employeeId: 'B', startTime: '12:00', endTime: '19:00', type: 'afternoon' }),
    ])
    expect(map.get('A')).toBeCloseTo(80)
    expect(map.get('B')).toBeCloseTo(40)
  })

  it('support, overlap and fixed entries do not share tips', () => {
    const map = tipsOn([
      shift({ employeeId: 'A', startTime: '09:00', endTime: '15:00', type: 'morning', tips: 120 }),
      shift({ employeeId: 'B', startTime: '09:00', endTime: '15:00', type: 'morning' }),
      shift({ employeeId: 'C', startTime: '09:00', endTime: '14:00', type: 'support' }),
      shift({ employeeId: 'D', startTime: '09:00', endTime: '14:00', type: 'overlap' }),
      shift({ employeeId: 'E', startTime: '00:00', endTime: '00:00', type: 'global', amount: 500 }),
    ])
    expect(map.get('C')).toBeUndefined()
    expect(map.get('D')).toBeUndefined()
    expect(map.get('E')).toBeUndefined()
    expect(map.get('A')).toBeCloseTo(60)
    expect(map.get('B')).toBeCloseTo(60)
  })

  it('two pools on one day add up', () => {
    const map = tipsOn([
      shift({ employeeId: 'A', startTime: '09:00', endTime: '15:00', type: 'morning', tips: 120 }),
      shift({ employeeId: 'B', startTime: '15:00', endTime: '22:00', type: 'evening', tips: 150 }),
      shift({ employeeId: 'C', startTime: '12:00', endTime: '20:00', type: 'general' }),
    ])
    expect(map.get('A')).toBeCloseTo(80)
    expect(map.get('B')).toBeCloseTo(87.5)
    expect(map.get('C')).toBeCloseTo(102.5)
  })

  it('a shift filed on the next date still shares the night pool', () => {
    const map = buildTipMap([
      shift({ employeeId: 'A', date: '2026-05-04', startTime: '20:00', endTime: '02:00', type: 'evening', tips: 120 }),
      shift({ employeeId: 'B', date: '2026-05-05', startTime: '00:00', endTime: '02:00', type: 'general' }),
    ])
    expect(map.get('2026-05-04')?.get('A')).toBeCloseTo(90)
    expect(map.get('2026-05-05')?.get('B')).toBeCloseTo(30)
  })

  it('everything reported is shared out', () => {
    const map = tipsOn([
      shift({ employeeId: 'A', startTime: '07:30', endTime: '14:00', type: 'morning', tips: 180 }),
      shift({ employeeId: 'B', startTime: '10:00', endTime: '17:00', type: 'general', tips: 90 }),
      shift({ employeeId: 'C', startTime: '14:00', endTime: '22:00', type: 'evening', tips: 150 }),
      shift({ employeeId: 'D', startTime: '09:00', endTime: '13:00', type: 'support' }),
    ])
    expect([...map.values()].reduce((sum, value) => sum + value, 0)).toBeCloseTo(420)
  })
})

describe('resolveWage', () => {
  it('uses the previous wage before the raise', () => {
    const raised = { hourlyWage: 45, wageFrom: '2026-05-10', prevWage: 40 }
    expect(resolveWage(raised, '2026-05-09')).toBe(40)
    expect(resolveWage(raised, '2026-05-10')).toBe(45)
  })

  it('uses the current wage when there is no recorded raise', () => {
    expect(resolveWage({ hourlyWage: 45, wageFrom: null, prevWage: null }, '2020-01-01')).toBe(45)
  })
})

describe('aggregateShifts', () => {
  const me = worker()

  it('adds travel per worked shift by default', () => {
    const shifts = [
      shift({ employeeId: 'A', startTime: '09:00', endTime: '14:00', type: 'morning' }),
      shift({ employeeId: 'A', date: '2026-05-05', startTime: '09:00', endTime: '14:00', type: 'morning' }),
    ]
    const pay = aggregateShifts(shifts, me, new Map(), getTimes, [])
    expect(pay.shiftCount).toBe(2)
    expect(pay.nesia).toBe(2 * PAY_RULES.travelPerShift)
    expect(pay.salary).toBeCloseTo(10 * 40 + 2 * PAY_RULES.travelPerShift)
  })

  it('a monthly travel amount replaces the per-shift travel', () => {
    const shifts = [
      shift({ employeeId: 'A', startTime: '09:00', endTime: '14:00', type: 'morning' }),
      shift({ employeeId: 'A', date: '2026-05-01', startTime: '00:00', endTime: '00:00', type: 'nesia', amount: 100 }),
    ]
    const pay = aggregateShifts(shifts, me, new Map(), getTimes, [])
    expect(pay.nesia).toBe(100)
    expect(pay.shiftCount).toBe(1)
  })

  it('adds fixed and taxi amounts, ignores register-only entries', () => {
    const shifts = [
      shift({ employeeId: 'A', startTime: '00:00', endTime: '00:00', type: 'global', amount: 1000 }),
      shift({ employeeId: 'A', startTime: '00:00', endTime: '00:00', type: 'taxi', amount: 60 }),
      shift({ employeeId: 'A', startTime: '00:00', endTime: '00:00', type: 'cashier', revenue: 5000 }),
    ]
    const pay = aggregateShifts(shifts, me, new Map(), getTimes, [])
    expect(pay.global).toBe(1000)
    expect(pay.taxi).toBe(60)
    expect(pay.shiftCount).toBe(0)
    expect(pay.salary).toBe(1060)
  })

  it('pays overlap hours at minimum wage and applies a mid-month raise', () => {
    const raised = worker({ hourlyWage: 50, wageFrom: '2026-05-05', prevWage: 40 })
    const shifts = [
      shift({ employeeId: 'A', date: '2026-05-04', startTime: '09:00', endTime: '11:00', type: 'morning' }),
      shift({ employeeId: 'A', date: '2026-05-05', startTime: '09:00', endTime: '11:00', type: 'morning' }),
      shift({ employeeId: 'A', date: '2026-05-06', startTime: '09:00', endTime: '11:00', type: 'overlap' }),
    ]
    const pay = aggregateShifts(shifts, raised, new Map(), getTimes, [])
    expect(pay.hourlySalary).toBeCloseTo(2 * 40 + 2 * 50 + 2 * PAY_RULES.minimumWage)
  })

  it('gives the worker 70% of their tip share, once per worked date', () => {
    const shifts = [shift({ employeeId: 'A', startTime: '09:00', endTime: '14:00', type: 'morning', tips: 200 })]
    const pay = aggregateShifts(shifts, me, buildTipMap(shifts), getTimes, [])
    expect(pay.tips).toBeCloseTo(140)
    expect(pay.hourlySalary).toBeCloseTo(5 * 40 + 140)
  })

  it('shares 70% of the pool between workers by the hours worked together', () => {
    const b = worker({ id: 'B' })
    const shifts = [
      shift({ employeeId: 'A', startTime: '09:00', endTime: '17:00', type: 'morning', tips: 400 }),
      shift({ employeeId: 'B', startTime: '13:00', endTime: '17:00', type: 'afternoon' }),
    ]
    const tipMap = buildTipMap(shifts)
    const payA = aggregateShifts(shifts.filter(item => item.employeeId === 'A'), me, tipMap, getTimes, [])
    const payB = aggregateShifts(shifts.filter(item => item.employeeId === 'B'), b, tipMap, getTimes, [])
    // A worked 8 of the 12 hours, B 4.
    expect(payA.tips).toBeCloseTo(400 * (8 / 12) * 0.7)
    expect(payB.tips).toBeCloseTo(400 * (4 / 12) * 0.7)
    expect(businessTips(shifts, [me, b], () => true)).toBeCloseTo(400 * 0.3)
  })
})

describe('owner', () => {
  const me = worker()
  const owner = worker({ id: 'O', name: 'אריאל', roles: ['owner'] })
  const shifts = [
    shift({ employeeId: 'O', startTime: '09:00', endTime: '17:00', type: 'morning', tips: 300 }),
    shift({ employeeId: 'A', startTime: '09:00', endTime: '17:00', type: 'morning' }),
  ]
  const tipMap = buildTipMap(shifts)

  it('is paid only the global entries, not hours, tips or travel', () => {
    const own = [
      ...shifts.filter(item => item.employeeId === 'O'),
      shift({ employeeId: 'O', startTime: '00:00', endTime: '00:00', type: 'global', amount: 6000 }),
    ]
    const pay = aggregateShifts(own, owner, tipMap, getTimes, [])
    expect(pay.regular).toBeCloseTo(8)
    expect(pay.hourlySalary).toBe(0)
    expect(pay.tips).toBe(0)
    expect(pay.nesia).toBe(0)
    expect(pay.global).toBe(6000)
    expect(pay.salary).toBe(6000)
  })

  it('gets nothing without a global entry', () => {
    expect(aggregateShifts(shifts.filter(item => item.employeeId === 'O'), owner, tipMap, getTimes, []).salary).toBe(0)
  })

  it('their tip share goes to the business, not to the other workers', () => {
    const payA = aggregateShifts(shifts.filter(item => item.employeeId === 'A'), me, tipMap, getTimes, [])
    expect(payA.tips).toBeCloseTo(150 * 0.7)
    expect(businessTips(shifts, [owner, me], () => true)).toBeCloseTo(150 + 150 * 0.3)
  })

  it('a shift of theirs pays nothing', () => {
    const result = shiftPay(shifts[0], owner, tipMap, getTimes, [])
    expect(result.salary).toBe(0)
    expect(result.tips).toBe(0)
    expect(result.ownerHours).toBe(true)
    expect(result.hours.regular).toBeGreaterThan(0)
  })

  it('a worker\'s shift is not marked as owner hours', () => {
    expect(shiftPay(shifts[0], me, tipMap, getTimes, []).ownerHours).toBe(false)
  })
})

describe('shabbatTimesFor', () => {
  it('carries the latest earlier month forward', () => {
    const times = shabbatTimesFor([{ month: '2026-03', fridayStart: '17:00', saturdayEnd: '19:00' }])
    expect(times('2026-05-01')).toEqual({ fridayStartMins: 17 * 60, saturdayEndMins: 19 * 60 })
    expect(times('2026-02-01')).toEqual({ fridayStartMins: 14 * 60, saturdayEndMins: 20 * 60 })
  })
})

describe('dailyIncome', () => {
  it('keeps the report of the shift that ended last each day', () => {
    const rows = dailyIncome([
      shift({ employeeId: 'A', startTime: '07:30', endTime: '14:00', type: 'morning', revenue: 2000 }),
      shift({ employeeId: 'B', startTime: '20:00', endTime: '02:00', type: 'evening', revenue: 9000 }),
      shift({ employeeId: 'C', startTime: '14:00', endTime: '23:00', type: 'afternoon', revenue: 6000 }),
      shift({ employeeId: 'D', date: '2026-05-05', startTime: '09:00', endTime: '15:00', type: 'morning' }),
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0].employeeId).toBe('B')
  })

  it('filters by month and sorts newest first', () => {
    const rows = dailyIncome([
      shift({ employeeId: 'A', date: '2026-04-30', startTime: '09:00', endTime: '15:00', type: 'morning', revenue: 1 }),
      shift({ employeeId: 'A', date: '2026-05-01', startTime: '09:00', endTime: '15:00', type: 'morning', revenue: 2 }),
      shift({ employeeId: 'A', date: '2026-05-03', startTime: '09:00', endTime: '15:00', type: 'morning', revenue: 3 }),
    ], '2026-05')
    expect(rows.map(row => row.date)).toEqual(['2026-05-03', '2026-05-01'])
  })
})

describe('isWithinEditWindow', () => {
  const sent = '2026-05-04T10:00:00'
  it('allows edits until the end of the next day', () => {
    expect(isWithinEditWindow(sent, new Date('2026-05-05T23:00:00').getTime())).toBe(true)
  })

  it('closes after the next day', () => {
    expect(isWithinEditWindow(sent, new Date('2026-05-06T00:01:00').getTime())).toBe(false)
  })
})

describe('register report text', () => {
  const base = { date: '2026-12-11', type: 'evening' as const, startTime: '16:00', endTime: '23:00' }

  it('lists both tips, the transaction count and the average per transaction', () => {
    const text = buildShiftMessage({
      ...base, revenue: 4750, credit: 4000, cash: 750, tips: 300, tipsCash: 120, tipsCredit: 180, transactions: 100,
    }, 'דנה')
    expect(text).toContain('טיפ במזומן: ₪120')
    expect(text).toContain('טיפ באשראי: ₪180')
    expect(text).toContain('עסקאות: 100')
    expect(text).toContain('ממוצע לעסקה: ₪47.5')
    expect(text).not.toContain('טיפ: ')
  })

  it('keeps the single tip line for reports from before the split', () => {
    const text = buildShiftMessage({ ...base, revenue: 3000, tips: 200 }, 'דנה')
    expect(text).toContain('טיפ: ₪200')
    expect(text).not.toContain('ממוצע לעסקה')
  })

  it('has no average without a transaction count', () => {
    expect(averagePerTransaction(1000, 0)).toBeNull()
    expect(averagePerTransaction(null, 10)).toBeNull()
    expect(averagePerTransaction(1000, 8)).toBe(125)
  })
})
