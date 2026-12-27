import { create } from 'zustand'
import { errorMessage } from '../lib/format'
import { auth, workforceRepo } from '../repositories/workforce'
import type { Worker, WorkerRegistration } from '../lib/workforce/types'

/**
 * loading      — checking the saved session
 * signedOut    — show the sign-in
 * needsProfile — signed in, has not filled their details yet
 * pending      — waiting for an admin to approve
 * inactive     — removed from the team
 * ready        — active worker
 * unreachable  — signed in, but the details could not be loaded (offline). Not signed out.
 */
export type AuthStatus = 'loading' | 'signedOut' | 'needsProfile' | 'pending' | 'inactive' | 'ready' | 'unreachable'

/**
 * The last signed-in email, kept in this browser as in the Baroque site. It fills in the
 * sign-in form, and signs email-only accounts back in if the session was lost.
 * No password is kept.
 */
const REMEMBERED_EMAIL_KEY = 'metaphora-remembered-email'

export function rememberedEmail(): string {
  try {
    return localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? ''
  } catch {
    return ''
  }
}

function remember(email: string | null) {
  try {
    if (email) localStorage.setItem(REMEMBERED_EMAIL_KEY, email)
  } catch {
    // Storage blocked (private mode): nothing to remember.
  }
}

function forget() {
  try {
    localStorage.removeItem(REMEMBERED_EMAIL_KEY)
  } catch {
    // Storage blocked.
  }
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** Load the worker, trying again a few times on a weak connection (e.g. a phone just woken up). */
async function getMyWorkerWithRetry(): Promise<Worker | null> {
  const delays = [700, 2000]
  for (let attempt = 0; ; attempt++) {
    try {
      return await workforceRepo.getMyWorker()
    } catch (err) {
      if (attempt >= delays.length) throw err
      await wait(delays[attempt])
    }
  }
}

interface AuthState {
  status: AuthStatus
  email: string | null
  worker: Worker | null
  error: string
  init: () => () => void
  /** Resolves 'needsPassword' when the account must also give its password. */
  signInWithEmail: (email: string) => Promise<'signedIn' | 'needsPassword'>
  signIn: (email: string, password: string) => Promise<void>
  register: (input: WorkerRegistration) => Promise<void>
  refreshWorker: () => Promise<void>
  /** Try again after 'unreachable'. */
  retry: () => Promise<void>
  signOut: () => Promise<void>
}

function statusFor(worker: Worker | null): AuthStatus {
  if (!worker) return 'needsProfile'
  if (worker.status === 'pending') return 'pending'
  if (worker.status === 'inactive') return 'inactive'
  return 'ready'
}

let loadSequence = 0

export const useAuthStore = create<AuthState>((set, get) => {
  async function load(email: string | null) {
    const sequence = ++loadSequence
    if (!email) {
      set({ status: 'signedOut', email: null, worker: null })
      return
    }
    remember(email)
    try {
      const worker = await getMyWorkerWithRetry()
      if (sequence !== loadSequence) return
      set({ email, worker, status: statusFor(worker), error: '' })
    } catch (err) {
      if (sequence !== loadSequence) return
      // Still signed in: keep the session and offer to try again instead of the sign-in.
      set({ email, worker: null, status: 'unreachable', error: errorMessage(err) })
    }
  }

  /** No session in this browser: sign a remembered email-only account back in. */
  async function resumeOrSignOut() {
    const email = rememberedEmail()
    if (email) {
      try {
        if (await auth.resume(email)) {
          await load(await auth.currentEmail())
          return
        }
      } catch {
        // Offline or refused: fall back to the sign-in.
      }
    }
    await load(null)
  }

  return {
    status: 'loading',
    email: null,
    worker: null,
    error: '',

    init: () => {
      let lastEmail: string | null | undefined
      let started = false
      const handle = (email: string | null) => {
        // Token refreshes repeat the same email. Reload only when the user changes.
        if (email === lastEmail) return
        lastEmail = email
        void load(email)
      }
      // Changes after start-up (sign-in, sign-out, another tab).
      const unsubscribe = auth.onChange(email => { if (started) handle(email) })
      void auth.currentEmail()
        .then(email => {
          started = true
          if (email) handle(email)
          else {
            lastEmail = null
            void resumeOrSignOut()
          }
        })
        .catch(err => {
          started = true
          // The saved session could not be read (offline while renewing it). Do not sign out.
          set({ status: 'unreachable', error: errorMessage(err) })
        })
      return unsubscribe
    },

    signInWithEmail: async email => {
      const result = await auth.signInWithEmail(email)
      if (result === 'signedIn') await load(await auth.currentEmail())
      return result
    },

    signIn: async (email, password) => {
      await auth.signIn(email, password)
      await load(await auth.currentEmail())
    },

    register: async input => {
      const worker = await workforceRepo.registerWorker(input)
      set({ worker, status: statusFor(worker) })
    },

    refreshWorker: async () => {
      await load(get().email)
    },

    retry: async () => {
      set({ status: 'loading', error: '' })
      try {
        const email = await auth.currentEmail()
        if (email) await load(email)
        else await resumeOrSignOut()
      } catch (err) {
        set({ status: 'unreachable', error: errorMessage(err) })
      }
    },

    signOut: async () => {
      // Signing out on purpose: do not sign back in on the next visit.
      forget()
      await auth.signOut()
      set({ status: 'signedOut', email: null, worker: null, error: '' })
    },
  }
})

/** The active signed-in worker. Only call inside the signed-in app. */
export function useMe(): Worker {
  const worker = useAuthStore(state => state.worker)
  if (!worker) throw new Error('אין משתמש מחובר')
  return worker
}
