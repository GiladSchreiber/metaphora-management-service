// Reads receipts with Gemini through the analyze-document edge function.

import { getSupabase } from './supabase'
import { blobToBase64 } from './receiptFiles'
import type { ExtractionResult } from '../types'

export function canAnalyze(): boolean {
  return getSupabase() !== null
}

export async function analyzeReceipt(files: { blob: Blob; mimeType: string }[]): Promise<ExtractionResult> {
  const supabase = getSupabase()
  if (!supabase) throw new Error('זיהוי אוטומטי זמין רק כשהאתר מחובר ל-Supabase')
  const payload = await Promise.all(
    files.map(async f => ({ mimeType: f.mimeType, data: await blobToBase64(f.blob) })),
  )
  const { data, error } = await supabase.functions.invoke('analyze-document', { body: { files: payload } })
  if (error) {
    // Show the function's own error body, e.g. "Gemini unavailable: 503 ..."
    let detail = error.message
    const ctx = (error as { context?: Response }).context
    if (ctx && typeof ctx.json === 'function') {
      const body = await ctx.json().catch(() => null)
      if (body) detail = [body.error, body.detail].filter(Boolean).join(': ')
    }
    throw new Error(detail.slice(0, 300))
  }
  if (data?.error) throw new Error([data.error, data.detail].filter(Boolean).join(': ').slice(0, 300))
  return data as ExtractionResult
}

/** Download stored files and read them again (for documents saved as unread). */
export async function analyzeStoredReceipts(urls: string[]): Promise<ExtractionResult> {
  const files = []
  for (const url of urls) {
    const res = await fetch(url)
    if (!res.ok) throw new Error('הורדת הקובץ נכשלה')
    const blob = await res.blob()
    const mimeType = /\.pdf(\?|$)/i.test(url) || blob.type === 'application/pdf' ? 'application/pdf' : blob.type || 'image/jpeg'
    files.push({ blob, mimeType })
  }
  return analyzeReceipt(files)
}
