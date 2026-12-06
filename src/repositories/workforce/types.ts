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
  Worker,
  WorkerPatch,
  WorkerRegistration,
} from '../../lib/workforce/types'

/** Sign in with a one-time code or link sent by email. */
export interface AuthGateway {
  /** True when sign-in goes through a real email service. */
  readonly sendsEmail: boolean
  /** The signed-in email, or null. */
  currentEmail(): Promise<string | null>
  /** Called when the user signs in or out, including from an email link. */
  onChange(listener: (email: string | null) => void): () => void
  sendCode(email: string): Promise<void>
  verifyCode(email: string, code: string): Promise<void>
  /** For shared accounts that were given a password. */
  signInWithPassword(email: string, password: string): Promise<void>
  signOut(): Promise<void>
}

export interface WorkforceRepository {
  /** The signed-in user's worker record, or null before they sign up. */
  getMyWorker(): Promise<Worker | null>
  registerWorker(input: WorkerRegistration): Promise<Worker>
  /**
   * Admins get every worker with all details.
   * Other active workers get names and positions only.
   */
  listWorkers(full: boolean): Promise<Worker[]>
  updateWorker(id: string, patch: WorkerPatch): Promise<Worker>

  listShifts(): Promise<Shift[]>
  createShift(input: ShiftInput): Promise<Shift>
  updateShift(id: string, input: Partial<ShiftInput>): Promise<Shift>
  deleteShift(id: string): Promise<void>

  listShabbatSettings(): Promise<ShabbatSetting[]>
  saveShabbatSetting(setting: ShabbatSetting): Promise<void>
  listHolidays(): Promise<HolidayPeriod[]>
  createHoliday(input: HolidayInput): Promise<HolidayPeriod>
  updateHoliday(id: string, input: HolidayInput): Promise<HolidayPeriod>
  deleteHoliday(id: string): Promise<void>

  listTemplates(): Promise<SlotTemplate[]>
  saveTemplates(templates: SlotTemplate[]): Promise<void>
  deleteTemplate(id: string): Promise<void>
  getWeekData(weekStart: string): Promise<WeekData>
  saveSubmission(input: Omit<AvailabilitySubmission, 'id'>): Promise<AvailabilitySubmission>
  saveAssignment(input: ScheduleAssignment): Promise<void>
  deleteAssignment(weekStart: string, slotId: string): Promise<void>
  saveWeek(input: ScheduleWeek): Promise<ScheduleWeek>
}
