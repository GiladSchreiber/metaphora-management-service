import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Worker } from '../lib/workforce/types'

// A fake sign-in service and worker lookup, so each test controls the session and the network.
const fake = vi.hoisted(() => ({
  session: null as string | null,
  resumable: new Set<string>(),
  getMyWorker: (() => Promise.resolve(null)) as () => Promise<unknown>,
  listeners: new Set<(email: string | null) => void>(),
}))

vi.mock('../repositories/workforce', () => ({
  auth: {
    isLocal: true,
    currentEmail: async () => fake.session,
    onChange: (listener: (email: string | null) => void) => {
      fake.listeners.add(listener)
      return () => fake.listeners.delete(listener)
    },
    resume: async (email: string) => {
      if (!fake.resumable.has(email)) return false
      fake.session = email
      fake.listeners.forEach(listener => listener(email))
      return true
    },
    signOut: async () => {
      fake.session = null
      fake.listeners.forEach(listener => listener(null))
    },
  },
  workforceRepo: { getMyWorker: () => fake.getMyWorker() },
}))

const { useAuthStore } = await import('./authStore')

const worker = { id: 'w1', name: 'נועם', roles: ['admin'], status: 'active' } as unknown as Worker
let storage: Map<string, string>
let stop: () => void = () => {}

beforeEach(() => {
  vi.useFakeTimers()
  storage = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value) },
    removeItem: (key: string) => { storage.delete(key) },
  })
  fake.session = null
  fake.resumable.clear()
  fake.listeners.clear()
  fake.getMyWorker = () => Promise.resolve(worker)
  useAuthStore.setState({ status: 'loading', email: null, worker: null, error: '' })
})

afterEach(() => {
  stop()
  vi.useRealTimers()
})

async function start() {
  stop = useAuthStore.getState().init()
  await vi.runAllTimersAsync()
  return useAuthStore.getState()
}

it('opens the site for a saved session and remembers the email', async () => {
  fake.session = 'noam@example.com'
  expect((await start()).status).toBe('ready')
  expect(storage.get('metaphora-remembered-email')).toBe('noam@example.com')
})

it('rides out a short network failure instead of asking to sign in again', async () => {
  fake.session = 'noam@example.com'
  let calls = 0
  fake.getMyWorker = () => (++calls < 3 ? Promise.reject(new Error('Failed to fetch')) : Promise.resolve(worker))
  expect((await start()).status).toBe('ready')
})

it('keeps the session when the details cannot load, and can try again', async () => {
  fake.session = 'noam@example.com'
  fake.getMyWorker = () => Promise.reject(new Error('Failed to fetch'))
  const state = await start()
  expect(state.status).toBe('unreachable')
  expect(fake.session).toBe('noam@example.com')

  fake.getMyWorker = () => Promise.resolve(worker)
  const retry = useAuthStore.getState().retry()
  await vi.runAllTimersAsync()
  await retry
  expect(useAuthStore.getState().status).toBe('ready')
})

it('signs a remembered email-only account back in, as the Baroque site does', async () => {
  storage.set('metaphora-remembered-email', 'dana@example.com')
  fake.resumable.add('dana@example.com')
  const state = await start()
  expect(state.status).toBe('ready')
  expect(state.email).toBe('dana@example.com')
})

it('asks to sign in when a remembered account has its own password', async () => {
  storage.set('metaphora-remembered-email', 'boss@example.com')
  expect((await start()).status).toBe('signedOut')
})

it('does not sign back in after signing out on purpose', async () => {
  fake.session = 'dana@example.com'
  fake.resumable.add('dana@example.com')
  await start()
  await useAuthStore.getState().signOut()
  expect(storage.has('metaphora-remembered-email')).toBe(false)

  stop()
  useAuthStore.setState({ status: 'loading' })
  expect((await start()).status).toBe('signedOut')
})
