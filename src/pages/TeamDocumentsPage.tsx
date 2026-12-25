import { useEffect, useRef, useState } from 'react'
import { ReceiptPickers, ReceiptThumb } from '../components/ReceiptFiles'
import { ReceivingChecklist } from '../components/ReceivingChecklist'
import { Select } from '../components/Select'
import { Field } from '../components/ui'
import { errorMessage, formatDate, todayISO } from '../lib/format'
import { analyzeReceipt, canAnalyze } from '../lib/receiptAnalysis'
import { prepareFile, type PendingFile } from '../lib/receiptFiles'
import {
  CHOOSABLE_DOC_TYPES,
  DOC_TYPE_LABELS,
  extractionLines,
  extractionToFields,
  groupPages,
  isChecklistLine,
  isValidIsoDate,
  mergeExtractions,
} from '../lib/receipts'
import { teamDocuments, type TeamDocumentMatch } from '../repositories/teamDocuments'
import { useMe } from '../store/authStore'
import type { DocType, ExpenseLine, ExtractionResult } from '../types'

type Step = 'capture' | 'analyzing' | 'review' | 'done'

/** Documents whose items are checked on arrival. */
const CHECKLIST_TYPES: DocType[] = ['delivery_note', 'tax_invoice']

/** One document in the batch. It may span several images. No amounts are shown. */
interface Draft {
  key: string
  files: PendingFile[]
  extraction: ExtractionResult | null
  failReason: string
  docType: DocType | ''
  supplierName: string
  docNumber: string
  date: string
  lines: ExpenseLine[]
  notes: string
  duplicate: TeamDocumentMatch | null
  highlightUnset: boolean
  saved: boolean
}

function draftFor(files: PendingFile[], ex: ExtractionResult | null, failReason: string, analyzable: boolean): Draft {
  const base: Draft = {
    key: files[0].previewUrl,
    files,
    extraction: ex,
    failReason,
    docType: analyzable ? 'unread' : 'delivery_note',
    supplierName: '',
    docNumber: '',
    date: todayISO(),
    lines: [],
    notes: '',
    duplicate: null,
    highlightUnset: false,
    saved: false,
  }
  return ex ? { ...base, ...fieldsFrom(ex) } : base
}

function fieldsFrom(ex: ExtractionResult): Pick<Draft, 'docType' | 'supplierName' | 'docNumber' | 'date' | 'lines'> {
  const fields = extractionToFields(ex)
  return {
    // The reader has no delivery-note type: what the team receives with goods is usually one.
    docType: fields.docType === 'other' ? 'delivery_note' : fields.docType,
    supplierName: fields.supplierName,
    docNumber: fields.docNumber ?? '',
    date: fields.date ?? todayISO(),
    lines: extractionLines(ex),
  }
}

async function analyzeWithRetry(files: PendingFile[]): Promise<{ ex: ExtractionResult | null; reason: string }> {
  let reason = ''
  for (const wait of [0, 5000]) {
    if (wait) await new Promise(resolve => setTimeout(resolve, wait))
    try {
      return { ex: await analyzeReceipt(files), reason: '' }
    } catch (err) {
      reason = errorMessage(err)
    }
  }
  return { ex: null, reason }
}

export function TeamDocumentsPage() {
  const me = useMe()
  const analyzable = canAnalyze()

  const [step, setStep] = useState<Step>('capture')
  const [files, setFiles] = useState<PendingFile[]>([])
  const [oneDocument, setOneDocument] = useState(false)
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [current, setCurrent] = useState(0)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [preparing, setPreparing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [retrying, setRetrying] = useState(false)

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

  async function withDuplicate(draft: Draft): Promise<Draft> {
    const duplicate = await teamDocuments.findDuplicate({
      docType: draft.docType || null,
      docNumber: draft.docNumber,
      supplierName: draft.supplierName,
      supplierTaxId: draft.extraction?.supplier_tax_id ?? null,
    }).catch(() => null)
    return { ...draft, duplicate }
  }

  // Each image is read on its own, then images of the same document are joined.
  async function analyzeAll() {
    if (files.length === 0) return
    setError('')
    if (!analyzable) {
      setDrafts(oneDocument ? [draftFor(files, null, '', false)] : files.map(file => draftFor([file], null, '', false)))
      setCurrent(0)
      setStep('review')
      return
    }
    setStep('analyzing')
    setProgress(0)
    let built: Draft[]
    if (oneDocument && files.length > 1) {
      const { ex, reason } = await analyzeWithRetry(files)
      built = [draftFor(files, ex, reason, true)]
    } else {
      // One request at a time: parallel requests on Gemini's free tier time out.
      const results: { ex: ExtractionResult | null; reason: string }[] = []
      for (const file of files) {
        results.push(await analyzeWithRetry([file]))
        setProgress(p => p + 1)
      }
      const okIndexes = results.flatMap((result, i) => (result.ex ? [i] : []))
      const groups = groupPages(okIndexes.map(i => results[i].ex)).map(group => group.map(j => okIndexes[j]))
      const read = groups.map(indexes =>
        draftFor(indexes.map(i => files[i]), mergeExtractions(indexes.map(i => results[i].ex!)), '', true))
      const failed = results.flatMap((result, i) => (result.ex ? [] : [draftFor([files[i]], null, result.reason, true)]))
      built = [...read, ...failed]
    }
    setDrafts(await Promise.all(built.map(withDuplicate)))
    setCurrent(0)
    setStep('review')
  }

  const draft = drafts[current] as Draft | undefined
  const checklistLines = draft ? draft.lines.filter(isChecklistLine) : []
  const needsChecklist = !!draft && !!draft.docType && CHECKLIST_TYPES.includes(draft.docType) && checklistLines.length > 0

  function updateDraft(patch: Partial<Draft>) {
    setDrafts(previous => previous.map((item, i) => (i === current ? { ...item, ...patch } : item)))
  }

  function updateIdentity(patch: Partial<Pick<Draft, 'docType' | 'supplierName' | 'docNumber'>>) {
    updateDraft({ ...patch, duplicate: null })
  }

  function goTo(index: number) {
    setError('')
    setCurrent(index)
    window.scrollTo({ top: 0 })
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
      updateDraft(await withDuplicate({ ...draft, extraction: ex, failReason: '', ...fieldsFrom(ex) }))
    } catch (err) {
      setError(`עדיין לא נקרא: ${errorMessage(err)}`)
    } finally {
      setRetrying(false)
    }
  }

  async function save() {
    if (!draft) return
    setError('')
    if (!draft.docType) { setError('יש לבחור סוג מסמך'); return }
    if (draft.docType !== 'unread' && !draft.supplierName.trim()) { setError('יש להזין שם ספק'); return }
    if (!isValidIsoDate(draft.date)) { setError('יש לבחור תאריך'); return }
    if (needsChecklist && checklistLines.some(line => !line.receivedStatus)) {
      updateDraft({ highlightUnset: true })
      setError('יש לסמן לכל פריט אם הגיע')
      return
    }
    setSaving(true)
    try {
      const identity = {
        docType: draft.docType,
        docNumber: draft.docNumber.trim() || null,
        supplierName: draft.supplierName.trim(),
        supplierTaxId: draft.extraction?.supplier_tax_id?.replace(/\D/g, '') || null,
      }
      const duplicate = await teamDocuments.findDuplicate(identity)
      if (duplicate) {
        updateDraft({ duplicate })
        window.scrollTo({ top: 0, behavior: 'smooth' })
        return
      }
      const fields = draft.extraction ? extractionToFields(draft.extraction) : null
      await teamDocuments.submit({
        ...identity,
        date: draft.date,
        amount: fields?.amount ?? null,
        amountBeforeVat: fields?.amountBeforeVat ?? null,
        vatAmount: fields?.vatAmount ?? null,
        lines: CHECKLIST_TYPES.includes(draft.docType)
          ? draft.lines
          : draft.lines.map(line => ({ ...line, receivedStatus: null, receivedNote: '' })),
        notes: draft.notes,
        files: draft.files,
        extraction: draft.extraction,
        uploadedByName: me.name,
      })
      const next = drafts.map((item, i) => (i === current ? { ...item, saved: true } : item))
      setDrafts(next)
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
  const docTypes: DocType[] = draft?.docType === 'unread' ? ['unread', ...CHOOSABLE_DOC_TYPES] : CHOOSABLE_DOC_TYPES

  return (
    <main className="page upload-page">
      <div className="page-head">
        <h2 className="page-title">קבלת סחורה / מסמכים</h2>
      </div>

      {step === 'capture' && (
        <>
          <p className="lede">
            צלמו תעודת משלוח, חשבונית או קבלה. אפשר כמה מסמכים ביחד. למסמך עם כמה עמודים צלמו כל עמוד בנפרד.
          </p>
          <ReceiptPickers onFiles={list => void addFiles(list)} disabled={preparing} large />
          {preparing && <p className="muted">מכין תמונות…</p>}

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
          <p className="card-title">מזהה את המסמכים… {oneDocument ? '' : `${progress}/${files.length}`}</p>
          <p className="muted">זה לוקח כמה שניות לכל קובץ.</p>
        </section>
      )}

      {step === 'review' && draft && (
        <>
          {drafts.length > 1 && (
            <div className="batch-nav">
              <button type="button" className="icon-btn" onClick={() => goTo(current - 1)} disabled={current === 0} aria-label="הקודם">›</button>
              <span>מסמך {current + 1} מתוך {drafts.length}{draft.saved && ' ✓'}</span>
              <button type="button" className="icon-btn" onClick={() => goTo(current + 1)} disabled={current === drafts.length - 1} aria-label="הבא">‹</button>
            </div>
          )}

          <div className="receipt-thumbs receipt-thumbs-large">
            {draft.files.map((file, i) => (
              <ReceiptThumb key={file.previewUrl} url={file.previewUrl} pdf={file.mimeType === 'application/pdf'} label={`עמוד ${i + 1}`} />
            ))}
          </div>

          {draft.saved ? (
            <section className="stat">
              <p className="card-title">✓ נשמר</p>
              <p className="muted">{draft.supplierName || (draft.docType ? DOC_TYPE_LABELS[draft.docType] : '')}</p>
            </section>
          ) : (
            <>
              {analyzable && !draft.extraction && (
                <div className="notice-card">
                  <p className="card-title">לא הצלחנו לקרוא את המסמך</p>
                  {draft.failReason && <p className="muted">{draft.failReason}</p>}
                  <p className="muted">אפשר לנסות שוב, או לשמור כ"לא נקרא" ומנהל ימלא את הפרטים.</p>
                  <button type="button" className="btn btn-ghost" onClick={() => void retryCurrent()} disabled={retrying || saving}>
                    {retrying ? 'מזהה…' : 'ניסיון חוזר'}
                  </button>
                </div>
              )}

              {draft.duplicate && (
                <div className="notice-card">
                  <p className="card-title">המסמך הזה כבר נשמר</p>
                  <p className="muted">
                    {draft.duplicate.docType ? DOC_TYPE_LABELS[draft.duplicate.docType] : 'מסמך'}
                    {draft.duplicate.docNumber ? ` מס' ${draft.duplicate.docNumber}` : ''} של {draft.duplicate.supplierName}, מ-{formatDate(draft.duplicate.date)}. אין צורך לשמור אותו שוב.
                  </p>
                  <button type="button" className="btn btn-ghost" onClick={removeCurrent}>
                    {drafts.length > 1 ? 'הסרה מהרשימה' : 'ביטול המסמך'}
                  </button>
                </div>
              )}

              <section className="form-card">
                <div className="field-row">
                  <Field label="סוג מסמך">
                    <Select
                      ariaLabel="סוג מסמך"
                      value={draft.docType}
                      onChange={docType => updateIdentity({ docType: docType as DocType })}
                      options={docTypes.map(type => ({ value: type, label: DOC_TYPE_LABELS[type] }))}
                    />
                  </Field>
                  <Field label="תאריך">
                    <input type="date" value={draft.date} onChange={event => updateDraft({ date: event.target.value })} />
                  </Field>
                </div>
                <div className="field-row">
                  <Field label="ספק">
                    <input value={draft.supplierName} onChange={event => updateIdentity({ supplierName: event.target.value })} placeholder="שם העסק שהנפיק" />
                  </Field>
                  <Field label="מספר מסמך">
                    <input inputMode="numeric" value={draft.docNumber} onChange={event => updateIdentity({ docNumber: event.target.value })} />
                  </Field>
                </div>

                {needsChecklist && (
                  <ReceivingChecklist
                    lines={draft.lines}
                    onChange={lines => updateDraft({ lines, highlightUnset: false })}
                    highlightUnset={draft.highlightUnset}
                  />
                )}

                <Field label="הערה (לא חובה)">
                  <textarea value={draft.notes} onChange={event => updateDraft({ notes: event.target.value })} rows={2} placeholder="למשל: הארגז הגיע פתוח" />
                </Field>
              </section>

              {error && <p className="error">{error}</p>}
              <div className="form-actions">
                <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving || retrying || !!draft.duplicate}>
                  {saving ? 'שומר…' : unsavedCount > 1 ? 'שמירה והבא' : 'שמירה'}
                </button>
                {drafts.length > 1 && !draft.duplicate && (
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
          <p className="muted">תודה! המנהלים יראו אותו בתזרים.</p>
          <div className="form-actions">
            <button type="button" className="btn btn-primary" onClick={reset}>מסמכים נוספים</button>
          </div>
        </section>
      )}
    </main>
  )
}
