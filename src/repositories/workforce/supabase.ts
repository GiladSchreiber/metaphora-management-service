import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeWeekStart } from '../../lib/workforce/scheduling'
import type {
  AvailabilitySubmission,
  HolidayInput,
  HolidayPeriod,
  Role,
  ScheduleAssignment,
  ScheduleWeek,
  ShabbatSetting,
  Shift,
  ShiftInput,
  ShiftType,
  SlotGroup,
  SlotTemplate,
  WeekData,
  WeekSlotOverride,
  Worker,
  WorkerPatch,
  WorkerRegistration,
  WorkerStatus,
} from '../../lib/workforce/types'
import type { AuthGateway, WorkforceRepository } from './types'

function check(error: { message: string; code?: string } | null): void {
  if (!error) return
  if (error.code === '42501' || /row-level security|permission denied/i.test(error.message)) {
    throw new Error('אין הרשאה לפעולה הזו')
  }
  // A column added by a migration that was not run yet, e.g. is_owner.
  const column = /column ['"]?(?:\w+\.)?(\w+)['"]? (?:of relation \S+ )?does not exist|find the '(\w+)' column/i.exec(error.message)
  if (column) {
    throw new Error(`חסרה העמודה ${column[1] ?? column[2]} במסד. הריצו ב-Supabase את קובץ המיגרציה שמוסיף אותה (supabase/migrations).`)
  }
  if (/relation .* does not exist|schema cache/i.test(error.message)) {
    throw new Error('חסרות טבלאות עובדים במסד. הריצו את supabase/migrations/202612060001_workforce.sql.')
  }
  throw new Error(error.message)
}

const num = (value: unknown): number | undefined => (value == null ? undefined : Number(value))

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

/**
 * The fixed password of accounts that sign in with the email alone.
 * It is not a secret: knowing the email is enough, as in the Baroque site.
 * set_worker_password in the database builds the same value.
 */
function emailOnlyPassword(email: string): string {
  return `metaphora-worker:${email}`
}

export class SupabaseAuthGateway implements AuthGateway {
  readonly isLocal = false
  private readonly supabase: SupabaseClient

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase
  }

  async currentEmail(): Promise<string | null> {
    const { data } = await this.supabase.auth.getSession()
    return data.session?.user.email ?? null
  }

  onChange(listener: (email: string | null) => void): () => void {
    const { data } = this.supabase.auth.onAuthStateChange((_event, session) => {
      // Supabase warns against calling it from inside this callback (it can lock up),
      // so run the listener afterwards.
      const email = session?.user.email ?? null
      setTimeout(() => listener(email), 0)
    })
    return () => data.subscription.unsubscribe()
  }

  async signInWithEmail(email: string): Promise<'signedIn' | 'needsPassword'> {
    const address = email.trim().toLowerCase()
    const password = emailOnlyPassword(address)
    const signIn = await this.supabase.auth.signInWithPassword({ email: address, password })
    if (!signIn.error) return 'signedIn'
    if (signIn.error.status !== 400) throw new Error(signIn.error.message)

    // No account with the email-only password: either a new worker, or an account with its own password.
    const signUp = await this.supabase.auth.signUp({ email: address, password })
    if (signUp.error) {
      if (/already registered|already exists/i.test(signUp.error.message)) return 'needsPassword'
      throw new Error(signUp.error.message)
    }
    // With email confirmation on, an existing email comes back without identities.
    if (signUp.data.user?.identities?.length === 0) return 'needsPassword'
    if (!signUp.data.session) throw new Error('ההרשמה דורשת אישור במייל. יש לכבות את Confirm email ב-Supabase.')
    return 'signedIn'
  }

  async signIn(email: string, password: string): Promise<void> {
    const { error } = await this.supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password })
    if (error) throw new Error('סיסמה שגויה')
  }

  async resume(email: string): Promise<boolean> {
    const address = email.trim().toLowerCase()
    const { error } = await this.supabase.auth.signInWithPassword({ email: address, password: emailOnlyPassword(address) })
    if (!error) return true
    if (error.status === 400) return false
    throw new Error(error.message)
  }

  async signOut(): Promise<void> {
    const { error } = await this.supabase.auth.signOut()
    if (error) throw new Error(error.message)
  }
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

interface WorkerRow {
  id: string
  name: string
  email?: string
  roles: Role[]
  status: WorkerStatus
  hourly_wage?: number | string
  wage_from?: string | null
  prev_wage?: number | string | null
  id_number?: string
  phone?: string
  bank_number?: string
  bank_branch?: string
  bank_account?: string
  created_at?: string
  has_password?: boolean
}

function toWorker(row: WorkerRow): Worker {
  return {
    id: row.id,
    name: row.name,
    email: row.email ?? '',
    roles: row.roles ?? [],
    status: row.status,
    hourlyWage: Number(row.hourly_wage ?? 0),
    wageFrom: row.wage_from ?? null,
    prevWage: row.prev_wage == null ? null : Number(row.prev_wage),
    idNumber: row.id_number ?? '',
    phone: row.phone ?? '',
    bankNumber: row.bank_number ?? '',
    bankBranch: row.bank_branch ?? '',
    bankAccount: row.bank_account ?? '',
    createdAt: row.created_at ?? '',
    hasPassword: row.has_password ?? false,
  }
}

function workerPatchRow(patch: WorkerPatch): Record<string, unknown> {
  const row: Record<string, unknown> = {}
  if (patch.name !== undefined) row.name = patch.name.trim()
  if (patch.roles !== undefined) row.roles = patch.roles
  if (patch.status !== undefined) row.status = patch.status
  if (patch.hourlyWage !== undefined) row.hourly_wage = patch.hourlyWage
  if (patch.wageFrom !== undefined) row.wage_from = patch.wageFrom || null
  if (patch.prevWage !== undefined) row.prev_wage = patch.prevWage
  if (patch.idNumber !== undefined) row.id_number = patch.idNumber.trim()
  if (patch.phone !== undefined) row.phone = patch.phone.trim()
  if (patch.bankNumber !== undefined) row.bank_number = patch.bankNumber.trim()
  if (patch.bankBranch !== undefined) row.bank_branch = patch.bankBranch.trim()
  if (patch.bankAccount !== undefined) row.bank_account = patch.bankAccount.trim()
  return row
}

interface ShiftRow {
  id: string
  employee_id: string
  date: string
  type: ShiftType
  start_time: string
  end_time: string
  note: string | null
  revenue: number | string | null
  cash: number | string | null
  credit: number | string | null
  tips: number | string | null
  tips_cash?: number | string | null
  tips_credit?: number | string | null
  transactions?: number | string | null
  amount: number | string | null
  submitted_at: string
  updated_at: string | null
}

function toShift(row: ShiftRow): Shift {
  return {
    id: row.id,
    employeeId: row.employee_id,
    date: row.date,
    type: row.type,
    startTime: row.start_time,
    endTime: row.end_time,
    note: row.note ?? undefined,
    revenue: num(row.revenue),
    cash: num(row.cash),
    credit: num(row.credit),
    tips: num(row.tips),
    tipsCash: num(row.tips_cash),
    tipsCredit: num(row.tips_credit),
    transactions: num(row.transactions),
    amount: num(row.amount),
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at ?? undefined,
  }
}

function shiftRow(input: Partial<ShiftInput>): Record<string, unknown> {
  const row: Record<string, unknown> = {}
  if (input.employeeId !== undefined) row.employee_id = input.employeeId
  if (input.date !== undefined) row.date = input.date
  if (input.type !== undefined) row.type = input.type
  if (input.startTime !== undefined) row.start_time = input.startTime
  if (input.endTime !== undefined) row.end_time = input.endTime
  if ('note' in input) row.note = input.note?.trim() || null
  // Register fields are written explicitly so clearing a value saves null.
  for (const [key, column] of [['revenue', 'revenue'], ['cash', 'cash'], ['credit', 'credit'], ['tips', 'tips'], ['tipsCash', 'tips_cash'], ['tipsCredit', 'tips_credit'], ['transactions', 'transactions'], ['amount', 'amount']] as const) {
    if (key in input) row[column] = input[key] ?? null
  }
  return row
}

const NEW_REGISTER_COLUMNS = ['tips_cash', 'tips_credit', 'transactions']

/** Until the register columns migration runs, save without them (the tip total is still kept). */
async function withoutMissingRegisterColumns<R extends { error: { message: string } | null }>(
  row: Record<string, unknown>,
  run: (row: Record<string, unknown>) => PromiseLike<R>,
): Promise<R> {
  const result = await run(row)
  if (!result.error || !NEW_REGISTER_COLUMNS.some(column => result.error!.message.includes(column))) return result
  const fallback = { ...row }
  for (const column of NEW_REGISTER_COLUMNS) delete fallback[column]
  return run(fallback)
}

interface HolidayRow {
  id: string
  start_date: string
  start_time: string
  end_date: string
  end_time: string
  rate: HolidayPeriod['rate']
  label: string | null
}

function toHoliday(row: HolidayRow): HolidayPeriod {
  return {
    id: row.id,
    startDate: row.start_date,
    startTime: row.start_time,
    endDate: row.end_date,
    endTime: row.end_time,
    rate: row.rate,
    label: row.label ?? undefined,
  }
}

function holidayRow(input: HolidayInput) {
  return {
    start_date: input.startDate,
    start_time: input.startTime,
    end_date: input.endDate,
    end_time: input.endTime,
    rate: input.rate,
    label: input.rate === '200' ? input.label?.trim() || null : null,
  }
}

interface TemplateRow {
  id: string
  day_of_week: number
  label: string
  grp: SlotGroup
  start_time: string
  end_time: string
  sort_order: number
  is_active: boolean
}

interface OverrideRow {
  id: string
  week_start: string
  slot_id: string | null
  is_removed: boolean
  day_of_week: number | null
  label: string | null
  grp: SlotGroup | null
  start_time: string | null
  end_time: string | null
  sort_order: number | null
}

function toOverride(row: OverrideRow): WeekSlotOverride {
  return {
    id: row.id,
    weekStart: normalizeWeekStart(row.week_start),
    slotId: row.slot_id ?? undefined,
    isRemoved: row.is_removed,
    dayOfWeek: row.day_of_week ?? undefined,
    label: row.label ?? undefined,
    group: row.grp ?? undefined,
    startTime: row.start_time ?? undefined,
    endTime: row.end_time ?? undefined,
    sortOrder: row.sort_order ?? undefined,
  }
}

interface SubmissionRow {
  id: string
  week_start: string
  employee_id: string
  is_vacation: boolean
  notes: string | null
  selected_slot_ids: string[] | null
  blocked_days: number[] | null
  submitted_at: string
}

function toSubmission(row: SubmissionRow): AvailabilitySubmission {
  return {
    id: row.id,
    weekStart: normalizeWeekStart(row.week_start),
    employeeId: row.employee_id,
    isVacation: row.is_vacation,
    notes: row.notes ?? '',
    selectedSlotIds: row.selected_slot_ids ?? [],
    blockedDays: row.blocked_days ?? [],
    submittedAt: row.submitted_at,
  }
}

interface AssignmentRow {
  week_start: string
  slot_id: string
  employee_id: string | null
  internship_note: string | null
  internship_start?: string | null
}

interface WeekRow {
  week_start: string
  title: string
  is_published: boolean
  published_at: string | null
}

function toWeek(row: WeekRow): ScheduleWeek {
  return {
    weekStart: normalizeWeekStart(row.week_start),
    title: row.title,
    isPublished: row.is_published,
    publishedAt: row.published_at,
  }
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export class SupabaseWorkforceRepository implements WorkforceRepository {
  private readonly supabase: SupabaseClient

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase
  }

  async getMyWorker(): Promise<Worker | null> {
    // The saved session, without a network call. The database checks the token anyway.
    const { data: auth, error: sessionError } = await this.supabase.auth.getSession()
    if (sessionError) throw new Error(sessionError.message)
    const user = auth.session?.user
    if (!user) return null
    const { data, error } = await this.supabase.from('workers').select('*').eq('auth_user_id', user.id).maybeSingle()
    check(error)
    return data ? toWorker(data as WorkerRow) : null
  }

  async registerWorker(input: WorkerRegistration): Promise<Worker> {
    const { data, error } = await this.supabase.rpc('register_worker', {
      p_name: input.name,
      p_id_number: input.idNumber,
      p_phone: input.phone,
      p_bank_number: input.bankNumber,
      p_bank_branch: input.bankBranch,
      p_bank_account: input.bankAccount,
    })
    check(error)
    return toWorker(data as WorkerRow)
  }

  async listWorkers(full: boolean): Promise<Worker[]> {
    const { data, error } = full
      ? await this.supabase.from('workers').select('*').order('name')
      : await this.supabase.from('worker_directory').select('*').order('name')
    check(error)
    return (data as WorkerRow[]).map(toWorker)
  }

  async updateWorker(id: string, patch: WorkerPatch): Promise<Worker> {
    const { data, error } = await this.supabase.from('workers').update(workerPatchRow(patch)).eq('id', id).select().single()
    check(error)
    return toWorker(data as WorkerRow)
  }

  async setWorkerPassword(id: string, password: string | null): Promise<void> {
    const { error } = await this.supabase.rpc('set_worker_password', { p_worker_id: id, p_password: password })
    check(error)
  }

  async listShifts(): Promise<Shift[]> {
    // PostgREST returns at most 1000 rows per request, so read in pages.
    const rows: ShiftRow[] = []
    const page = 1000
    for (let from = 0; ; from += page) {
      const { data, error } = await this.supabase.from('shifts').select('*').order('date').order('id').range(from, from + page - 1)
      check(error)
      rows.push(...(data as ShiftRow[]))
      if (!data || data.length < page) break
    }
    return rows.map(toShift)
  }

  async createShift(input: ShiftInput): Promise<Shift> {
    const { data, error } = await withoutMissingRegisterColumns(shiftRow(input),
      row => this.supabase.from('shifts').insert(row).select().single())
    check(error)
    return toShift(data as ShiftRow)
  }

  async updateShift(id: string, input: Partial<ShiftInput>): Promise<Shift> {
    const { data, error } = await withoutMissingRegisterColumns(shiftRow(input),
      row => this.supabase.from('shifts').update(row).eq('id', id).select().maybeSingle())
    check(error)
    if (!data) throw new Error('אי אפשר לערוך את הדיווח. ניתן לערוך רק עד סוף היום שאחרי השליחה.')
    return toShift(data as ShiftRow)
  }

  async deleteShift(id: string): Promise<void> {
    const { error } = await this.supabase.from('shifts').delete().eq('id', id)
    check(error)
  }

  async listShabbatSettings(): Promise<ShabbatSetting[]> {
    const { data, error } = await this.supabase.from('shabbat_settings').select('*')
    check(error)
    return (data as { month: string; friday_start: string; saturday_end: string }[]).map(row => ({
      month: row.month,
      fridayStart: row.friday_start,
      saturdayEnd: row.saturday_end,
    }))
  }

  async saveShabbatSetting(setting: ShabbatSetting): Promise<void> {
    const { error } = await this.supabase.from('shabbat_settings').upsert({
      month: setting.month,
      friday_start: setting.fridayStart,
      saturday_end: setting.saturdayEnd,
    })
    check(error)
  }

  async listHolidays(): Promise<HolidayPeriod[]> {
    const { data, error } = await this.supabase.from('holiday_settings').select('*').order('start_date').order('start_time')
    check(error)
    return (data as HolidayRow[]).map(toHoliday)
  }

  async createHoliday(input: HolidayInput): Promise<HolidayPeriod> {
    const { data, error } = await this.supabase.from('holiday_settings').insert(holidayRow(input)).select().single()
    check(error)
    return toHoliday(data as HolidayRow)
  }

  async updateHoliday(id: string, input: HolidayInput): Promise<HolidayPeriod> {
    const { data, error } = await this.supabase.from('holiday_settings').update(holidayRow(input)).eq('id', id).select().single()
    check(error)
    return toHoliday(data as HolidayRow)
  }

  async deleteHoliday(id: string): Promise<void> {
    const { error } = await this.supabase.from('holiday_settings').delete().eq('id', id)
    check(error)
  }

  async listTemplates(): Promise<SlotTemplate[]> {
    const { data, error } = await this.supabase.from('shift_templates').select('*').order('day_of_week').order('sort_order')
    check(error)
    return (data as TemplateRow[]).map(row => ({
      id: row.id,
      dayOfWeek: row.day_of_week,
      label: row.label,
      group: row.grp,
      startTime: row.start_time,
      endTime: row.end_time,
      sortOrder: row.sort_order,
      isActive: row.is_active,
    }))
  }

  async saveTemplates(templates: SlotTemplate[]): Promise<void> {
    if (templates.length === 0) return
    const { error } = await this.supabase.from('shift_templates').upsert(templates.map(template => ({
      id: template.id,
      day_of_week: template.dayOfWeek,
      label: template.label,
      grp: template.group,
      start_time: template.startTime,
      end_time: template.endTime,
      sort_order: template.sortOrder,
      is_active: template.isActive,
    })))
    check(error)
  }

  async deleteTemplate(id: string): Promise<void> {
    const { error } = await this.supabase.from('shift_templates').delete().eq('id', id)
    check(error)
  }

  async getWeekData(weekStart: string): Promise<WeekData> {
    const week = normalizeWeekStart(weekStart)
    const [overrides, submissions, assignments, weeks] = await Promise.all([
      this.supabase.from('week_slot_overrides').select('*').eq('week_start', week),
      this.supabase.from('availability_submissions').select('*').eq('week_start', week),
      this.supabase.from('schedule_assignments').select('*').eq('week_start', week),
      this.supabase.from('schedule_weeks').select('*').eq('week_start', week).maybeSingle(),
    ])
    check(overrides.error)
    check(submissions.error)
    check(assignments.error)
    check(weeks.error)
    return {
      overrides: (overrides.data as OverrideRow[]).map(toOverride),
      submissions: (submissions.data as SubmissionRow[]).map(toSubmission),
      assignments: (assignments.data as AssignmentRow[]).map(row => ({
        weekStart: normalizeWeekStart(row.week_start),
        slotId: row.slot_id,
        employeeId: row.employee_id,
        internshipNote: row.internship_note,
        internshipStart: row.internship_start ?? null,
      })),
      week: weeks.data ? toWeek(weeks.data as WeekRow) : null,
    }
  }


  async saveSubmission(input: Omit<AvailabilitySubmission, 'id'>): Promise<AvailabilitySubmission> {
    const { data, error } = await this.supabase.from('availability_submissions').upsert({
      week_start: input.weekStart,
      employee_id: input.employeeId,
      is_vacation: input.isVacation,
      notes: input.notes.trim(),
      selected_slot_ids: input.selectedSlotIds,
      blocked_days: input.blockedDays,
      submitted_at: input.submittedAt,
    }, { onConflict: 'week_start,employee_id' }).select().single()
    check(error)
    return toSubmission(data as SubmissionRow)
  }

  async saveAssignment(input: ScheduleAssignment): Promise<void> {
    const { error } = await this.supabase.from('schedule_assignments').upsert({
      week_start: input.weekStart,
      slot_id: input.slotId,
      employee_id: input.employeeId,
      internship_note: input.internshipNote,
      internship_start: input.internshipNote ? input.internshipStart ?? null : null,
    }, { onConflict: 'week_start,slot_id' })
    check(error)
  }

  async deleteAssignment(weekStart: string, slotId: string): Promise<void> {
    const { error } = await this.supabase.from('schedule_assignments').delete().eq('week_start', weekStart).eq('slot_id', slotId)
    check(error)
  }

  async saveWeek(input: ScheduleWeek): Promise<ScheduleWeek> {
    const { data, error } = await this.supabase.from('schedule_weeks').upsert({
      week_start: input.weekStart,
      title: input.title,
      is_published: input.isPublished,
      published_at: input.publishedAt,
    }, { onConflict: 'week_start' }).select().single()
    check(error)
    return toWeek(data as WeekRow)
  }
}
