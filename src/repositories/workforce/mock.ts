import { defaultTemplates, normalizeWeekStart } from '../../lib/workforce/scheduling'
import { PAY_RULES } from '../../lib/workforce/pay'
import type {
  AvailabilitySubmission,
  HolidayInput,
  HolidayPeriod,
  ScheduleAssignment,
  ScheduleWeek,
  ShabbatSetting,
  Shift,
  ShiftInput,
  SlotTemplate,
  WeekData,
  WeekSlotOverride,
  Worker,
  WorkerPatch,
  WorkerRegistration,
} from '../../lib/workforce/types'
import type { AuthGateway, WorkforceRepository } from './types'

/**
 * Browser-only data for local development without Supabase.
 * The email alone signs in. Accounts given a password need it.
 * The first worker who signs up becomes an active admin (and can use admin pages without a password).
 */

const DATA_KEY = 'metaphora.workforce.v1'
const SESSION_KEY = 'metaphora.session.v1'

type StoredWorker = Worker & { authEmail: string; password?: string }

interface Store {
  workers: StoredWorker[]
  shifts: Shift[]
  shabbat: ShabbatSetting[]
  holidays: HolidayPeriod[]
  templates: SlotTemplate[]
  overrides: WeekSlotOverride[]
  submissions: AvailabilitySubmission[]
  assignments: ScheduleAssignment[]
  weeks: ScheduleWeek[]
}

function emptyStore(): Store {
  return {
    workers: [],
    shifts: [],
    shabbat: [],
    holidays: [],
    templates: [],
    overrides: [],
    submissions: [],
    assignments: [],
    weeks: [],
  }
}

function read(): Store {
  try {
    const raw = localStorage.getItem(DATA_KEY)
    return raw ? { ...emptyStore(), ...(JSON.parse(raw) as Partial<Store>) } : emptyStore()
  } catch {
    return emptyStore()
  }
}

function write(store: Store): void {
  localStorage.setItem(DATA_KEY, JSON.stringify(store))
}

function id(): string {
  return crypto.randomUUID()
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

function sessionEmail(): string | null {
  return localStorage.getItem(SESSION_KEY)
}

function strip(stored: StoredWorker): Worker {
  const worker: Partial<StoredWorker> = { ...stored }
  delete worker.authEmail
  delete worker.password
  return { ...worker, hasPassword: Boolean(stored.password) } as Worker
}

/** Drop the form-only flag before saving. */
function shiftFields<T extends Partial<ShiftInput>>(input: T): Omit<T, 'repeatMonthly'> {
  const fields = { ...input }
  delete fields.repeatMonthly
  return fields
}

export class MockAuthGateway implements AuthGateway {
  readonly isLocal = true
  private listeners = new Set<(email: string | null) => void>()

  async currentEmail(): Promise<string | null> {
    return sessionEmail()
  }

  onChange(listener: (email: string | null) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async signInWithEmail(email: string): Promise<'signedIn' | 'needsPassword'> {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new Error('המייל לא נראה תקין')
    const worker = read().workers.find(item => item.authEmail === normalizeEmail(email))
    if (worker?.password) return 'needsPassword'
    this.start(email)
    return 'signedIn'
  }

  async signIn(email: string, password: string): Promise<void> {
    const worker = read().workers.find(item => item.authEmail === normalizeEmail(email))
    if (!worker?.password || worker.password !== password) throw new Error('סיסמה שגויה')
    this.start(email)
  }

  async resume(email: string): Promise<boolean> {
    const worker = read().workers.find(item => item.authEmail === normalizeEmail(email))
    if (!worker || worker.password) return false
    this.start(email)
    return true
  }

  private start(email: string) {
    localStorage.setItem(SESSION_KEY, normalizeEmail(email))
    this.listeners.forEach(listener => listener(normalizeEmail(email)))
  }

  async signOut(): Promise<void> {
    localStorage.removeItem(SESSION_KEY)
    this.listeners.forEach(listener => listener(null))
  }
}

export class MockWorkforceRepository implements WorkforceRepository {
  private me(store: Store) {
    const email = sessionEmail()
    return email ? store.workers.find(worker => worker.authEmail === email) ?? null : null
  }

  async getMyWorker(): Promise<Worker | null> {
    const worker = this.me(read())
    return worker ? strip(worker) : null
  }

  async registerWorker(input: WorkerRegistration): Promise<Worker> {
    const store = read()
    const email = sessionEmail()
    if (!email) throw new Error('יש להתחבר קודם')
    if (this.me(store)) throw new Error('כבר נרשמת')
    if (!input.name.trim()) throw new Error('יש להזין שם')
    const first = store.workers.length === 0
    const worker = {
      id: id(),
      authEmail: email,
      email,
      name: input.name.trim(),
      roles: first ? ['admin' as const, 'employee' as const] : ['employee' as const],
      status: 'active' as const,
      hourlyWage: PAY_RULES.minimumWage,
      wageFrom: null,
      prevWage: null,
      idNumber: input.idNumber.trim(),
      phone: input.phone.trim(),
      bankNumber: input.bankNumber.trim(),
      bankBranch: input.bankBranch.trim(),
      bankAccount: input.bankAccount.trim(),
      createdAt: new Date().toISOString(),
    }
    store.workers.push(worker)
    write(store)
    return strip(worker)
  }

  async listWorkers(): Promise<Worker[]> {
    return read().workers.map(strip)
  }

  async updateWorker(workerId: string, patch: WorkerPatch): Promise<Worker> {
    const store = read()
    const index = store.workers.findIndex(worker => worker.id === workerId)
    if (index === -1) throw new Error('העובד לא נמצא')
    store.workers[index] = { ...store.workers[index], ...patch }
    write(store)
    return strip(store.workers[index])
  }

  async setWorkerPassword(workerId: string, password: string | null): Promise<void> {
    const store = read()
    const worker = store.workers.find(item => item.id === workerId)
    if (!worker) throw new Error('העובד לא נמצא')
    if (password !== null && password.length < 6) throw new Error('הסיסמה צריכה להיות לפחות 6 תווים')
    if (password === null) delete worker.password
    else worker.password = password
    write(store)
  }

  async listShifts(): Promise<Shift[]> {
    return read().shifts
  }

  async createShift(input: ShiftInput): Promise<Shift> {
    const store = read()
    const shift: Shift = { ...shiftFields(input), id: id(), submittedAt: new Date().toISOString() }
    store.shifts.push(shift)
    write(store)
    return shift
  }

  async updateShift(shiftId: string, input: Partial<ShiftInput>): Promise<Shift> {
    const store = read()
    const index = store.shifts.findIndex(shift => shift.id === shiftId)
    if (index === -1) throw new Error('המשמרת לא נמצאה')
    store.shifts[index] = { ...store.shifts[index], ...shiftFields(input), updatedAt: new Date().toISOString() }
    write(store)
    return store.shifts[index]
  }

  async deleteShift(shiftId: string): Promise<void> {
    const store = read()
    store.shifts = store.shifts.filter(shift => shift.id !== shiftId)
    write(store)
  }

  async listShabbatSettings(): Promise<ShabbatSetting[]> {
    return read().shabbat
  }

  async saveShabbatSetting(setting: ShabbatSetting): Promise<void> {
    const store = read()
    store.shabbat = [...store.shabbat.filter(item => item.month !== setting.month), setting]
    write(store)
  }

  async listHolidays(): Promise<HolidayPeriod[]> {
    return read().holidays
  }

  async createHoliday(input: HolidayInput): Promise<HolidayPeriod> {
    const store = read()
    const holiday = { ...input, id: id() }
    store.holidays.push(holiday)
    write(store)
    return holiday
  }

  async updateHoliday(holidayId: string, input: HolidayInput): Promise<HolidayPeriod> {
    const store = read()
    const holiday = { ...input, id: holidayId }
    store.holidays = store.holidays.map(item => item.id === holidayId ? holiday : item)
    write(store)
    return holiday
  }

  async deleteHoliday(holidayId: string): Promise<void> {
    const store = read()
    store.holidays = store.holidays.filter(item => item.id !== holidayId)
    write(store)
  }

  async listTemplates(): Promise<SlotTemplate[]> {
    const store = read()
    if (store.templates.length === 0) {
      store.templates = defaultTemplates()
      write(store)
    }
    return store.templates
  }

  async saveTemplates(templates: SlotTemplate[]): Promise<void> {
    const store = read()
    const byId = new Map(store.templates.map(template => [template.id, template]))
    for (const template of templates) byId.set(template.id, template)
    store.templates = [...byId.values()]
    write(store)
  }

  async deleteTemplate(templateId: string): Promise<void> {
    const store = read()
    store.templates = store.templates.filter(template => template.id !== templateId)
    write(store)
  }

  async getWeekData(weekStart: string): Promise<WeekData> {
    const store = read()
    const week = normalizeWeekStart(weekStart)
    return {
      overrides: store.overrides.filter(item => item.weekStart === week),
      submissions: store.submissions.filter(item => item.weekStart === week),
      assignments: store.assignments.filter(item => item.weekStart === week),
      week: store.weeks.find(item => item.weekStart === week) ?? null,
    }
  }


  async saveSubmission(input: Omit<AvailabilitySubmission, 'id'>): Promise<AvailabilitySubmission> {
    const store = read()
    const existing = store.submissions.find(item => item.weekStart === input.weekStart && item.employeeId === input.employeeId)
    const submission = { ...input, id: existing?.id ?? id() }
    store.submissions = [...store.submissions.filter(item => item !== existing), submission]
    write(store)
    return submission
  }

  async saveAssignment(input: ScheduleAssignment): Promise<void> {
    const store = read()
    store.assignments = [
      ...store.assignments.filter(item => !(item.weekStart === input.weekStart && item.slotId === input.slotId)),
      input,
    ]
    write(store)
  }

  async deleteAssignment(weekStart: string, slotId: string): Promise<void> {
    const store = read()
    store.assignments = store.assignments.filter(item => !(item.weekStart === weekStart && item.slotId === slotId))
    write(store)
  }

  async saveWeek(input: ScheduleWeek): Promise<ScheduleWeek> {
    const store = read()
    store.weeks = [...store.weeks.filter(item => item.weekStart !== input.weekStart), input]
    write(store)
    return input
  }
}
