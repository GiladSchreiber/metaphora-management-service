import { beforeEach, expect, it, vi } from 'vitest'
import { monthlyDates } from '../../store/workforceStore'
import { MockAuthGateway, MockWorkforceRepository } from './mock'

let storage: Map<string, string>
beforeEach(() => {
  storage = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value) },
    removeItem: (key: string) => { storage.delete(key) },
  })
})

const details = { name: 'נועם כהן', idNumber: '', phone: '', bankNumber: '', bankBranch: '', bankAccount: '' }

it('rejects a code that is not 6 digits', async () => {
  await expect(new MockAuthGateway().verifyCode('a@b.co', '12')).rejects.toThrow()
})

it('makes the first worker an active admin and later sign-ups pending', async () => {
  const auth = new MockAuthGateway()
  const repo = new MockWorkforceRepository()

  await auth.verifyCode('First@Example.com', '123456')
  expect(await auth.currentEmail()).toBe('first@example.com')
  expect(await repo.getMyWorker()).toBeNull()
  const first = await repo.registerWorker(details)
  expect(first.status).toBe('active')
  expect(first.roles).toContain('admin')
  expect(first.email).toBe('first@example.com')

  await auth.verifyCode('second@example.com', '654321')
  const second = await repo.registerWorker({ ...details, name: 'אריאל' })
  expect(second.status).toBe('pending')
  expect(second.roles).toEqual(['employee'])
  await expect(repo.registerWorker(details)).rejects.toThrow('כבר נרשמת')

  await auth.signOut()
  expect(await repo.getMyWorker()).toBeNull()
})

it('notifies listeners on sign-in and sign-out', async () => {
  const auth = new MockAuthGateway()
  const seen: (string | null)[] = []
  const stop = auth.onChange(email => seen.push(email))
  await auth.verifyCode('a@b.co', '000000')
  await auth.signOut()
  stop()
  await auth.verifyCode('c@d.co', '000000')
  expect(seen).toEqual(['a@b.co', null])
})

it('seeds the default weekly slots once', async () => {
  const repo = new MockWorkforceRepository()
  const templates = await repo.listTemplates()
  expect(templates).toHaveLength(14)
  await repo.deleteTemplate(templates[0].id)
  expect(await repo.listTemplates()).toHaveLength(13)
})

it('repeats a monthly payment on the same day, clamped to short months', () => {
  expect(monthlyDates('2026-01-31', 3)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31'])
  expect(monthlyDates('2026-11-15', 3)).toEqual(['2026-11-15', '2026-12-15', '2027-01-15'])
})
