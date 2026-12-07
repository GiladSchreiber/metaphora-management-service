import { create } from 'zustand'
import { errorMessage } from '../lib/format'
import { currentMonth } from '../lib/workforce/dates'
import { workforceRepo } from '../repositories/workforce'
import type {
  HolidayInput,
  HolidayPeriod,
  ShabbatSetting,
  Shift,
  ShiftInput,
  Worker,
  WorkerPatch,
} from '../lib/workforce/types'

interface WorkforceState {
  workers: Worker[]
  shifts: Shift[]
  shabbatSettings: ShabbatSetting[]
  holidays: HolidayPeriod[]
  loading: boolean
  loaded: boolean
  error: string
  /** Month shown on the hours, income and overview pages. '' = all time. */
  activeMonth: string
  setActiveMonth: (month: string) => void
  /** Admins load every worker's details. Others load names and positions. */
  load: (full: boolean) => Promise<void>
  refreshShifts: () => Promise<void>
  updateWorker: (id: string, patch: WorkerPatch) => Promise<void>
  /** Null clears it, so the worker signs in with the email alone. */
  setWorkerPassword: (id: string, password: string | null) => Promise<void>
  /** A fixed monthly amount with repeatMonthly is added for 12 months. */
  addShift: (input: ShiftInput) => Promise<void>
  updateShift: (id: string, input: Partial<ShiftInput>) => Promise<void>
  deleteShift: (id: string) => Promise<void>
  /** Replace the per-shift travel for a worker's month with a fixed amount. */
  setTravel: (workerId: string, month: string, amount: number) => Promise<void>
  saveShabbatSetting: (setting: ShabbatSetting) => Promise<void>
  createHoliday: (input: HolidayInput) => Promise<void>
  updateHoliday: (id: string, input: HolidayInput) => Promise<void>
  deleteHoliday: (id: string) => Promise<void>
}

function sortHolidays(periods: HolidayPeriod[]): HolidayPeriod[] {
  return [...periods].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.startTime.localeCompare(b.startTime))
}

/** The same day in each of the next 12 months, clamped to short months. */
export function monthlyDates(date: string, count = 12): string[] {
  const [year, month, day] = date.split('-').map(Number)
  return Array.from({ length: count }, (_, index) => {
    const first = new Date(year, month - 1 + index, 1)
    const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
    return `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`
  })
}

let loadSequence = 0

export const useWorkforceStore = create<WorkforceState>((set, get) => ({
  workers: [],
  shifts: [],
  shabbatSettings: [],
  holidays: [],
  loading: false,
  loaded: false,
  error: '',
  activeMonth: currentMonth(),

  setActiveMonth: activeMonth => set({ activeMonth }),

  load: async full => {
    const sequence = ++loadSequence
    if (!get().loaded) set({ loading: true })
    try {
      const [workers, shifts, shabbatSettings, holidays] = await Promise.all([
        workforceRepo.listWorkers(full),
        workforceRepo.listShifts(),
        workforceRepo.listShabbatSettings(),
        workforceRepo.listHolidays(),
      ])
      if (sequence !== loadSequence) return
      set({ workers, shifts, shabbatSettings, holidays: sortHolidays(holidays), loading: false, loaded: true, error: '' })
    } catch (err) {
      if (sequence !== loadSequence) return
      set({ loading: false, error: errorMessage(err) })
    }
  },

  refreshShifts: async () => {
    const shifts = await workforceRepo.listShifts()
    set({ shifts })
  },

  updateWorker: async (id, patch) => {
    const updated = await workforceRepo.updateWorker(id, patch)
    set(state => ({ workers: state.workers.map(worker => worker.id === id ? updated : worker) }))
  },

  setWorkerPassword: async (id, password) => {
    await workforceRepo.setWorkerPassword(id, password)
    set(state => ({ workers: state.workers.map(worker => worker.id === id ? { ...worker, hasPassword: password !== null } : worker) }))
  },

  addShift: async input => {
    const { repeatMonthly, ...rest } = input
    const dates = repeatMonthly && rest.type === 'global' ? monthlyDates(rest.date) : [rest.date]
    const created: Shift[] = []
    try {
      for (const date of dates) created.push(await workforceRepo.createShift({ ...rest, date }))
    } finally {
      if (created.length) set(state => ({ shifts: [...state.shifts, ...created] }))
    }
  },

  updateShift: async (id, input) => {
    const updated = await workforceRepo.updateShift(id, input)
    set(state => ({ shifts: state.shifts.map(shift => shift.id === id ? updated : shift) }))
  },

  deleteShift: async id => {
    await workforceRepo.deleteShift(id)
    set(state => ({ shifts: state.shifts.filter(shift => shift.id !== id) }))
  },

  setTravel: async (workerId, month, amount) => {
    const existing = get().shifts.find(shift =>
      shift.employeeId === workerId && shift.type === 'nesia' && shift.date.startsWith(month))
    if (existing) {
      await get().updateShift(existing.id, { amount })
      return
    }
    await get().addShift({
      employeeId: workerId,
      date: `${month || currentMonth()}-01`,
      type: 'nesia',
      startTime: '00:00',
      endTime: '00:00',
      amount,
    })
  },

  saveShabbatSetting: async setting => {
    await workforceRepo.saveShabbatSetting(setting)
    set(state => ({ shabbatSettings: [...state.shabbatSettings.filter(item => item.month !== setting.month), setting] }))
  },

  createHoliday: async input => {
    const created = await workforceRepo.createHoliday(input)
    set(state => ({ holidays: sortHolidays([...state.holidays, created]) }))
  },

  updateHoliday: async (id, input) => {
    const updated = await workforceRepo.updateHoliday(id, input)
    set(state => ({ holidays: sortHolidays(state.holidays.map(item => item.id === id ? updated : item)) }))
  },

  deleteHoliday: async id => {
    await workforceRepo.deleteHoliday(id)
    set(state => ({ holidays: state.holidays.filter(item => item.id !== id) }))
  },
}))
