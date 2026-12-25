import { describe, expect, it } from 'vitest'
import { emptyForm, formToDraft, lineToForm } from './expenseForm'
import { extractionToFields, hasShortages, isChecklistLine, signedAmount } from './receipts'
import type { ExpenseLine } from '../types'

const line = (patch: Partial<ExpenseLine> = {}): ExpenseLine => ({
  description: 'חלב 3%',
  quantity: 12,
  unit: 'יח׳',
  unitPrice: 5,
  lineTotal: 60,
  ...patch,
})

describe('documents scanned by the team', () => {
  it('does not count a delivery note in the totals', () => {
    expect(signedAmount({ amount: 300, docType: 'delivery_note' })).toBe(0)
    expect(signedAmount({ amount: 300, docType: 'tax_invoice' })).toBe(300)
    expect(signedAmount({ amount: 300, docType: 'credit_note' })).toBe(-300)
  })

  it('reads a delivery note type from the reader', () => {
    expect(extractionToFields({
      doc_type: 'delivery_note', supplier_name: 'תנובה', supplier_tax_id: null, doc_number: '7',
      doc_date: null, total_before_vat: null, vat_amount: null, total_with_vat: null,
    }).docType).toBe('delivery_note')
  })

  it('skips deposits in the checklist', () => {
    expect(isChecklistLine(line())).toBe(true)
    expect(isChecklistLine(line({ description: 'פקדון בקבוקים' }))).toBe(false)
    expect(isChecklistLine(line({ description: 'פיקדון ארגז' }))).toBe(false)
  })

  it('flags missing or partial items', () => {
    expect(hasShortages([line({ receivedStatus: 'ok' }), line()])).toBe(false)
    expect(hasShortages([line({ receivedStatus: 'ok' }), line({ receivedStatus: 'partial' })])).toBe(true)
    expect(hasShortages([line({ receivedStatus: 'missing' })])).toBe(true)
  })

  it('lets an admin save a delivery note without prices', () => {
    const result = formToDraft({ ...emptyForm({ categoryId: 'cat-food' }), topic: 'תנובה', docType: 'delivery_note' })
    expect('error' in result).toBe(false)
    const invoice = formToDraft({ ...emptyForm({ categoryId: 'cat-food' }), topic: 'תנובה', docType: 'tax_invoice' })
    expect('error' in invoice).toBe(true)
  })

  it('keeps what the team marked when an admin edits the expense', () => {
    const form = {
      ...emptyForm({ categoryId: 'cat-food' }),
      topic: 'תנובה',
      amount: '60',
      lines: [lineToForm(line({ receivedStatus: 'partial', receivedNote: 'הגיעו 10' })), lineToForm(line({ description: 'גבינה' }))],
    }
    const result = formToDraft(form)
    if ('error' in result) throw new Error(result.error)
    expect(result.draft.lines?.[0]).toMatchObject({ receivedStatus: 'partial', receivedNote: 'הגיעו 10' })
    expect(result.draft.lines?.[1].receivedStatus).toBeUndefined()
  })
})
