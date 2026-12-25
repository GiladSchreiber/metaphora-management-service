// Supabase Edge Function: analyze-document
// Sends a photographed or uploaded receipt / invoice to Gemini and returns its
// details as JSON: type, supplier, number, date, totals and product lines.
//
// Secrets (Supabase dashboard → Edge Functions → Secrets):
//   GEMINI_API_KEY  – from https://aistudio.google.com/apikey (free tier)
//   GEMINI_MODEL    – optional, defaults to "gemini-flash-lite-latest"

import 'jsr:@supabase/functions-js/edge-runtime.d.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const PROMPT = `You are reading an Israeli business document (usually Hebrew), photographed or scanned
by the owners of a bar-café. Classify it and extract its details and product lines.

doc_type must be one of:
- "tax_invoice"  – חשבונית מס, including חשבונית מס / קבלה
- "credit_note"  – חשבונית זיכוי / חשבונית מס זיכוי
- "receipt"      – קבלה only, or a card-payment slip
- "delivery_note" – תעודת משלוח (goods delivered, usually signed on arrival)
- "other"        – anything else (quotes, orders)

Rules:
- supplier_name is the ISSUING business (the seller), not the customer. Keep it as printed.
- supplier_tax_id is the seller's ע.מ / ח.פ number, digits only.
- doc_date in YYYY-MM-DD format.
- Amounts are positive numbers without currency signs (also for credit notes).
- total_before_vat = סה"כ לפני מע"מ, vat_amount = מע"מ, total_with_vat = סה"כ לתשלום / כולל מע"מ.
- lines: every product or service line, in printed order. line_total is the line amount as printed.
  Keep descriptions as printed. Skip subtotal, VAT, discount-summary and payment lines.
  Return an empty list when the document has no product lines (for example a card-payment slip).
- A page may be a continuation or details page of another document, for example
  "פירוט סכומים ... לחשבונית מס מספר X". Then return that document's type and number (X).
- Several images in one request are pages of ONE document. Combine them: header from the
  first page that has it, totals from the summary, and the lines of all pages.
- If a value is not visible, return null. Never invent values.`

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    doc_type: { type: 'STRING', enum: ['tax_invoice', 'credit_note', 'receipt', 'delivery_note', 'other'] },
    supplier_name: { type: 'STRING', nullable: true },
    supplier_tax_id: { type: 'STRING', nullable: true },
    doc_number: { type: 'STRING', nullable: true },
    doc_date: { type: 'STRING', nullable: true },
    total_before_vat: { type: 'NUMBER', nullable: true },
    vat_amount: { type: 'NUMBER', nullable: true },
    total_with_vat: { type: 'NUMBER', nullable: true },
    lines: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          description: { type: 'STRING' },
          quantity: { type: 'NUMBER', nullable: true },
          unit: { type: 'STRING', nullable: true },
          unit_price: { type: 'NUMBER', nullable: true },
          line_total: { type: 'NUMBER', nullable: true },
        },
        required: ['description'],
      },
    },
  },
  required: ['doc_type', 'lines'],
}

interface InputFile { mimeType: string; data: string } // data = base64 without the data: prefix

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const apiKey = Deno.env.get('GEMINI_API_KEY')
  if (!apiKey) return json({ error: 'GEMINI_API_KEY is not configured' }, 500)
  const model = Deno.env.get('GEMINI_MODEL') || 'gemini-flash-lite-latest'

  let files: InputFile[]
  try {
    const body = await req.json()
    files = body.files
    if (!Array.isArray(files) || files.length === 0) throw new Error('no files')
  } catch {
    return json({ error: 'Body must be { files: [{ mimeType, data }] }' }, 400)
  }

  const requestBody = JSON.stringify({
    contents: [{
      role: 'user',
      parts: [
        { text: PROMPT },
        ...files.map(f => ({ inline_data: { mime_type: f.mimeType, data: f.data } })),
      ],
    }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: SCHEMA,
    },
  })

  // The free tier is sometimes busy (503) or rate-limited (429). Those answers come
  // back fast, so wait a little and try again, up to 3 attempts.
  let res: Response | null = null
  const errors: string[] = []
  const BACKOFF_MS = [0, 2000, 5000]
  for (const wait of BACKOFF_MS) {
    if (wait) await new Promise(r => setTimeout(r, wait))
    const started = Date.now()
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: requestBody,
          signal: AbortSignal.timeout(40_000),
        },
      )
      if (r.ok) { res = r; break }
      const text = await r.text()
      errors.push(`${r.status} after ${Date.now() - started}ms ${text.slice(0, 200)}`)
      if (r.status !== 503 && r.status !== 429 && r.status < 500) break
    } catch (e) {
      errors.push(`${e instanceof Error ? e.name : 'error'} after ${Date.now() - started}ms`)
    }
  }

  if (!res) return json({ error: 'Gemini unavailable', detail: errors.join(' | ') }, 502)

  const out = await res.json()
  const text: string | undefined = out?.candidates?.[0]?.content?.parts?.[0]?.text
  if (!text) return json({ error: 'Empty response from Gemini' }, 502)

  try {
    return json(JSON.parse(text))
  } catch {
    return json({ error: 'Gemini returned invalid JSON', detail: text }, 502)
  }
})
