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

/** Sign in with an email and password. */
export interface AuthGateway {
  /** True when everything is stored in this browser only. */
  readonly isLocal: boolean
  /** The signed-in email, or null. */
  currentEmail(): Promise<string | null>
  /** Called when the user signs in or out. */
  onChange(listener: (email: string | null) => void): () => void
  signIn(email: string, password: string): Promise<void>
  /** Create an account and sign in to it. */
  signUp(email: string, password: string): Promise<void>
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
