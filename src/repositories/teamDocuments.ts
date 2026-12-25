// Documents scanned by team members (delivery notes, invoices, receipts).
// Team members cannot read the cash flow, so a scan is saved through the
// submit_team_document database function, and the duplicate check returns
// only the identity of matching documents (no amounts).

import type { SupabaseClient } from '@supabase/supabase-js'
import { errorMessage } from '../lib/format'
import { blobToDataUrl } from '../lib/receiptFiles'
import { getSupabase } from '../lib/supabase'
import { isSameDocument, normalizeDocNumber } from '../lib/receipts'
import { repo } from './index'
import type { DocType, ExpenseLine, ExtractionResult } from '../types'

export interface TeamDocumentIdentity {
  docType: DocType | null
  docNumber: string | null
  supplierName: string
  supplierTaxId: string | null
}

export interface TeamDocumentInput extends TeamDocumentIdentity {
  date: string
  /** Read from the document. Not shown to the team member. */
  amount: number | null
  amountBeforeVat: number | null
  vatAmount: number | null
  lines: ExpenseLine[]
  notes: string
  files: { blob: Blob; mimeType: string }[]
  extraction: ExtractionResult | null
  uploadedByName: string
}

/** A saved document with the same type, number and supplier. */
export interface TeamDocumentMatch extends TeamDocumentIdentity {
  date: string
}

export interface TeamDocuments {
  findDuplicate(candidate: TeamDocumentIdentity): Promise<TeamDocumentMatch | null>
  submit(input: TeamDocumentInput): Promise<void>
}

const BUCKET = 'attachments'

function topicFor(input: TeamDocumentInput): string {
  return input.supplierName.trim() || (input.docType === 'unread' ? 'מסמך שלא נקרא' : 'מסמך מהצוות')
}

class SupabaseTeamDocuments implements TeamDocuments {
  private readonly supabase: SupabaseClient

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase
  }

  async findDuplicate(candidate: TeamDocumentIdentity): Promise<TeamDocumentMatch | null> {
    const number = normalizeDocNumber(candidate.docNumber)
    if (!candidate.docType || !number) return null
    const { data, error } = await this.supabase.rpc('team_document_matches', { p_doc_number: number })
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as { doc_type: DocType | null; doc_number: string | null; supplier_name: string; supplier_tax_id: string | null; date: string }[]
    const match = rows
      .map(row => ({ docType: row.doc_type, docNumber: row.doc_number, supplierName: row.supplier_name, supplierTaxId: row.supplier_tax_id, date: row.date }))
      .find(row => isSameDocument(candidate, row))
    return match ?? null
  }

  async submit(input: TeamDocumentInput): Promise<void> {
    // Team members may only add files under team/. They cannot replace or delete them.
    const folder = `team/${crypto.randomUUID()}`
    const urls: string[] = []
    for (const file of input.files) {
      const extension = file.mimeType === 'application/pdf' ? 'pdf' : 'jpg'
      const path = `${folder}/${crypto.randomUUID()}.${extension}`
      const { error } = await this.supabase.storage.from(BUCKET).upload(path, file.blob, { contentType: file.mimeType })
      if (error) throw new Error(`העלאת הקובץ נכשלה: ${errorMessage(error)}`)
      urls.push(this.supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl)
    }
    const { error } = await this.supabase.rpc('submit_team_document', {
      p_doc_type: input.docType,
      p_date: input.date,
      p_topic: topicFor(input),
      p_supplier_name: input.supplierName.trim(),
      p_supplier_tax_id: input.supplierTaxId,
      p_doc_number: input.docNumber?.trim() || null,
      p_amount: input.amount ?? 0,
      p_amount_before_vat: input.amountBeforeVat,
      p_vat_amount: input.vatAmount,
      p_lines: input.lines,
      p_notes: input.notes.trim(),
      p_receipt_urls: urls,
      p_extraction: input.extraction,
    })
    if (error) {
      if (/submit_team_document|schema cache/i.test(error.message)) {
        throw new Error('השמירה עדיין לא זמינה: יש להריץ את עדכון המסד של סריקת מסמכים מהצוות.')
      }
      throw new Error(error.message)
    }
  }
}

/** Local mode (no Supabase): saves straight into the local cash flow. */
class LocalTeamDocuments implements TeamDocuments {
  async findDuplicate(candidate: TeamDocumentIdentity): Promise<TeamDocumentMatch | null> {
    const data = await repo.load()
    return data.expenses.find(expense => isSameDocument(candidate, expense)) ?? null
  }

  async submit(input: TeamDocumentInput): Promise<void> {
    const data = await repo.load()
    const categoryId = data.categories[0]?.id
    if (!categoryId) throw new Error('אין קטגוריות')
    await repo.saveExpense({
      date: input.date,
      topic: topicFor(input),
      payerId: null,
      categoryId,
      amount: input.amount ?? 0,
      description: input.notes.trim(),
      docType: input.docType,
      supplierName: input.supplierName,
      supplierTaxId: input.supplierTaxId,
      docNumber: input.docNumber,
      amountBeforeVat: input.amountBeforeVat,
      vatAmount: input.vatAmount,
      lines: input.lines,
      extraction: input.extraction,
      newReceipts: await Promise.all(input.files.map(file => blobToDataUrl(file.blob))),
      uploadedByName: input.uploadedByName,
    })
  }
}

export const teamDocuments: TeamDocuments = (() => {
  const supabase = getSupabase()
  return supabase ? new SupabaseTeamDocuments(supabase) : new LocalTeamDocuments()
})()
