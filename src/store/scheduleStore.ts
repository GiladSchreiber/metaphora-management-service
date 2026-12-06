import { create } from 'zustand'
import { errorMessage } from '../lib/format'
import { normalizeWeekStart } from '../lib/workforce/scheduling'
import { workforceRepo } from '../repositories/workforce'
import type {
  AvailabilitySubmission,
  ScheduleAssignment,
  ScheduleWeek,
  SlotTemplate,
  WeekData,
} from '../lib/workforce/types'

const emptyWeek = (): WeekData => ({ overrides: [], submissions: [], assignments: [], week: null })

interface ScheduleState {
  templates: SlotTemplate[]
  templatesLoaded: boolean
  weeks: Record<string, WeekData>
  loadingWeeks: Record<string, boolean>
  error: string
  clearError: () => void
  loadTemplates: () => Promise<void>
  loadWeek: (weekStart: string) => Promise<void>
  addTemplate: (input: Omit<SlotTemplate, 'id'>) => Promise<void>
  updateTemplate: (id: string, patch: Partial<SlotTemplate>) => Promise<void>
  /** New order of one day's slots. */
  reorderTemplates: (orderedIds: string[]) => Promise<void>
  deleteTemplate: (id: string) => Promise<void>
  saveSubmission: (input: Omit<AvailabilitySubmission, 'id'>) => Promise<void>
  setAssignment: (input: ScheduleAssignment) => Promise<void>
  removeAssignment: (weekStart: string, slotId: string) => Promise<void>
  saveWeek: (input: ScheduleWeek) => Promise<void>
}

const EMPTY_WEEK: WeekData = Object.freeze(emptyWeek()) as WeekData

/** Stable empty value, so it is safe to use inside a store selector. */
export function weekOf(state: Pick<ScheduleState, 'weeks'>, weekStart: string): WeekData {
  return state.weeks[normalizeWeekStart(weekStart)] ?? EMPTY_WEEK
}

export const useScheduleStore = create<ScheduleState>((set, get) => {
  function patchWeek(weekStart: string, patch: (week: WeekData) => WeekData) {
    const key = normalizeWeekStart(weekStart)
    set(state => ({ weeks: { ...state.weeks, [key]: patch(state.weeks[key] ?? emptyWeek()) } }))
  }

  /** Apply a change now, save it, and undo it if saving fails. */
  async function optimistic(apply: () => void, undo: () => void, persist: () => Promise<unknown>) {
    apply()
    try {
      await persist()
    } catch (err) {
      undo()
      set({ error: `השמירה נכשלה. ${errorMessage(err)}` })
      throw err
    }
  }

  return {
    templates: [],
    templatesLoaded: false,
    weeks: {},
    loadingWeeks: {},
    error: '',

    clearError: () => set({ error: '' }),

    loadTemplates: async () => {
      try {
        const templates = await workforceRepo.listTemplates()
        set({ templates, templatesLoaded: true })
      } catch (err) {
        set({ error: errorMessage(err) })
      }
    },

    loadWeek: async weekStart => {
      const key = normalizeWeekStart(weekStart)
      set(state => ({ loadingWeeks: { ...state.loadingWeeks, [key]: true } }))
      try {
        const data = await workforceRepo.getWeekData(key)
        set(state => ({ weeks: { ...state.weeks, [key]: data } }))
      } catch (err) {
        set({ error: errorMessage(err) })
      } finally {
        set(state => ({ loadingWeeks: { ...state.loadingWeeks, [key]: false } }))
      }
    },

    addTemplate: async input => {
      const template: SlotTemplate = { ...input, id: `t-${crypto.randomUUID()}` }
      await optimistic(
        () => set(state => ({ templates: [...state.templates, template] })),
        () => set(state => ({ templates: state.templates.filter(item => item.id !== template.id) })),
        () => workforceRepo.saveTemplates([template]),
      )
    },

    updateTemplate: async (id, patch) => {
      const previous = get().templates.find(item => item.id === id)
      if (!previous) return
      const next = { ...previous, ...patch }
      await optimistic(
        () => set(state => ({ templates: state.templates.map(item => item.id === id ? next : item) })),
        () => set(state => ({ templates: state.templates.map(item => item.id === id ? previous : item) })),
        () => workforceRepo.saveTemplates([next]),
      )
    },

    reorderTemplates: async orderedIds => {
      const previous = get().templates
      const order = new Map(orderedIds.map((id, index) => [id, index + 1]))
      const next = previous.map(item => order.has(item.id) ? { ...item, sortOrder: order.get(item.id)! } : item)
      await optimistic(
        () => set({ templates: next }),
        () => set({ templates: previous }),
        () => workforceRepo.saveTemplates(next.filter(item => order.has(item.id))),
      )
    },

    deleteTemplate: async id => {
      const previous = get().templates
      await optimistic(
        () => set({ templates: previous.filter(item => item.id !== id) }),
        () => set({ templates: previous }),
        () => workforceRepo.deleteTemplate(id),
      )
    },

    saveSubmission: async input => {
      const saved = await workforceRepo.saveSubmission({ ...input, weekStart: normalizeWeekStart(input.weekStart) })
      patchWeek(saved.weekStart, week => ({
        ...week,
        submissions: [...week.submissions.filter(item => item.employeeId !== saved.employeeId), saved],
      }))
    },

    setAssignment: async input => {
      const assignment = { ...input, weekStart: normalizeWeekStart(input.weekStart) }
      const previous = weekOf(get(), assignment.weekStart).assignments
      await optimistic(
        () => patchWeek(assignment.weekStart, week => ({
          ...week,
          assignments: [...week.assignments.filter(item => item.slotId !== assignment.slotId), assignment],
        })),
        () => patchWeek(assignment.weekStart, week => ({ ...week, assignments: previous })),
        () => workforceRepo.saveAssignment(assignment),
      )
    },

    removeAssignment: async (weekStart, slotId) => {
      const key = normalizeWeekStart(weekStart)
      const previous = weekOf(get(), key).assignments
      await optimistic(
        () => patchWeek(key, week => ({ ...week, assignments: week.assignments.filter(item => item.slotId !== slotId) })),
        () => patchWeek(key, week => ({ ...week, assignments: previous })),
        () => workforceRepo.deleteAssignment(key, slotId),
      )
    },

    saveWeek: async input => {
      const saved = await workforceRepo.saveWeek({ ...input, weekStart: normalizeWeekStart(input.weekStart) })
      patchWeek(saved.weekStart, week => ({ ...week, week: saved }))
    },
  }
})
