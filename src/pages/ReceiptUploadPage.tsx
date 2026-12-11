import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ExpenseFields } from '../components/ExpenseFields'
import { ReceiptPickers, ReceiptThumb } from '../components/ReceiptFiles'
import { Select } from '../components/Select'
import { Field } from '../components/ui'
import { applyExtraction, COMPANY_PAYER, emptyForm, formToDraft, type ExpenseFormValues } from '../lib/expenseForm'
import { errorMessage, formatDate, formatMoney } from '../lib/format'
import { analyzeReceipt, canAnalyze } from '../lib/receiptAnalysis'
import { blobToDataUrl, prepareFile, type PendingFile } from '../lib/receiptFiles'
import {
  COMPANY_PAYER_LABEL,
  DOC_TYPE_LABELS,
  findDuplicate,
  groupPages,
  mergeExtractions,
  payerPartners,
  supplierNames,
} from '../lib/receipts'
import { useAppStore } from '../store/appStore'
import type { ExtractionResult } from '../types'

type Step = 'capture' | 'analyzing' | 'review' | 'done'

/** One document in the batch. It may span several images. */
interface Draft {
  key: string
  files: PendingFile[]
  extraction: ExtractionResult | null
  failReason: string
  form: ExpenseFormValues
  saved: boolean
}

/** One request at a time: on Gemini's free tier, parallel requests slow each
 *  other down until they time out. */
async function analyzeEach(files: PendingFile[], onDone: () => void): Promise<{ ex: ExtractionResult | null; reason: string }[]> {
  const results: { ex: ExtractionResult | null; reason: string }[] = []
  for (const file of files) {
    try {
      results.push({ ex: await analyzeReceipt([file]), reason: '' })
    } catch (err) {
      results.push({ ex: null, reason: errorMessage(err) })
    }
    onDone()
  }
  return results
}

export function ReceiptUploadPage() {
  const navigate = useNavigate()
  const data = useAppStore(state => state.data)
  const saveExpense = useAppStore(state => state.saveExpense)

  const [step, setStep] = useState<Step>('capture')
  const [files, setFiles] = useState<PendingFile[]>([])
  const [payer, setPayer] = useState(COMPANY_PAYER)
  /** All the files are pages of one document. */
  const [oneDocument, setOneDocument] = useState(false)
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [current, setCurrent] = useState(0)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [preparing, setPreparing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [retrying, setRetrying] = useState(false)

  const suppliers = useMemo(() => supplierNames(data.expenses), [data.expenses])
  const payers = payerPartners(data.partners, data.expenses)
  const analyzable = canAnalyze()

  // Release object URLs when the page closes.
  const filesRef = useRef(files)
  useEffect(() => { filesRef.current = files }, [files])
  useEffect(() => () => filesRef.current.forEach(file => URL.revokeObjectURL(file.previewUrl)), [])

  async function addFiles(list: File[]) {
    setPreparing(true)
    setError('')
    try {
      const prepared = await Promise.all(list.map(prepareFile))
      setFiles(previous => [...previous, ...prepared])
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setPreparing(false)
    }
  }

  function removeFile(index: number) {
    URL.revokeObjectURL(files[index].previewUrl)
    setFiles(previous => previous.filter((_, i) => i !== index))
  }

  function baseForm(): ExpenseFormValues {
    // Category is not asked. New documents get the first one, a known supplier its last one.
    return emptyForm({ payer, categoryId: data.categories[0]?.id })
  }

  function draftFor(pages: PendingFile[], ex: ExtractionResult | null, failReason: string): Draft {
    const form = ex
      ? applyExtraction(baseForm(), ex, data.expenses, suppliers)
      : { ...baseForm(), docType: analyzable ? 'unread' as const : '' as const }
    return { key: pages[0].previewUrl, files: pages, extraction: ex, failReason, form, saved: false }
  }

  // Each image is read on its own. Images with the same type, number and supplier
  // are then merged into one document with several pages.
  async function analyzeAll() {
    if (files.length === 0) return
    if (!analyzable) {
      setDrafts(oneDocument ? [draftFor(files, null, '')] : files.map(file => draftFor([file], null, '')))
      setCurrent(0)
      setStep('review')
      return
    }
    setStep('analyzing')
    setProgress(0)
    setError('')
    if (oneDocument && files.length > 1) {
      // Send all the pages together, so they are read as one document.
      let ex: ExtractionResult | null = null
      let reason = ''
      for (const wait of [0, 5000]) {
        if (wait) await new Promise(resolve => setTimeout(resolve, wait))
        try { ex = await analyzeReceipt(files); break } catch (err) { reason = errorMessage(err) }
      }
      setDrafts([draftFor(files, ex, ex ? '' : reason)])
      setCurrent(0)
      setStep('review')
      return
    }
    const results = await analyzeEach(files, () => setProgress(p => p + 1))
    // Give failures one more chance. Gemini's busy spells are short.
    if (results.some(result => !result.ex)) {
      await new Promise(resolve => setTimeout(resolve, 5000))
      for (const [i, result] of results.entries()) {
        if (result.ex) continue
        try {
          results[i] = { ex: await analyzeReceipt([files[i]]), reason: '' }
        } catch (err) {
          results[i] = { ex: null, reason: errorMessage(err) }
        }
      }
    }
    const okIndexes = results.flatMap((result, i) => (result.ex ? [i] : []))
    const groups = groupPages(okIndexes.map(i => results[i].ex)).map(group => group.map(j => okIndexes[j]))
    const read = groups.map(indexes =>
      draftFor(indexes.map(i => files[i]), mergeExtractions(indexes.map(i => results[i].ex!)), ''))
    const failed = results.flatMap((result, i) => (result.ex ? [] : [draftFor([files[i]], null, result.reason)]))
    setDrafts([...read, ...failed])
    setCurrent(0)
    setStep('review')
  }

  const draft = drafts[current] as Draft | undefined
  const duplicate = draft && !draft.saved
    ? findDuplicate(data.expenses, {
      docType: draft.form.docType || null,
      docNumber: draft.form.docNumber,
      supplierName: draft.form.supplierName,
      supplierTaxId: draft.extraction?.supplier_tax_id ?? null,
    })
    : null

  function updateDraft(patch: Partial<Draft>) {
    setDrafts(previous => previous.map((item, i) => (i === current ? { ...item, ...patch } : item)))
  }

  function goTo(index: number) {
    setError('')
    setCurrent(index)
    window.scrollTo({ top: 0 })
  }

  /** Make this document's files extra pages of the previous document. */
  function joinPrevious() {
    const previous = drafts[current - 1]
    if (!draft || !previous || previous.saved || draft.saved) return
    const extractions = [previous.extraction, draft.extraction].filter((ex): ex is ExtractionResult => ex !== null)
    const joined: Draft = {
      ...previous,
      files: [...previous.files, ...draft.files],
      extraction: extractions.length ? mergeExtractions(extractions) : null,
      failReason: previous.extraction ? '' : previous.failReason,
      form: previous.extraction
        ? { ...previous.form, lines: [...previous.form.lines, ...draft.form.lines] }
        : draft.extraction ? applyExtraction(previous.form, draft.extraction, data.expenses, suppliers) : previous.form,
    }
    setDrafts(drafts.flatMap((item, i) => (i === current ? [] : i === current - 1 ? [joined] : [item])))
    goTo(current - 1)
  }

  /** Split a document of several pages back into one document per page. */
  function splitPages() {
    if (!draft || draft.saved || draft.files.length < 2) return
    const pages = draft.files.map((file, i) => (i === 0 ? { ...draft, files: [file] } : draftFor([file], null, 'העמוד הופרד מהמסמך. לחצו "ניסיון חוזר" כדי לקרוא אותו.')))
    setDrafts(drafts.flatMap((item, i) => (i === current ? pages : [item])))
  }

  function removeCurrent() {
    const remaining = drafts.filter((_, i) => i !== current)
    setDrafts(remaining)
    setError('')
    if (remaining.length === 0) { reset(); return }
    if (remaining.every(item => item.saved)) { setStep('done'); return }
    setCurrent(Math.min(current, remaining.length - 1))
  }

  async function retryCurrent() {
    if (!draft) return
    setRetrying(true)
    setError('')
    try {
      const ex = await analyzeReceipt(draft.files)
      updateDraft({ extraction: ex, failReason: '', form: applyExtraction({ ...draft.form, docType: '' }, ex, data.expenses, suppliers) })
    } catch (err) {
      setError(`עדיין לא נקרא: ${errorMessage(err)}`)
    } finally {
      setRetrying(false)
    }
  }

  async function save() {
    if (!draft) return
    const result = formToDraft(draft.form)
    if ('error' in result) { setError(result.error); return }
    setSaving(true)
    setError('')
    try {
      await saveExpense({
        ...result.draft,
        supplierTaxId: draft.extraction?.supplier_tax_id?.replace(/\D/g, '') || null,
        extraction: draft.extraction,
        newReceipts: await Promise.all(draft.files.map(file => blobToDataUrl(file.blob))),
      })
      const next = drafts.map((item, i) => (i === current ? { ...item, saved: true } : item))
      setDrafts(next)
      // Carry the payer to the documents not yet touched.
      if (!payer) {
        const chosen = draft.form.payer
        setDrafts(next.map(item => (item.saved || item.form.payer ? item : { ...item, form: { ...item.form, payer: chosen } })))
      }
      const order = [...next.keys()].slice(current + 1).concat([...next.keys()].slice(0, current))
      const nextIndex = order.find(i => !next[i].saved)
      if (nextIndex === undefined) setStep('done')
      else goTo(nextIndex)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  function reset() {
    files.forEach(file => URL.revokeObjectURL(file.previewUrl))
    setFiles([])
    setDrafts([])
    setCurrent(0)
    setError('')
    setStep('capture')
  }

  const savedCount = drafts.filter(item => item.saved).length
  const unsavedCount = drafts.length - savedCount

  return (
    <main className="page upload-page">
      <div className="page-head">
        <h2 className="page-title">סריקת קבלות</h2>
        <button type="button" className="btn btn-ghost" onClick={() => navigate('/cashflow')}>חזרה לתזרים</button>
      </div>

      {step === 'capture' && (
        <>
          <p className="lede">
            צלמו או בחרו קבלות וחשבוניות. אפשר כמה מסמכים ביחד. למסמך עם כמה עמודים צלמו כל עמוד בנפרד: עמודים עם אותו מספר מסמך מאוחדים לבד, ואפשר גם לסמן שכל הקבצים הם מסמך אחד.
          </p>
          {!analyzable && (
            <p className="notice-card">האתר לא מחובר ל-Supabase, לכן אין זיהוי אוטומטי. אפשר למלא את הפרטים ידנית.</p>
          )}
          <ReceiptPickers onFiles={list => void addFiles(list)} disabled={preparing} large />
          {preparing && <p className="muted">מכין תמונות ובודק כיוון טקסט…</p>}

          {files.length > 0 && (
            <>
              <p className="muted">{files.length === 1 ? 'קובץ אחד' : `${files.length} קבצים`}</p>
              <div className="receipt-thumbs">
                {files.map((file, i) => (
                  <ReceiptThumb
                    key={file.previewUrl}
                    url={file.previewUrl}
                    pdf={file.mimeType === 'application/pdf'}
                    label={`קובץ ${i + 1}`}
                    onRemove={preparing ? undefined : () => removeFile(i)}
                  />
                ))}
              </div>
              {files.length > 1 && (
                <label className="check-line">
                  <input type="checkbox" checked={oneDocument} onChange={event => setOneDocument(event.target.checked)} />
                  כל הקבצים הם עמודים של מסמך אחד
                </label>
              )}
              <Field label="מי שילם? (אפשר לשנות לכל מסמך)">
                <Select
                  ariaLabel="מי שילם"
                  value={payer}
                  onChange={setPayer}
                  options={[
                    { value: COMPANY_PAYER, label: `${COMPANY_PAYER_LABEL} (חשבון החברה)` },
                    ...payers.map(partner => ({ value: partner.id, label: partner.name })),
                    { value: '', label: 'אבחר לכל מסמך' },
                  ]}
                />
              </Field>
            </>
          )}

          {error && <p className="error">{error}</p>}
          <button
            type="button"
            className="btn btn-primary btn-wide"
            onClick={() => void analyzeAll()}
            disabled={files.length === 0 || preparing}
          >
            {analyzable ? 'המשך: זיהוי המסמכים' : 'המשך'}
          </button>
        </>
      )}

      {step === 'analyzing' && (
        <section className="stat">
          <p className="card-title">מזהה את המסמכים… {progress}/{files.length}</p>
          <p className="muted">זה לוקח כמה שניות לכל קובץ.</p>
        </section>
      )}

      {step === 'review' && draft && (
        <>
          {drafts.length > 1 && (
            <div className="batch-nav">
              <button type="button" className="icon-btn" onClick={() => goTo(current - 1)} disabled={current === 0} aria-label="הקודם">›</button>
              <span>
                מסמך {current + 1} מתוך {drafts.length}
                {draft.saved && ' ✓'}
              </span>
              <button type="button" className="icon-btn" onClick={() => goTo(current + 1)} disabled={current === drafts.length - 1} aria-label="הבא">‹</button>
            </div>
          )}

          <div className="receipt-thumbs receipt-thumbs-large">
            {draft.files.map((file, i) => (
              <ReceiptThumb key={file.previewUrl} url={file.previewUrl} pdf={file.mimeType === 'application/pdf'} label={`עמוד ${i + 1}`} />
            ))}
          </div>
          {draft.files.length > 1 && <p className="muted">{draft.files.length} עמודים אוחדו למסמך אחד</p>}
          {!draft.saved && (current > 0 && !drafts[current - 1].saved || draft.files.length > 1) && (
            <div className="page-tools page-join">
              {current > 0 && !drafts[current - 1].saved && (
                <button type="button" className="btn btn-ghost" onClick={joinPrevious} disabled={saving || retrying}>
                  זה עמוד של המסמך הקודם
                </button>
              )}
              {draft.files.length > 1 && (
                <button type="button" className="btn btn-ghost" onClick={splitPages} disabled={saving || retrying}>
                  הפרדה למסמך לכל עמוד
                </button>
              )}
            </div>
          )}

          {draft.saved ? (
            <section className="stat">
              <p className="card-title">✓ נשמר</p>
              <p className="muted">{draft.form.topic || draft.form.supplierName} · {draft.form.amount ? formatMoney(Number(draft.form.amount)) : ''}</p>
            </section>
          ) : (
            <>
              {analyzable && !draft.extraction && (
                <div className="notice-card">
                  <p className="card-title">לא הצלחנו לקרוא את המסמך</p>
                  {draft.failReason && <p className="muted">{draft.failReason}</p>}
                  <p className="muted">
                    אפשר לנסות שוב, למלא ידנית, או לשמור כ"לא נקרא" ולנסות שוב מאוחר יותר מהתזרים.
                  </p>
                  <button type="button" className="btn btn-ghost" onClick={() => void retryCurrent()} disabled={retrying || saving}>
                    {retrying ? 'מזהה…' : 'ניסיון חוזר'}
                  </button>
                </div>
              )}

              {duplicate && (
                <div className="notice-card">
                  <p className="card-title">המסמך הזה כבר נשמר</p>
                  <p className="muted">
                    {duplicate.docType ? DOC_TYPE_LABELS[duplicate.docType] : 'מסמך'} {duplicate.docNumber ? `מס' ${duplicate.docNumber}` : ''}
                    {' '}של {duplicate.supplierName || duplicate.topic}, מ-{formatDate(duplicate.date)}. אין צורך לשמור אותו שוב.
                  </p>
                  <p className="muted">זה מסמך אחר? תקנו את מספר המסמך או הספק.</p>
                  <button type="button" className="btn btn-ghost" onClick={removeCurrent}>
                    {drafts.length > 1 ? 'הסרה מהרשימה' : 'ביטול המסמך'}
                  </button>
                </div>
              )}

              <section className="form-card">
                <ExpenseFields values={draft.form} onChange={form => updateDraft({ form })} supplierNames={suppliers} />
              </section>

              {error && <p className="error">{error}</p>}
              <div className="form-actions">
                <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving || retrying || !!duplicate}>
                  {saving ? 'שומר…' : unsavedCount > 1 ? 'שמירה והבא' : 'שמירה'}
                </button>
                {drafts.length > 1 && !duplicate && (
                  <button type="button" className="btn btn-ghost" onClick={removeCurrent} disabled={saving}>הסרה מהרשימה</button>
                )}
              </div>
            </>
          )}

          {savedCount === 0 && (
            <button type="button" className="btn btn-ghost btn-wide" onClick={reset} disabled={saving}>התחלה מחדש</button>
          )}
        </>
      )}

      {step === 'done' && (
        <section className="stat">
          <p className="card-title">✓ {savedCount === 1 ? 'המסמך נשמר' : `${savedCount} מסמכים נשמרו`}</p>
          <div className="form-actions">
            <button type="button" className="btn btn-primary" onClick={reset}>מסמכים נוספים</button>
            <button type="button" className="btn btn-ghost" onClick={() => navigate('/cashflow')}>חזרה לתזרים</button>
          </div>
        </section>
      )}
    </main>
  )
}
