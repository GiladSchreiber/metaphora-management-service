import { contactDetails, prepareContactDetails } from '../lib/contactDetails'
import { buildSeed } from '../data/seed'
import { loadContactSeeds } from '../data/loadContacts'
import { assertCategoryFree, assertPartnerFree, assertUniqueName } from '../lib/guards'
import { newId } from '../lib/format'
import type {
  AppData,
  Contact,
  ContactDraft,
  Expense,
  ExpenseDraft,
  Repository,
} from '../types'

const STORAGE_KEY = 'metaphora.v1'

function seed(): AppData {
  return buildSeed(loadContactSeeds())
}

function read(): AppData {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return write(seed())
  try {
    const parsed = JSON.parse(raw) as AppData
    if (!parsed.partners || !parsed.categories || !parsed.expenses || !parsed.contacts) {
      return write(seed())
    }
    // Tasks were removed; drop any stored in this browser.
    delete (parsed as AppData & { tasks?: unknown }).tasks
    parsed.contacts = parsed.contacts.map(contact => ({ ...contact, ...contactDetails(contact) }))
    parsed.partners = parsed.partners.map(partner => ({ ...partner, isPayer: partner.isPayer ?? true }))
    parsed.expenses = parsed.expenses.map(expense => upgradeExpense(expense))
    return parsed
  } catch {
    return write(seed())
  }
}

/** Expenses stored before receipts had several files and document details. */
function upgradeExpense(expense: Expense & { receiptUrl?: string | null }): Expense {
  const { receiptUrl, ...rest } = expense
  return {
    ...rest,
    docType: rest.docType ?? null,
    supplierName: rest.supplierName ?? '',
    supplierTaxId: rest.supplierTaxId ?? null,
    docNumber: rest.docNumber ?? null,
    amountBeforeVat: rest.amountBeforeVat ?? null,
    vatAmount: rest.vatAmount ?? null,
    lines: rest.lines ?? [],
    receiptUrls: rest.receiptUrls ?? (receiptUrl ? [receiptUrl] : []),
    sentAt: rest.sentAt ?? null,
  }
}

function write(data: AppData): AppData {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  } catch {
    throw new Error('הדפדפן מלא. מחקו תמונות ישנות, או חברו Supabase לאחסון.')
  }
  return data
}

function nextOrder(items: { sortOrder: number }[]): number {
  return items.reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1
}

export class MockRepository implements Repository {
  async load(): Promise<AppData> {
    const data = read()
    return {
      ...data,
      partners: [...data.partners].sort((a, b) => a.sortOrder - b.sortOrder),
      categories: [...data.categories].sort((a, b) => a.sortOrder - b.sortOrder),
    }
  }

  async savePartner(input: { id?: string; name: string }): Promise<void> {
    const data = read()
    const name = assertUniqueName(data.partners, input.name, input.id)
    if (input.id) {
      const partner = data.partners.find(item => item.id === input.id)
      if (!partner) throw new Error('השותף לא נמצא')
      partner.name = name
    } else {
      data.partners.push({ id: newId('p'), name, sortOrder: nextOrder(data.partners), isPayer: true })
    }
    write(data)
  }

  async deletePartner(id: string): Promise<void> {
    const data = read()
    assertPartnerFree(data, id)
    data.partners = data.partners.filter(partner => partner.id !== id)
    write(data)
  }

  async saveCategory(input: { id?: string; name: string }): Promise<string> {
    const data = read()
    const name = assertUniqueName(data.categories, input.name, input.id)
    if (input.id) {
      const category = data.categories.find(item => item.id === input.id)
      if (!category) throw new Error('הקטגוריה לא נמצאה')
      category.name = name
      write(data)
      return category.id
    }
    const category = { id: newId('cat'), name, sortOrder: nextOrder(data.categories) }
    data.categories.push(category)
    write(data)
    return category.id
  }

  async deleteCategory(id: string): Promise<void> {
    const data = read()
    assertCategoryFree(data, id)
    data.categories = data.categories.filter(category => category.id !== id)
    write(data)
  }

  async saveExpense(input: ExpenseDraft): Promise<void> {
    const data = read()
    const existing = input.id ? data.expenses.find(expense => expense.id === input.id) : undefined
    if (input.id && !existing) throw new Error('ההוצאה לא נמצאה')
    const previous = existing?.receiptUrls ?? []
    const kept = input.keepReceiptUrls ? previous.filter(url => input.keepReceiptUrls!.includes(url)) : previous
    const expense: Expense = {
      id: existing?.id ?? newId('exp'),
      date: input.date,
      topic: input.topic.trim(),
      payerId: input.payerId,
      categoryId: input.categoryId,
      amount: input.amount,
      description: input.description.trim(),
      docType: input.docType !== undefined ? input.docType : existing?.docType ?? null,
      supplierName: (input.supplierName ?? existing?.supplierName ?? '').trim(),
      supplierTaxId: input.supplierTaxId !== undefined ? input.supplierTaxId : existing?.supplierTaxId ?? null,
      docNumber: (input.docNumber !== undefined ? input.docNumber : existing?.docNumber ?? null)?.trim() || null,
      amountBeforeVat: input.amountBeforeVat !== undefined ? input.amountBeforeVat : existing?.amountBeforeVat ?? null,
      vatAmount: input.vatAmount !== undefined ? input.vatAmount : existing?.vatAmount ?? null,
      receiptUrls: [...kept, ...(input.newReceipts ?? [])],
      lines: input.lines ?? existing?.lines ?? [],
      sentAt: existing?.sentAt ?? null,
      uploadedByName: existing ? existing.uploadedByName ?? null : input.uploadedByName ?? null,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    }
    data.expenses = existing
      ? data.expenses.map(item => item.id === expense.id ? expense : item)
      : [expense, ...data.expenses]
    write(data)
  }

  async deleteExpense(id: string): Promise<void> {
    const data = read()
    data.expenses = data.expenses.filter(expense => expense.id !== id)
    write(data)
  }

  async setExpensesSent(ids: string[], sent: boolean): Promise<void> {
    const data = read()
    const sentAt = sent ? new Date().toISOString() : null
    data.expenses = data.expenses.map(expense => ids.includes(expense.id) ? { ...expense, sentAt } : expense)
    write(data)
  }

  async saveContact(input: ContactDraft): Promise<void> {
    const data = read()
    const existing = input.id ? data.contacts.find(contact => contact.id === input.id) : undefined
    if (input.id && !existing) throw new Error('איש הקשר לא נמצא')
    const contact: Contact = {
      ...prepareContactDetails({ ...existing, ...input }),
      id: existing?.id ?? newId('contact'),
      name: input.name.trim(),
      phone: input.phone.trim(),
      role: input.role.trim(),
      email: input.email.trim(),
      notes: input.notes.trim(),
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    }
    data.contacts = existing
      ? data.contacts.map(item => item.id === contact.id ? contact : item)
      : [contact, ...data.contacts]
    write(data)
  }

  async deleteContact(id: string): Promise<void> {
    const data = read()
    data.contacts = data.contacts.filter(contact => contact.id !== id)
    write(data)
  }
}
