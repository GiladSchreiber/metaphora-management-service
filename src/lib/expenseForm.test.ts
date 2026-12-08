import { describe, expect, it } from 'vitest'
import { applyExtraction, COMPANY_PAYER, emptyForm, formFromExpense, formToDraft, reanalysisDraft } from './expenseForm'
import type { Expense, ExtractionResult } from '../types'

const expense: Expense = {
  id: 'e1',
  date: '2026-11-01',
  topic: 'מסמך שלא נקרא',
  payerId: null,
  categoryId: 'cat-food',
  amount: 0,
  description: 'קניות',
  docType: 'unread',
  supplierName: '',
  supplierTaxId: null,
  docNumber: null,
  amountBeforeVat: null,
  vatAmount: null,
  receiptUrls: ['https://x/attachments/expenses/e1/a.jpg'],
  lines: [],
  sentAt: null,
  createdAt: '2026-11-01T10:00:00Z',
}

const extraction: ExtractionResult = {
  doc_type: 'tax_invoice',
  supplier_name: 'תנובה',
  supplier_tax_id: '511',
  doc_number: '42',
  doc_date: '2026-11-03',
  total_before_vat: 100,
  vat_amount: 18,
  total_with_vat: 118,
  lines: [
    { description: 'חלב 3%', quantity: 12, unit: 'ליטר', unit_price: 6.5, line_total: 78 },
    { description: '  ', quantity: 1, unit: null, unit_price: null, line_total: 1 },
  ],
}

describe('expense form', () => {
  it('stores the company as an empty payer', () => {
    const result = formToDraft({ ...emptyForm({ payer: COMPANY_PAYER, categoryId: 'c' }), topic: 'x', amount: '10' })
    expect('draft' in result && result.draft.payerId).toBeNull()
  })

  it('asks for a payer, a category and an amount', () => {
    const base = { ...emptyForm(), topic: 'x', amount: '10', categoryId: 'c' }
    expect(formToDraft(base)).toMatchObject({ draft: { payerId: null } })
    expect(formToDraft({ ...base, payer: '' })).toEqual({ error: 'יש לבחור מי שילם' })
    expect(formToDraft({ ...base, payer: 'p', categoryId: '' })).toEqual({ error: 'יש לבחור קטגוריה' })
    expect(formToDraft({ ...base, payer: 'p', amount: '' })).toEqual({ error: 'יש להזין סכום גדול מאפס' })
  })

  it('lets an unread document be saved without an amount, to read later', () => {
    const result = formToDraft({ ...emptyForm({ payer: 'p', categoryId: 'c' }), docType: 'unread' })
    expect(result).toMatchObject({ draft: { amount: 0, docType: 'unread', topic: 'מסמך שלא נקרא' } })
  })

  it('uses the supplier as the topic and completes VAT', () => {
    const result = formToDraft({ ...emptyForm({ payer: 'p', categoryId: 'c' }), supplierName: 'תנובה', amountBeforeVat: '100', vatAmount: '18' })
    expect(result).toMatchObject({ draft: { topic: 'תנובה', amount: 118, amountBeforeVat: 100, vatAmount: 18 } })
  })

  it('fills from an extraction without touching the payer, and reuses the supplier category', () => {
    const previous = { ...expense, docType: 'tax_invoice' as const, supplierName: 'תנובה', categoryId: 'cat-milk' }
    const form = applyExtraction(emptyForm({ payer: 'p-noam', categoryId: 'cat-first' }), extraction, [previous])
    expect(form).toMatchObject({ payer: 'p-noam', categoryId: 'cat-milk', topic: 'תנובה', amount: '118', docNumber: '42', date: '2026-11-03' })
  })

  it('reads the product lines and saves the edited ones', () => {
    const form = applyExtraction(emptyForm({ payer: 'p', categoryId: 'c' }), extraction, [])
    expect(form.lines).toEqual([{ description: 'חלב 3%', quantity: '12', unit: 'ליטר', unitPrice: 6.5, lineTotal: '78' }])
    const edited = { ...form, lines: [...form.lines, { description: '', quantity: '', unit: null, unitPrice: null, lineTotal: '' }] }
    expect(formToDraft(edited)).toMatchObject({
      draft: { lines: [{ description: 'חלב 3%', quantity: 12, unit: 'ליטר', unitPrice: 6.5, lineTotal: 78 }] },
    })
    expect(reanalysisDraft(expense, extraction).lines).toHaveLength(1)
  })

  it('shows an unread zero amount as empty', () => {
    expect(formFromExpense(expense)).toMatchObject({ amount: '', payer: COMPANY_PAYER, docType: 'unread' })
  })

  it('keeps the payer and category when an unread document is read later', () => {
    expect(reanalysisDraft(expense, extraction)).toMatchObject({
      id: 'e1', payerId: null, categoryId: 'cat-food', topic: 'תנובה', amount: 118, docType: 'tax_invoice', date: '2026-11-03',
    })
  })
})
