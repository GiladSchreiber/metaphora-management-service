// Pure helpers for receipts and invoices on expenses (no browser or Supabase deps).
// Ported from baroque_worker_service's supplier documents, including the product lines.

import type { DocType, Expense, ExpenseLine, ExtractionResult, Partner, ReceivedStatus } from '../types'

export const DOC_TYPE_LABELS: Record<DocType, string> = {
  tax_invoice: 'חשבונית מס',
  credit_note: 'חשבונית זיכוי',
  receipt: 'קבלה',
  delivery_note: 'תעודת משלוח',
  other: 'אחר',
  unread: 'לא נקרא',
}

/** Types a person can choose. 'unread' is only set when Gemini fails. */
export const CHOOSABLE_DOC_TYPES: Exclude<DocType, 'unread'>[] = ['tax_invoice', 'credit_note', 'receipt', 'delivery_note', 'other']

export const COMPANY_PAYER_LABEL = 'מטאפורה'

export const DEFAULT_VAT_RATE = 0.18

const round2 = (n: number) => Math.round(n * 100) / 100

// ── Payers ───────────────────────────────────────────────────────────────────

/** Partners who can pay. A partner who already paid an expense stays listed. */
export function payerPartners(partners: Partner[], expenses: Pick<Expense, 'payerId'>[] = []): Partner[] {
  const used = new Set(expenses.map(expense => expense.payerId))
  return partners.filter(partner => partner.isPayer || used.has(partner.id))
}

export function payerLabel(partners: Partner[], payerId: string | null): string {
  if (payerId === null) return COMPANY_PAYER_LABEL
  return partners.find(partner => partner.id === payerId)?.name ?? ''
}

// ── Amounts ──────────────────────────────────────────────────────────────────

/** Amount as it counts in totals: credit notes subtract. A delivery note does not
 *  count, since the invoice for the same goods comes later. */
export function signedAmount(expense: Pick<Expense, 'amount' | 'docType'>): number {
  if (expense.docType === 'delivery_note') return 0
  return expense.docType === 'credit_note' ? -expense.amount : expense.amount
}

/** Fill in whichever of before-VAT / VAT / total is missing from the other two. */
export function completeVat(input: {
  beforeVat: number | null
  vat: number | null
  total: number | null
}): { beforeVat: number | null; vat: number | null; total: number | null } {
  const { beforeVat, vat, total } = input
  if (total != null && beforeVat != null) return { beforeVat, vat: vat ?? round2(total - beforeVat), total }
  if (total != null && vat != null) return { beforeVat: round2(total - vat), vat, total }
  if (beforeVat != null && vat != null) return { beforeVat, vat, total: round2(beforeVat + vat) }
  if (beforeVat != null) {
    const v = round2(beforeVat * DEFAULT_VAT_RATE)
    return { beforeVat, vat: v, total: round2(beforeVat + v) }
  }
  return { beforeVat, vat, total }
}

export function parseAmount(s: string): number | null {
  const n = parseFloat(s.replace(/[,₪\s]/g, ''))
  return Number.isFinite(n) ? Math.abs(n) : null
}

export const amountToString = (n: number | null | undefined) => (n == null ? '' : String(n))

export function absOrNull(n: number | null | undefined): number | null {
  return n == null || Number.isNaN(n) ? null : Math.abs(n)
}

export function isValidIsoDate(s: string | null | undefined): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))
}

// ── Sending to the accountant ────────────────────────────────────────────────

/** Only expenses with a stored file that Gemini (or a person) identified can be sent. */
export function isSendable(expense: Pick<Expense, 'receiptUrls' | 'docType'>): boolean {
  return expense.receiptUrls.length > 0 && expense.docType !== 'unread'
}

function safeName(s: string) {
  return s.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '_').slice(0, 40)
}

/** File name for sharing, e.g. "Supplier_חשבונית_מס_123_2026-12-01". */
export function receiptBaseName(expense: Pick<Expense, 'supplierName' | 'topic' | 'docType' | 'docNumber' | 'date'>): string {
  const parts = [
    expense.supplierName || expense.topic,
    expense.docType ? DOC_TYPE_LABELS[expense.docType] : null,
    expense.docNumber,
    expense.date,
  ]
  return parts.filter(Boolean).map(s => safeName(String(s))).filter(Boolean).join('_') || 'קבלה'
}

// ── Suppliers and categories ─────────────────────────────────────────────────

export function supplierNames(expenses: Pick<Expense, 'supplierName'>[]): string[] {
  const names = new Set(expenses.map(expense => expense.supplierName.trim()).filter(Boolean))
  return [...names].sort((a, b) => a.localeCompare(b, 'he'))
}

/** Category of the newest expense from the same supplier, so repeat suppliers are pre-filled. */
export function lastCategoryFor(
  expenses: Pick<Expense, 'supplierName' | 'supplierTaxId' | 'categoryId' | 'date' | 'createdAt'>[],
  supplier: { supplierName: string; supplierTaxId: string | null },
): string | null {
  const match = expenses
    .filter(expense => (expense.supplierName || expense.supplierTaxId) && sameSupplier(expense, supplier))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))[0]
  return match?.categoryId ?? null
}

// ── Duplicate detection ──────────────────────────────────────────────────────

/** "00123", "123 " and "12-3" are the same document number. */
export function normalizeDocNumber(s: string | null | undefined): string {
  return (s ?? '').toLowerCase().replace(/[^0-9a-z֐-׿]/g, '').replace(/^0+(?=.)/, '')
}

/** Strip quotes, punctuation, spaces and company suffixes (בע"מ). */
export function normalizeSupplierName(s: string | null | undefined): string {
  return (s ?? '')
    .replace(/בע["'״׳]?\s?מ/g, '')
    .replace(/[^0-9a-zA-Z֐-׿]/g, '')
    .toLowerCase()
}

export function sameSupplier(
  a: { supplierName: string; supplierTaxId: string | null },
  b: { supplierName: string; supplierTaxId: string | null },
): boolean {
  const ta = (a.supplierTaxId ?? '').replace(/\D/g, '')
  const tb = (b.supplierTaxId ?? '').replace(/\D/g, '')
  if (ta && tb) return ta === tb
  const na = normalizeSupplierName(a.supplierName)
  const nb = normalizeSupplierName(b.supplierName)
  if (!na || !nb) return false
  if (na === nb) return true
  const [short, long] = na.length < nb.length ? [na, nb] : [nb, na]
  return short.length >= 3 && long.includes(short)
}

type DocIdentity = { docType: DocType | null; docNumber: string | null; supplierName: string; supplierTaxId: string | null }

/** Same type + same document number + same supplier (by ח.פ, or by name). */
export function isSameDocument(a: DocIdentity, b: DocIdentity): boolean {
  if (!a.docType || a.docType !== b.docType) return false
  const na = normalizeDocNumber(a.docNumber)
  if (!na || na !== normalizeDocNumber(b.docNumber)) return false
  return sameSupplier(a, b)
}

export function findDuplicate<T extends DocIdentity & { id: string }>(
  expenses: T[],
  candidate: DocIdentity,
  excludeId?: string,
): T | null {
  return expenses.find(expense => expense.id !== excludeId && isSameDocument(candidate, expense)) ?? null
}

// ── Batch upload: grouping pages into documents ──────────────────────────────

function extractionKey(ex: ExtractionResult): DocIdentity {
  return {
    docType: ex.doc_type,
    docNumber: ex.doc_number,
    supplierName: ex.supplier_name ?? '',
    supplierTaxId: ex.supplier_tax_id,
  }
}

/** Pages of one document: same number and supplier. The type may differ, because
 *  a details page ("פירוט ... לחשבונית מס מספר X") can read as another type. */
function samePagesDocument(a: ExtractionResult, b: ExtractionResult): boolean {
  const na = normalizeDocNumber(a.doc_number)
  if (!na || na !== normalizeDocNumber(b.doc_number)) return false
  return sameSupplier(extractionKey(a), extractionKey(b))
}

/** Group uploaded images into documents: images whose extraction has the same
 *  number + supplier are pages of one document. Images that couldn't be
 *  read (null) or have no number stay on their own. Keeps first-seen order. */
export function groupPages(extractions: (ExtractionResult | null)[]): number[][] {
  const groups: number[][] = []
  extractions.forEach((ex, i) => {
    if (ex && normalizeDocNumber(ex.doc_number)) {
      const group = groups.find(g => {
        const first = extractions[g[0]]
        return first && samePagesDocument(first, ex)
      })
      if (group) { group.push(i); return }
    }
    groups.push([i])
  })
  return groups
}

/** Combine the per-page extractions of one document. Header fields come from the
 *  first page that has them; totals from the last page that has them; product
 *  lines from all pages, in page order. */
export function mergeExtractions(pages: ExtractionResult[]): ExtractionResult {
  const first = <K extends keyof ExtractionResult>(k: K) => pages.find(p => p[k] != null && p[k] !== '')?.[k] ?? null
  const last = <K extends keyof ExtractionResult>(k: K) => [...pages].reverse().find(p => p[k] != null)?.[k] ?? null
  return {
    // A details page may read as "other". The main page decides the type.
    doc_type: pages.find(p => p.doc_type !== 'other')?.doc_type ?? pages[0].doc_type,
    supplier_name: first('supplier_name') as string | null,
    supplier_tax_id: first('supplier_tax_id') as string | null,
    doc_number: first('doc_number') as string | null,
    doc_date: first('doc_date') as string | null,
    total_before_vat: last('total_before_vat') as number | null,
    vat_amount: last('vat_amount') as number | null,
    total_with_vat: last('total_with_vat') as number | null,
    lines: pages.flatMap(page => page.lines ?? []),
  }
}

const KNOWN_TYPES = new Set<string>(CHOOSABLE_DOC_TYPES)

/** Product lines from a Gemini extraction. Lines without a description are dropped. */
export function extractionLines(ex: ExtractionResult): ExpenseLine[] {
  return (ex.lines ?? [])
    .map(line => ({
      description: (line.description ?? '').trim(),
      quantity: line.quantity == null || Number.isNaN(line.quantity) ? null : line.quantity,
      unit: line.unit?.trim() || null,
      unitPrice: absOrNull(line.unit_price),
      lineTotal: absOrNull(line.line_total),
    }))
    .filter(line => line.description)
}

/** Expense fields from a Gemini extraction (type checked, amounts positive, VAT completed). */
export function extractionToFields(ex: ExtractionResult) {
  const vat = completeVat({
    beforeVat: absOrNull(ex.total_before_vat),
    vat: absOrNull(ex.vat_amount),
    total: absOrNull(ex.total_with_vat),
  })
  return {
    docType: (KNOWN_TYPES.has(ex.doc_type) ? ex.doc_type : 'other') as Exclude<DocType, 'unread'>,
    supplierName: (ex.supplier_name ?? '').trim(),
    supplierTaxId: ex.supplier_tax_id?.replace(/\D/g, '') || null,
    docNumber: ex.doc_number?.trim() || null,
    date: isValidIsoDate(ex.doc_date) ? ex.doc_date : null,
    amountBeforeVat: vat.beforeVat,
    vatAmount: vat.vat,
    amount: vat.total,
  }
}

// ── Receiving checklist ──────────────────────────────────────────────────────

export const RECEIVED_LABELS: Record<ReceivedStatus, string> = {
  ok: 'הגיע',
  partial: 'חלקי',
  missing: 'חסר',
}

const NON_GOODS_RE = /פי?קדון|פי?קדונות/

/** Lines to check on arrival. Deposits (פיקדון) are not goods. */
export function isChecklistLine(line: Pick<ExpenseLine, 'description'>): boolean {
  return !NON_GOODS_RE.test(line.description)
}

/** A delivered item was marked missing or arrived only in part. */
export function hasShortages(lines: Pick<ExpenseLine, 'receivedStatus'>[]): boolean {
  return lines.some(line => line.receivedStatus === 'partial' || line.receivedStatus === 'missing')
}
