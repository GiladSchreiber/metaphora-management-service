import { describe, expect, it } from 'vitest'
import {
  completeVat,
  extractionToFields,
  findDuplicate,
  groupPages,
  isSameDocument,
  isSendable,
  lastCategoryFor,
  mergeExtractions,
  normalizeDocNumber,
  payerLabel,
  payerPartners,
  receiptBaseName,
  sameSupplier,
  signedAmount,
} from './receipts'
import type { ExtractionResult, Partner } from '../types'

const partners: Partner[] = [
  { id: 'p-gilad', name: 'גלעד', sortOrder: 0, isPayer: true },
  { id: 'p-noam', name: 'נועם', sortOrder: 1, isPayer: true },
  { id: 'p-ariel', name: 'אריאל', sortOrder: 2, isPayer: false },
]

const ex = (patch: Partial<ExtractionResult>): ExtractionResult => ({
  doc_type: 'tax_invoice',
  supplier_name: 'תנובה בע"מ',
  supplier_tax_id: null,
  doc_number: '100',
  doc_date: '2026-12-01',
  total_before_vat: null,
  vat_amount: null,
  total_with_vat: null,
  ...patch,
})

describe('payers', () => {
  it('offers only paying partners, plus anyone who already paid', () => {
    expect(payerPartners(partners).map(p => p.id)).toEqual(['p-gilad', 'p-noam'])
    expect(payerPartners(partners, [{ payerId: 'p-ariel' }]).map(p => p.id)).toContain('p-ariel')
  })

  it('labels a company payment as Metaphora', () => {
    expect(payerLabel(partners, null)).toBe('מטאפורה')
    expect(payerLabel(partners, 'p-noam')).toBe('נועם')
  })
})

describe('amounts', () => {
  it('subtracts credit notes', () => {
    expect(signedAmount({ amount: 50, docType: 'credit_note' })).toBe(-50)
    expect(signedAmount({ amount: 50, docType: null })).toBe(50)
  })

  it('fills the missing VAT value from the other two', () => {
    expect(completeVat({ beforeVat: 100, vat: null, total: 118 })).toEqual({ beforeVat: 100, vat: 18, total: 118 })
    expect(completeVat({ beforeVat: null, vat: 18, total: 118 })).toEqual({ beforeVat: 100, vat: 18, total: 118 })
    expect(completeVat({ beforeVat: 100, vat: null, total: null })).toEqual({ beforeVat: 100, vat: 18, total: 118 })
    expect(completeVat({ beforeVat: null, vat: null, total: 59 })).toEqual({ beforeVat: null, vat: null, total: 59 })
  })

  it('turns extractions into positive amounts and checked fields', () => {
    const fields = extractionToFields(ex({ total_before_vat: -100, total_with_vat: -118, doc_date: 'yesterday', supplier_tax_id: '51-234 567' }))
    expect(fields).toMatchObject({ amountBeforeVat: 100, vatAmount: 18, amount: 118, date: null, supplierTaxId: '51234567' })
  })
})

describe('duplicates', () => {
  it('treats leading zeros and punctuation in numbers as the same number', () => {
    expect(normalizeDocNumber('00-123 ')).toBe('123')
  })

  it('matches suppliers by tax id, or by name without בע"מ', () => {
    expect(sameSupplier({ supplierName: 'א', supplierTaxId: '123' }, { supplierName: 'ב', supplierTaxId: '123' })).toBe(true)
    expect(sameSupplier({ supplierName: 'תנובה בע"מ', supplierTaxId: null }, { supplierName: 'תנובה', supplierTaxId: null })).toBe(true)
    expect(sameSupplier({ supplierName: 'תנובה', supplierTaxId: '1' }, { supplierName: 'תנובה', supplierTaxId: '2' })).toBe(false)
  })

  it('needs the same type and number', () => {
    const a = { docType: 'tax_invoice' as const, docNumber: '7', supplierName: 'X ltd', supplierTaxId: null }
    expect(isSameDocument(a, { ...a, docNumber: '007' })).toBe(true)
    expect(isSameDocument(a, { ...a, docType: 'receipt' })).toBe(false)
    expect(isSameDocument({ ...a, docType: null }, { ...a, docType: null })).toBe(false)
    expect(findDuplicate([{ ...a, id: 'e1' }], a, 'e1')).toBeNull()
    expect(findDuplicate([{ ...a, id: 'e1' }], a)?.id).toBe('e1')
  })
})

describe('batches', () => {
  it('groups pages with the same document and keeps unread images alone', () => {
    expect(groupPages([ex({}), null, ex({ doc_number: '200' }), ex({ doc_number: '0100' }), ex({ doc_number: null })]))
      .toEqual([[0, 3], [1], [2], [4]])
  })

  it('takes header fields from the first page and totals from the last', () => {
    const merged = mergeExtractions([ex({ total_with_vat: null }), ex({ supplier_name: null, total_with_vat: 118 })])
    expect(merged.supplier_name).toBe('תנובה בע"מ')
    expect(merged.total_with_vat).toBe(118)
  })

  it('joins a details page read as another type, and keeps the main type', () => {
    const groups = groupPages([ex({ doc_type: 'tax_invoice' }), ex({ doc_type: 'other' })])
    expect(groups).toEqual([[0, 1]])
    expect(mergeExtractions([ex({ doc_type: 'other' }), ex({ doc_type: 'tax_invoice' })]).doc_type).toBe('tax_invoice')
  })

  it('keeps the product lines of every page, in page order', () => {
    const merged = mergeExtractions([
      ex({ lines: [{ description: 'חלב' }] }),
      ex({ lines: [{ description: 'גבינה' }, { description: 'שמנת' }] }),
    ])
    expect(merged.lines?.map(line => line.description)).toEqual(['חלב', 'גבינה', 'שמנת'])
  })
})

describe('sending', () => {
  it('sends only identified expenses that have files', () => {
    expect(isSendable({ receiptUrls: ['u'], docType: 'receipt' })).toBe(true)
    expect(isSendable({ receiptUrls: ['u'], docType: null })).toBe(true)
    expect(isSendable({ receiptUrls: ['u'], docType: 'unread' })).toBe(false)
    expect(isSendable({ receiptUrls: [], docType: 'receipt' })).toBe(false)
  })

  it('names shared files after the supplier, type, number and date', () => {
    expect(receiptBaseName({ supplierName: 'תנובה בע"מ', topic: 't', docType: 'tax_invoice', docNumber: '5', date: '2026-12-01' }))
      .toBe('תנובה_בעמ_חשבונית_מס_5_2026-12-01')
    expect(receiptBaseName({ supplierName: '', topic: 'שיפוץ', docType: null, docNumber: null, date: '2026-12-01' }))
      .toBe('שיפוץ_2026-12-01')
  })
})

it('remembers the category last used for a supplier', () => {
  const expenses = [
    { supplierName: 'תנובה', supplierTaxId: null, categoryId: 'old', date: '2026-10-01', createdAt: '1' },
    { supplierName: 'תנובה בע"מ', supplierTaxId: null, categoryId: 'new', date: '2026-11-01', createdAt: '2' },
    { supplierName: '', supplierTaxId: null, categoryId: 'other', date: '2026-12-01', createdAt: '3' },
  ]
  expect(lastCategoryFor(expenses, { supplierName: 'תנובה', supplierTaxId: null })).toBe('new')
  expect(lastCategoryFor(expenses, { supplierName: 'אחר', supplierTaxId: null })).toBeNull()
})
