// Form values for an expense, shared by the edit dialog and the receipt upload page.

import { todayISO } from './format'
import { amountToString, completeVat, extractionLines, extractionToFields, isValidIsoDate, lastCategoryFor, parseAmount } from './receipts'
import type { DocType, Expense, ExpenseDraft, ExpenseLine, ExtractionResult, ReceivedStatus } from '../types'

/** Select value for "the company paid". Stored as a null payer. */
export const COMPANY_PAYER = 'company'

/** A product line as typed in the form. Unit and unit price are kept as read. */
export interface LineFormValues {
  description: string
  quantity: string
  unit: string | null
  unitPrice: number | null
  lineTotal: string
  /** What the team member marked on arrival. Kept as is when an admin edits. */
  receivedStatus?: ReceivedStatus | null
  receivedNote?: string
}

export function lineToForm(line: ExpenseLine): LineFormValues {
  return {
    description: line.description,
    quantity: line.quantity == null ? '' : String(line.quantity),
    unit: line.unit,
    unitPrice: line.unitPrice,
    lineTotal: amountToString(line.lineTotal),
    ...(line.receivedStatus ? { receivedStatus: line.receivedStatus, receivedNote: line.receivedNote ?? '' } : {}),
  }
}

function lineFromForm(line: LineFormValues): ExpenseLine {
  const quantity = parseFloat(line.quantity.replace(/[,\s]/g, ''))
  return {
    description: line.description.trim(),
    quantity: Number.isFinite(quantity) ? quantity : null,
    unit: line.unit,
    unitPrice: line.unitPrice,
    lineTotal: parseAmount(line.lineTotal),
    ...(line.receivedStatus ? { receivedStatus: line.receivedStatus, receivedNote: line.receivedNote?.trim() ?? '' } : {}),
  }
}

export interface ExpenseFormValues {
  date: string
  topic: string
  /** Partner id, COMPANY_PAYER (the default), or '' when not chosen yet. */
  payer: string
  categoryId: string
  docType: DocType | ''
  supplierName: string
  docNumber: string
  amountBeforeVat: string
  vatAmount: string
  amount: string
  description: string
  lines: LineFormValues[]
}

export function emptyForm(defaults: { payer?: string; categoryId?: string } = {}): ExpenseFormValues {
  return {
    date: todayISO(),
    topic: '',
    payer: defaults.payer ?? COMPANY_PAYER,
    categoryId: defaults.categoryId ?? '',
    docType: '',
    supplierName: '',
    docNumber: '',
    amountBeforeVat: '',
    vatAmount: '',
    amount: '',
    description: '',
    lines: [],
  }
}

export function payerToForm(payerId: string | null): string {
  return payerId === null ? COMPANY_PAYER : payerId
}

export function formFromExpense(expense: Expense): ExpenseFormValues {
  return {
    date: expense.date,
    topic: expense.topic,
    payer: payerToForm(expense.payerId),
    categoryId: expense.categoryId,
    docType: expense.docType ?? '',
    supplierName: expense.supplierName,
    docNumber: expense.docNumber ?? '',
    amountBeforeVat: amountToString(expense.amountBeforeVat),
    vatAmount: amountToString(expense.vatAmount),
    amount: expense.docType === 'unread' && expense.amount === 0 ? '' : amountToString(expense.amount),
    description: expense.description,
    lines: expense.lines.map(lineToForm),
  }
}

/** Fill the form from what Gemini read. Payer, description and anything Gemini
 *  didn't find keep their current values. A known supplier brings its last category. */
export function applyExtraction(
  form: ExpenseFormValues,
  ex: ExtractionResult,
  expenses: Expense[],
  knownSuppliers: string[] = [],
): ExpenseFormValues {
  const fields = extractionToFields(ex)
  const supplierName = knownSuppliers.find(name => name.trim() === fields.supplierName) ?? fields.supplierName
  const category = lastCategoryFor(expenses, { supplierName, supplierTaxId: fields.supplierTaxId })
  return {
    ...form,
    docType: fields.docType,
    supplierName: supplierName || form.supplierName,
    topic: form.topic || supplierName,
    docNumber: fields.docNumber ?? form.docNumber,
    date: fields.date ?? form.date,
    amountBeforeVat: fields.amountBeforeVat != null ? amountToString(fields.amountBeforeVat) : form.amountBeforeVat,
    vatAmount: fields.vatAmount != null ? amountToString(fields.vatAmount) : form.vatAmount,
    amount: fields.amount != null ? amountToString(fields.amount) : form.amount,
    categoryId: category ?? form.categoryId,
    lines: ex.lines?.length ? extractionLines(ex).map(lineToForm) : form.lines,
  }
}

export type DraftFields = Omit<ExpenseDraft, 'id' | 'keepReceiptUrls' | 'newReceipts' | 'extraction'>

/** Validate the form. Returns the expense fields, or an error to show. */
export function formToDraft(form: ExpenseFormValues): { draft: DraftFields } | { error: string } {
  const unread = form.docType === 'unread'
  const topic = form.topic.trim() || form.supplierName.trim() || (unread ? 'מסמך שלא נקרא' : '')
  if (!topic) return { error: 'יש להזין נושא או ספק' }
  if (!isValidIsoDate(form.date)) return { error: 'יש לבחור תאריך' }
  if (!form.payer) return { error: 'יש לבחור מי שילם' }
  if (!form.categoryId) return { error: 'יש לבחור קטגוריה' }
  const vat = completeVat({
    beforeVat: parseAmount(form.amountBeforeVat),
    vat: parseAmount(form.vatAmount),
    total: parseAmount(form.amount),
  })
  const amount = vat.total ?? 0
  // A delivery note may have no prices, and it does not count in the totals anyway.
  if (!unread && form.docType !== 'delivery_note' && !(amount > 0)) return { error: 'יש להזין סכום גדול מאפס' }
  return {
    draft: {
      date: form.date,
      topic,
      payerId: form.payer === COMPANY_PAYER ? null : form.payer,
      categoryId: form.categoryId,
      amount,
      description: form.description,
      docType: form.docType || null,
      supplierName: form.supplierName.trim(),
      docNumber: form.docNumber.trim() || null,
      amountBeforeVat: vat.beforeVat,
      vatAmount: vat.vat,
      lines: form.lines.map(lineFromForm).filter(line => line.description),
    },
  }
}

/** Update an unread expense with what Gemini read on a later try. Keeps the payer,
 *  category and description chosen when it was saved. */
export function reanalysisDraft(expense: Expense, ex: ExtractionResult): ExpenseDraft {
  const fields = extractionToFields(ex)
  return {
    id: expense.id,
    date: fields.date ?? expense.date,
    topic: expense.topic === 'מסמך שלא נקרא' ? fields.supplierName || expense.topic : expense.topic,
    payerId: expense.payerId,
    categoryId: expense.categoryId,
    amount: fields.amount ?? expense.amount,
    description: expense.description,
    docType: fields.docType,
    supplierName: fields.supplierName || expense.supplierName,
    supplierTaxId: fields.supplierTaxId,
    docNumber: fields.docNumber,
    amountBeforeVat: fields.amountBeforeVat,
    vatAmount: fields.vatAmount,
    lines: ex.lines?.length ? extractionLines(ex) : expense.lines,
    extraction: ex,
  }
}
