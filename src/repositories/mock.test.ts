import { beforeEach, expect, it, vi } from 'vitest'
import { buildSeed } from '../data/seed'
import { MockRepository } from './mock'

vi.mock('../data/loadContacts', () => ({ loadContactSeeds: () => [] }))

let saved: string | null
beforeEach(() => {
  saved = null
  vi.stubGlobal('localStorage', {
    getItem: () => saved,
    setItem: (_key: string, value: string) => { saved = value },
  })
})

it('loads old contacts with empty supplier fields without changing their original information', async () => {
  const seed = buildSeed([{ name: 'Supplier', phone: '0501234567', email: '', role: 'Delivery', notes: 'Original notes' }])
  const oldContact = seed.contacts[0]
  saved = JSON.stringify({ ...seed, contacts: [{
    id: oldContact.id, name: oldContact.name, phone: oldContact.phone, email: oldContact.email,
    role: oldContact.role, notes: oldContact.notes, createdAt: oldContact.createdAt,
  }] })
  const contact = (await new MockRepository().load()).contacts[0]
  expect(contact).toEqual(oldContact)
})

it('saves, reloads, partially edits, and clears supplier contact details', async () => {
  const repo = new MockRepository()
  await repo.saveContact({
    name: 'Supplier', phone: '0501234567', email: '', role: '', notes: '',
    supplierCategories: ['food', 'coffee_tea'], deliveryDays: [0, 3], orderingMethods: ['app', 'website', 'whatsapp'],
    appUrl: 'https://app.example/order', websiteUrl: 'supplier.example', whatsappNumber: '+972 50 123 4567',
    customerNumber: '00123', accountUsername: 'supplier-user', passwordManagerUrl: 'https://vault.example/item/123',
  })
  let contact = (await new MockRepository().load()).contacts[0]
  expect(contact).toMatchObject({
    supplierCategories: ['food', 'coffee_tea'], deliveryDays: [0, 3], orderingMethods: ['app', 'website', 'whatsapp'],
    websiteUrl: 'https://supplier.example/', customerNumber: '00123', accountUsername: 'supplier-user',
    passwordManagerUrl: 'https://vault.example/item/123',
  })
  await repo.saveContact({ id: contact.id, name: 'Renamed', phone: contact.phone, email: '', role: '', notes: '' })
  expect((await repo.load()).contacts[0]).toEqual({ ...contact, name: 'Renamed' })
  contact = (await repo.load()).contacts[0]
  await repo.saveContact({
    ...contact, supplierCategories: [], deliveryDays: [], orderingMethods: [], appUrl: '', websiteUrl: '',
    whatsappNumber: '', customerNumber: '', accountUsername: '', passwordManagerUrl: '',
  })
  expect((await new MockRepository().load()).contacts[0]).toMatchObject({
    supplierCategories: [], deliveryDays: [], orderingMethods: [], customerNumber: '', accountUsername: '', passwordManagerUrl: '',
  })
})

it('rejects unsafe supplier links without writing a contact', async () => {
  const repo = new MockRepository()
  await expect(repo.saveContact({
    name: 'Supplier', phone: '', email: '', role: '', notes: '', passwordManagerUrl: 'javascript:alert(1)',
  })).rejects.toThrow()
  expect((await repo.load()).contacts).toEqual([])
})

it('upgrades a stored single receipt and keeps several files, the payer and the sent mark', async () => {
  const old = buildSeed([])
  const stored = {
    ...old,
    partners: old.partners.map(partner => ({ id: partner.id, name: partner.name, sortOrder: partner.sortOrder })),
    expenses: [{
      id: 'e-old', date: '2026-11-01', topic: 'ישן', payerId: 'p-noam', categoryId: old.categories[0].id,
      amount: 10, description: '', receiptUrl: 'data:image/jpeg;base64,AA', createdAt: '2026-11-01T00:00:00Z',
    }],
  }
  saved = JSON.stringify(stored)
  const repo = new MockRepository()
  let data = await repo.load()
  expect(data.partners.find(p => p.id === 'p-ariel')?.isPayer).toBe(true)
  expect(data.expenses[0]).toMatchObject({ receiptUrls: ['data:image/jpeg;base64,AA'], docType: null, sentAt: null })

  await repo.saveExpense({
    ...data.expenses[0], payerId: null,
    keepReceiptUrls: [], newReceipts: ['data:application/pdf;base64,BB', 'data:image/jpeg;base64,CC'],
  })
  await repo.setExpensesSent(['e-old'], true)
  data = await new MockRepository().load()
  expect(data.expenses[0].payerId).toBeNull()
  expect(data.expenses[0].receiptUrls).toEqual(['data:application/pdf;base64,BB', 'data:image/jpeg;base64,CC'])
  expect(data.expenses[0].sentAt).not.toBeNull()
})
