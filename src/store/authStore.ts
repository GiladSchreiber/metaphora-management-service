import { create } from 'zustand'
import { errorMessage } from '../lib/format'
import { auth, workforceRepo } from '../repositories/workforce'
import type { Worker, WorkerRegistration } from '../lib/workforce/types'

/**
 * loading      — checking the saved session
 * signedOut    — show the email sign-in
 * needsProfile — signed in, has not filled their details yet
 * pending      — waiting for an admin to approve
 * inactive     — removed from the team
 * ready        — active worker
 */
export type AuthStatus = 'loading' | 'signedOut' | 'needsProfile' | 'pending' | 'inactive' | 'ready'

interface AuthState {
  status: AuthStatus
  email: string | null
  worker: Worker | null
  error: string
  init: () => () => void
  sendCode: (email: string) => Promise<void>
  verifyCode: (email: string, code: string) => Promise<void>
  signInWithPassword: (email: string, password: string) => Promise<void>
  register: (input: WorkerRegistration) => Promise<void>
  refreshWorker: () => Promise<void>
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
    try {
      const worker = await workforceRepo.getMyWorker()
      if (sequence !== loadSequence) return
      set({ email, worker, status: statusFor(worker), error: '' })
    } catch (err) {
      if (sequence !== loadSequence) return
      set({ email, worker: null, status: 'signedOut', error: errorMessage(err) })
    }
  }

  return {
    status: 'loading',
    email: null,
    worker: null,
    error: '',

    init: () => {
      let lastEmail: string | null | undefined
      const handle = (email: string | null) => {
        // Token refreshes repeat the same email. Reload only when the user changes.
        if (email === lastEmail) return
        lastEmail = email
        void load(email)
      }
      const unsubscribe = auth.onChange(handle)
      void auth.currentEmail().then(handle).catch(err => set({ status: 'signedOut', error: errorMessage(err) }))
      return unsubscribe
    },

    sendCode: async email => {
      await auth.sendCode(email)
    },

    verifyCode: async (email, code) => {
      await auth.verifyCode(email, code)
      await load(await auth.currentEmail())
    },

    signInWithPassword: async (email, password) => {
      await auth.signInWithPassword(email, password)
      await load(await auth.currentEmail())
    },

    register: async input => {
      const worker = await workforceRepo.registerWorker(input)
      set({ worker, status: statusFor(worker) })
    },

    refreshWorker: async () => {
      await load(get().email)
    },

    signOut: async () => {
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
