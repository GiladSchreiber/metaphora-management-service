import { contactDetails } from '../lib/contactDetails'
import type { AppData, Category, Partner } from '../types'

export const PARTNERS: Partner[] = [
  { id: 'p-gilad', name: 'גלעד', sortOrder: 0, isPayer: true },
  { id: 'p-noam', name: 'נועם', sortOrder: 1, isPayer: true },
  { id: 'p-ariel', name: 'אריאל', sortOrder: 2, isPayer: true },
]

// Expense categories. Expenses no longer ask for one, so new ones use the first.
const CATEGORIES = ['עסקה', 'פתיחת חברה', 'שותפות', 'רישוי', 'כוח אדם', 'תחזוקה וציוד', 'ספקים', 'שוטף', 'חוזה', 'שיפוצים', 'צוות']

export interface ContactSeed {
  name: string
  phone: string
  role: string
  email: string
  notes: string
}

export function buildCategories(): Category[] {
  return CATEGORIES.map((name, index) => ({
    id: `cat-${String(index + 1).padStart(2, '0')}`,
    name,
    sortOrder: index,
  }))
}

export function buildSeed(contacts: ContactSeed[]): AppData {
  const categories = buildCategories()
  const createdAt = '2026-11-07T08:00:00.000Z'
  return {
    partners: PARTNERS.map(partner => ({ ...partner })),
    categories,
    expenses: [],
    contacts: contacts.map((contact, index) => ({
      ...contactDetails(),
      id: `contact-${String(index + 1).padStart(2, '0')}`,
      name: contact.name,
      phone: contact.phone,
      role: contact.role,
      email: contact.email,
      notes: contact.notes,
      createdAt,
    })),
  }
}
