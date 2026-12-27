/**
 * Workers, hours, pay and work arrangement.
 * Ported from the Baroque worker service, without the kitchen.
 */

/** Positions. A worker can hold several. 'admin' manages everything. */
export type Role = 'employee' | 'duty' | 'scheduler' | 'admin'

export const ROLE_LABELS: Record<Role, string> = {
  employee: 'עובד',
  duty: 'אחמ"ש',
  scheduler: 'סידור עבודה',
  admin: 'מנהל',
}

export const ROLE_ORDER: Role[] = ['employee', 'duty', 'scheduler', 'admin']

/** pending = signed up and waiting for an admin. inactive = removed from the team. */
export type WorkerStatus = 'pending' | 'active' | 'inactive'

export interface Worker {
  id: string
  name: string
  email: string
  roles: Role[]
  status: WorkerStatus
  /** Base hourly wage. */
  hourlyWage: number
  /** Date (YYYY-MM-DD) the current wage took effect. Null = always. */
  wageFrom: string | null
  /** Wage for shifts dated before wageFrom. */
  prevWage: number | null
  /**
   * An owner (e.g. Ariel): paid only by the global entries an admin adds, never for hours.
   * Their share of the tips goes to the business.
   */
  isOwner?: boolean
  idNumber: string
  phone: string
  bankNumber: string
  bankBranch: string
  bankAccount: string
  createdAt: string
  /** Signs in with a password, not the email alone. Admin access needs one. */
  hasPassword?: boolean
}

/** Personal details a worker gives when signing up. */
export interface WorkerRegistration {
  name: string
  idNumber: string
  phone: string
  bankNumber: string
  bankBranch: string
  bankAccount: string
}

export type WorkerPatch = Partial<Omit<Worker, 'id' | 'email' | 'createdAt' | 'hasPassword'>>

export type ShiftType =
  | 'morning' | 'afternoon' | 'evening'
  | 'support' | 'manager' | 'overlap' | 'general'
  | 'global' | 'taxi' | 'cashier' | 'nesia'

export interface Shift {
  id: string
  employeeId: string
  date: string
  type: ShiftType
  startTime: string
  endTime: string
  note?: string
  /** Register totals (X), filled by the worker who closes. */
  revenue?: number
  cash?: number
  credit?: number
  /** Total tip (cash + credit). Pay and tip sharing use this. */
  tips?: number
  tipsCash?: number
  tipsCredit?: number
  /** Number of register transactions (עסקאות) in the X. */
  transactions?: number
  /** Fixed amount for global / taxi / nesia entries. */
  amount?: number
  submittedAt: string
  updatedAt?: string
}

export type ShiftInput = Omit<Shift, 'id' | 'submittedAt' | 'updatedAt'> & {
  /** Only used when an admin adds a fixed monthly payment. */
  repeatMonthly?: boolean
}

export interface ShabbatSetting {
  /** YYYY-MM */
  month: string
  /** HH:mm — Shabbat starts on Friday. */
  fridayStart: string
  /** HH:mm — Shabbat ends on Saturday. */
  saturdayEnd: string
}

export type HolidayRate = '150' | '200'

export interface HolidayPeriod {
  id: string
  startDate: string
  startTime: string
  endDate: string
  endTime: string
  rate: HolidayRate
  /** For 200% holidays: the column name in the hours export. */
  label?: string
}

export type HolidayInput = Omit<HolidayPeriod, 'id'>

// ---------------------------------------------------------------------------
// Work arrangement
// ---------------------------------------------------------------------------

/** Which line of the published arrangement a slot belongs to. */
export type SlotGroup = 'main' | 'kitchen' | 'support' | 'duty'

export const SLOT_GROUP_LABELS: Record<SlotGroup, string> = {
  main: 'משמרת',
  kitchen: 'מטבח',
  support: 'תגבור',
  duty: 'אחמ"ש',
}

export const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']

/** A recurring weekly slot. */
export interface SlotTemplate {
  id: string
  dayOfWeek: number
  label: string
  group: SlotGroup
  startTime: string
  endTime: string
  sortOrder: number
  isActive: boolean
}

/** A slot hidden or added for a single week. */
export interface WeekSlotOverride {
  id: string
  weekStart: string
  /** Set = hides this template slot. Unset = a slot added for this week only. */
  slotId?: string
  isRemoved: boolean
  dayOfWeek?: number
  label?: string
  group?: SlotGroup
  startTime?: string
  endTime?: string
  sortOrder?: number
}

export interface WeekSlot {
  id: string
  dayOfWeek: number
  label: string
  group: SlotGroup
  startTime: string
  endTime: string
  sortOrder: number
  isCustom: boolean
}

export interface AvailabilitySubmission {
  id: string
  employeeId: string
  weekStart: string
  isVacation: boolean
  notes: string
  submittedAt: string
  selectedSlotIds: string[]
  blockedDays: number[]
}

export interface ScheduleAssignment {
  weekStart: string
  slotId: string
  /** Null = only a trainee note on an empty slot. */
  employeeId: string | null
  internshipNote: string | null
  /** When the trainee starts (HH:MM), if not with the shift. */
  internshipStart?: string | null
}

export interface ScheduleWeek {
  weekStart: string
  title: string
  isPublished: boolean
  publishedAt: string | null
}

export interface WeekData {
  overrides: WeekSlotOverride[]
  submissions: AvailabilitySubmission[]
  assignments: ScheduleAssignment[]
  week: ScheduleWeek | null
}

// ---------------------------------------------------------------------------
// Role helpers
// ---------------------------------------------------------------------------

export function hasRole(worker: Pick<Worker, 'roles'> | null | undefined, role: Role): boolean {
  return !!worker?.roles.includes(role)
}

export function isAdmin(worker: Pick<Worker, 'roles' | 'status'> | null | undefined): boolean {
  return !!worker && worker.status === 'active' && worker.roles.includes('admin')
}

/** Admins and arrangement managers build the weekly work arrangement. */
export function canSchedule(worker: Pick<Worker, 'roles' | 'status'> | null | undefined): boolean {
  return isAdmin(worker) || (!!worker && worker.status === 'active' && worker.roles.includes('scheduler'))
}

/** Shift leads, arrangement managers and admins can file a register report for another worker. */
export function canReportForOthers(worker: Pick<Worker, 'roles'> | null | undefined): boolean {
  return !!worker && worker.roles.some(role => role === 'duty' || role === 'scheduler' || role === 'admin')
}

/**
 * Anyone except an admin-only account works shifts.
 * An admin who also holds 'employee' reports hours and appears in salaries.
 */
export function isWorker(roles: Role[]): boolean {
  return !roles.includes('admin') || roles.includes('employee')
}
