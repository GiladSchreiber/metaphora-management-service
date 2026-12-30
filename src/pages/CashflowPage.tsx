import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { ExpenseFields } from '../components/ExpenseFields'
import { ReceivedMark } from '../components/ReceivingChecklist'
import { CameraIcon, PlusIcon } from '../components/icons'
import { ReceiptFilesEditor, ReceiptThumb } from '../components/ReceiptFiles'
import { Select } from '../components/Select'
import { Modal } from '../components/ui'
import {
  applyExtraction,
  COMPANY_PAYER,
  emptyForm,
  formFromExpense,
  formToDraft,
  payerToForm,
  reanalysisDraft,
  type ExpenseFormValues,
} from '../lib/expenseForm'
import { errorMessage, formatDate, formatMoney, monthKey, monthLabel } from '../lib/format'
import { isPdfUrl } from '../lib/image'
import { analyzeReceipt, analyzeStoredReceipts, canAnalyze } from '../lib/receiptAnalysis'
import {
  blobToDataUrl,
  canShareFiles,
  downloadFile,
  downloadReceipts,
  shareBatches,
  prepareFile,
  type PendingFile,
} from '../lib/receiptFiles'
import {
  CHOOSABLE_DOC_TYPES,
  COMPANY_PAYER_LABEL,
  DOC_TYPE_LABELS,
  findDuplicate,
  hasShortages,
  isSendable,
  payerLabel,
  payerPartners,
  receiptBaseName,
  signedAmount,
  supplierNames,
} from '../lib/receipts'
import { useAppStore } from '../store/appStore'
import type { Expense, ExtractionResult } from '../types'

type SentFilter = 'all' | 'unsent' | 'sent'

const SENT_FILTERS: { value: SentFilter; label: string }[] = [
  { value: 'all', label: 'הכל' },
  { value: 'unsent', label: 'לא נשלחו לרו״ח' },
  { value: 'sent', label: 'נשלחו' },
]

export function CashflowPage() {
  const navigate = useNavigate()
  const data = useAppStore(state => state.data)
  const saveExpense = useAppStore(state => state.saveExpense)
  const deleteExpense = useAppStore(state => state.deleteExpense)
  const setExpensesSent = useAppStore(state => state.setExpensesSent)

  const [payerFilter, setPayerFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [sentFilter, setSentFilter] = useState<SentFilter>('all')
  const [editing, setEditing] = useState<Expense | 'new' | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [preparing, setPreparing] = useState(false)
  /** Files ready to share, split into parts that a phone accepts in one share. */
  const [prepared, setPrepared] = useState<{ batches: File[][]; ids: string[]; next: number } | null>(null)
  const [confirmSent, setConfirmSent] = useState<string[] | null>(null)
  const [retryProgress, setRetryProgress] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const payers = payerPartners(data.partners, data.expenses)

  const filtered = useMemo(() => {
    return data.expenses
      .filter(expense => !payerFilter || payerToForm(expense.payerId) === payerFilter)
      .filter(expense => !typeFilter || (typeFilter === 'none' ? !expense.docType : expense.docType === typeFilter))
      .filter(expense => sentFilter === 'all'
        || (sentFilter === 'sent' ? !!expense.sentAt : isSendable(expense) && !expense.sentAt))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
  }, [data.expenses, payerFilter, typeFilter, sentFilter])

  const total = filtered.reduce((sum, expense) => sum + signedAmount(expense), 0)
  const byPayer = [
    ...payers.map(partner => ({ key: partner.id, name: partner.name })),
    { key: COMPANY_PAYER, name: COMPANY_PAYER_LABEL },
  ]
    .map(item => ({
      key: item.key,
      name: item.name,
      amount: filtered
        .filter(expense => payerToForm(expense.payerId) === item.key)
        .reduce((sum, expense) => sum + signedAmount(expense), 0),
    }))
    // Every payer is listed, also at 0. With a payer filter, only that payer.
    .filter(item => !payerFilter || item.key === payerFilter)

  const months: { key: string; items: Expense[] }[] = []
  for (const expense of filtered) {
    const key = monthKey(expense.date)
    const last = months[months.length - 1]
    if (!last || last.key !== key) months.push({ key, items: [expense] })
    else last.items.push(expense)
  }

  const unread = data.expenses.filter(expense => expense.docType === 'unread' && expense.receiptUrls.length > 0)
  const sendable = filtered.filter(isSendable)
  const selectedExpenses = sendable.filter(expense => selected.has(expense.id))
  const unsentSendable = sendable.filter(expense => !expense.sentAt)
  const allUnsentSelected = unsentSendable.length > 0 && unsentSendable.every(expense => selected.has(expense.id))

  function toggle(id: string) {
    setPrepared(null)
    setSelected(previous => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAll() {
    setPrepared(null)
    setSelected(allUnsentSelected ? new Set() : new Set(unsentSendable.map(expense => expense.id)))
  }

  // Step 1 downloads the files. Step 2 is a separate tap that opens the share sheet,
  // because iOS only allows navigator.share() directly inside a tap.
  async function prepareShare() {
    setPreparing(true)
    setError('')
    setNotice('')
    try {
      const groups: File[][] = []
      for (const expense of selectedExpenses) {
        groups.push(await downloadReceipts(expense.receiptUrls, receiptBaseName(expense)))
      }
      setPrepared({ batches: shareBatches(groups), ids: selectedExpenses.map(expense => expense.id), next: 0 })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setPreparing(false)
    }
  }

  // Each part needs its own tap: the browser allows one share per tap.
  async function share() {
    if (!prepared) return
    setError('')
    const files = prepared.batches[prepared.next]
    try {
      if (canShareFiles(files)) {
        await navigator.share({ files })
        if (prepared.next + 1 < prepared.batches.length) {
          setPrepared({ ...prepared, next: prepared.next + 1 })
          return
        }
      } else {
        // Desktop: download all the files to attach in WhatsApp Web.
        prepared.batches.flat().forEach(downloadFile)
        setNotice('הקבצים הורדו. צרפו אותם ב-WhatsApp Web.')
      }
      setConfirmSent(prepared.ids)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setError(`השיתוף נכשל${err instanceof Error && err.name ? ` (${err.name})` : ''}`)
    }
  }

  async function markSent(ids: string[], sent: boolean) {
    setError('')
    try {
      await setExpensesSent(ids, sent)
      setSelected(new Set())
      setPrepared(null)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  async function retryUnread() {
    let ok = 0
    let failed = 0
    setError('')
    for (const [i, expense] of unread.entries()) {
      setRetryProgress(`${i + 1}/${unread.length}`)
      try {
        const ex = await analyzeStoredReceipts(expense.receiptUrls)
        await saveExpense(reanalysisDraft(expense, ex))
        ok++
      } catch {
        failed++
      }
    }
    setRetryProgress(null)
    if (failed) setError(`${ok} זוהו, ${failed} עדיין לא נקראו. נסו שוב מאוחר יותר.`)
  }

  return (
    <main className="page" style={selectedExpenses.length ? { paddingBottom: '9rem' } : undefined}>
      <div className="page-head">
        <h2 className="page-title">תזרים</h2>
        <div className="page-tools">
          <button type="button" className="btn btn-primary" onClick={() => navigate('/cashflow/upload')}>
            <CameraIcon /> סריקת קבלות
          </button>
          <button type="button" className="icon-btn" aria-label="הוצאה חדשה בלי סריקה" onClick={() => setEditing('new')}>
            <PlusIcon />
          </button>
        </div>
      </div>

      <div className="chips cashflow-chips">
        {SENT_FILTERS.map(filter => (
          <button
            key={filter.value}
            type="button"
            className={`chip${sentFilter === filter.value ? ' chip-on' : ''}`}
            onClick={() => setSentFilter(filter.value)}
          >
            {filter.label}
          </button>
        ))}
      </div>

      <div className="toolbar">
        <div className="filters">
          <Select
            ariaLabel="סינון לפי מי שילם"
            value={payerFilter}
            onChange={setPayerFilter}
            options={[
              { value: '', label: 'כל המשלמים' },
              { value: COMPANY_PAYER, label: COMPANY_PAYER_LABEL },
              ...payers.map(partner => ({ value: partner.id, label: partner.name })),
            ]}
          />
          <Select
            ariaLabel="סינון לפי סוג מסמך"
            value={typeFilter}
            onChange={setTypeFilter}
            options={[
              { value: '', label: 'כל הסוגים' },
              ...CHOOSABLE_DOC_TYPES.map(type => ({ value: type, label: DOC_TYPE_LABELS[type] })),
              { value: 'unread', label: DOC_TYPE_LABELS.unread },
              { value: 'none', label: 'ללא מסמך' },
            ]}
          />
        </div>
      </div>

      <section className="stat">
        <p className="stat-sum">{formatMoney(total)}</p>
        {byPayer.length > 1 && (
          <p className="stat-split">{byPayer.map(item => `${item.name} ${formatMoney(item.amount)}`).join(' · ')}</p>
        )}
      </section>

      {unread.length > 0 && (
        <section className="notice-card">
          <p className="card-title">{unread.length === 1 ? 'מסמך אחד עוד לא נקרא' : `${unread.length} מסמכים עוד לא נקראו`}</p>
          <button type="button" className="btn btn-primary" onClick={() => void retryUnread()} disabled={retryProgress !== null}>
            {retryProgress ? `מזהה ${retryProgress}…` : 'ניסיון חוזר לזיהוי'}
          </button>
        </section>
      )}

      {error && <p className="error">{error}</p>}
      {notice && <p className="muted">{notice}</p>}

      {unsentSendable.length > 0 && (
        <label className="select-all">
          <input type="checkbox" className="check" checked={allUnsentSelected} onChange={toggleAll} />
          <span>סימון כל מה שלא נשלח</span>
        </label>
      )}

      {filtered.length === 0 && <p className="empty">אין הוצאות להצגה.</p>}

      {months.map(month => {
        const monthTotal = month.items.reduce((sum, expense) => sum + signedAmount(expense), 0)
        return (
          <section key={month.key} className="month">
            <div className="month-head">
              <h2>{monthLabel(month.key)}</h2>
              <span>{formatMoney(monthTotal)}</span>
            </div>
            <ul className="list">
              {month.items.map(expense => (
                <li key={expense.id}>
                  <article className="card expense-card">
                    {isSendable(expense) ? (
                      <input
                        type="checkbox"
                        className="check"
                        checked={selected.has(expense.id)}
                        onChange={() => toggle(expense.id)}
                        aria-label={`בחירת ${expense.topic}`}
                      />
                    ) : (
                      <span className="check-spacer" aria-hidden="true" />
                    )}
                    <div className="expense-body">
                      <div className="card-top">
                        <button type="button" className="card-button" onClick={() => setEditing(expense)}>
                          <div className="card-title">{expense.topic}</div>
                          <div className="card-meta">
                            {formatDate(expense.date)} · {payerLabel(data.partners, expense.payerId)}
                          </div>
                        </button>
                        {expense.docType === 'delivery_note' ? (
                          <div className="card-amount not-counted" title="תעודת משלוח לא נספרת בסה״כ">
                            {expense.amount > 0 ? formatMoney(expense.amount) : '—'}
                          </div>
                        ) : (
                          <div className={`card-amount${expense.docType === 'credit_note' ? ' credit' : ''}`}>
                            {formatMoney(signedAmount(expense))}
                          </div>
                        )}
                      </div>
                      {(expense.docType || expense.sentAt || expense.uploadedByName) && (
                        <div className="badges">
                          {expense.docType && (
                            <span className={`badge${expense.docType === 'unread' ? ' badge-warn' : ''}`}>
                              {DOC_TYPE_LABELS[expense.docType]}{expense.docNumber ? ` #${expense.docNumber}` : ''}
                            </span>
                          )}
                          {expense.supplierName && expense.supplierName !== expense.topic && (
                            <span className="badge">{expense.supplierName}</span>
                          )}
                          {expense.sentAt && <span className="badge badge-sent">נשלח לרו״ח</span>}
                          {expense.uploadedByName && <span className="badge">נסרק ע״י {expense.uploadedByName}</span>}
                          {hasShortages(expense.lines) && <span className="badge badge-issue">חוסרים</span>}
                        </div>
                      )}
                      {expense.description && <p className="card-note">{expense.description}</p>}
                      {expense.lines.length > 0 && (
                        <details className="card-lines">
                          <summary>{expense.lines.length === 1 ? 'פריט אחד' : `${expense.lines.length} פריטים`}</summary>
                          <ul>
                            {expense.lines.map((line, i) => (
                              <li key={i}>
                                <span>{line.description}</span>
                                {line.quantity != null && <span className="muted"> × {line.quantity}{line.unit ? ` ${line.unit}` : ''}</span>}
                                <ReceivedMark line={line} />
                                {line.lineTotal != null && <span className="card-lines-total">{formatMoney(line.lineTotal)}</span>}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                      {expense.receiptUrls.length > 0 && (
                        <div className="receipt-thumbs">
                          {expense.receiptUrls.map((url, i) => (
                            <ReceiptThumb key={url} url={url} pdf={isPdfUrl(url)} label={`קבלה ${i + 1}`} />
                          ))}
                        </div>
                      )}
                    </div>
                  </article>
                </li>
              ))}
            </ul>
          </section>
        )
      })}

      {selectedExpenses.length > 0 && (
        <div className="selection-bar">
          <p className="muted">נבחרו {selectedExpenses.length} הוצאות</p>
          {prepared && prepared.batches.length > 1 && (
            <p className="muted">הטלפון לא שולח הרבה קבצים בבת אחת, לכן השליחה מחולקת לחלקים. בכל חלק בחרו את אותה שיחה.</p>
          )}
          <div className="form-actions">
            {prepared ? (
              <button type="button" className="btn btn-primary" onClick={() => void share()}>
                {prepared.batches.length > 1
                  ? `שליחה ב-WhatsApp: חלק ${prepared.next + 1} מתוך ${prepared.batches.length} (${prepared.batches[prepared.next].length} קבצים)`
                  : `שליחה ב-WhatsApp (${prepared.batches[0]?.length ?? 0} קבצים)`}
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => void prepareShare()} disabled={preparing}>
                {preparing ? 'מכין…' : 'הכנה לשליחה לרו״ח'}
              </button>
            )}
            {selectedExpenses.some(expense => expense.sentAt) ? (
              <button type="button" className="btn btn-ghost" onClick={() => void markSent(selectedExpenses.map(e => e.id), false)}>
                סימון כלא נשלח
              </button>
            ) : (
              <button type="button" className="btn btn-ghost" onClick={() => setConfirmSent(selectedExpenses.map(e => e.id))}>
                סימון כנשלח
              </button>
            )}
          </div>
        </div>
      )}

      {editing && (
        <ExpenseDialog
          expense={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onDelete={id => setConfirmDelete(id)}
        />
      )}

      {confirmSent && (
        <Modal title="לסמן כנשלח לרו״ח?" onClose={() => setConfirmSent(null)}>
          <p>{confirmSent.length === 1 ? 'ההוצאה תסומן כנשלחה.' : `${confirmSent.length} הוצאות יסומנו כנשלחו.`}</p>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => { const ids = confirmSent; setConfirmSent(null); void markSent(ids, true) }}
            >
              כן, נשלח
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmSent(null)}>לא</button>
          </div>
        </Modal>
      )}

      {confirmDelete && (
        <Modal title="למחוק את ההוצאה?" onClose={() => setConfirmDelete(null)}>
          <p>ההוצאה תימחק, כולל הקבצים שלה.</p>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                void deleteExpense(confirmDelete).then(() => {
                  setConfirmDelete(null)
                  setEditing(null)
                })
              }}
            >
              מחיקה
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(null)}>ביטול</button>
          </div>
        </Modal>
      )}
    </main>
  )
}

function ExpenseDialog({
  expense,
  onClose,
  onDelete,
}: {
  expense?: Expense
  onClose: () => void
  onDelete: (id: string) => void
}) {
  const data = useAppStore(state => state.data)
  const saveExpense = useAppStore(state => state.saveExpense)
  const setExpensesSent = useAppStore(state => state.setExpensesSent)
  const [form, setForm] = useState<ExpenseFormValues>(() => expense
    ? formFromExpense(expense)
    : emptyForm({ categoryId: data.categories[0]?.id }))
  const [kept, setKept] = useState<string[]>(expense?.receiptUrls ?? [])
  const [pending, setPending] = useState<PendingFile[]>([])
  const [extraction, setExtraction] = useState<ExtractionResult | null | undefined>(undefined)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)

  const pendingRef = useRef(pending)
  useEffect(() => { pendingRef.current = pending }, [pending])
  useEffect(() => () => pendingRef.current.forEach(file => URL.revokeObjectURL(file.previewUrl)), [])

  const suppliers = useMemo(() => supplierNames(data.expenses), [data.expenses])
  const current = expense ? data.expenses.find(item => item.id === expense.id) ?? expense : undefined
  const duplicate = findDuplicate(data.expenses, {
    docType: form.docType || null,
    docNumber: form.docNumber,
    supplierName: form.supplierName,
    supplierTaxId: extraction?.supplier_tax_id ?? current?.supplierTaxId ?? null,
  }, expense?.id)

  async function addFiles(files: File[]) {
    setPreparing(true)
    setError('')
    try {
      const prepared = await Promise.all(files.map(prepareFile))
      setPending(previous => [...previous, ...prepared])
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setPreparing(false)
    }
  }

  function removePending(index: number) {
    URL.revokeObjectURL(pending[index].previewUrl)
    setPending(previous => previous.filter((_, i) => i !== index))
  }

  async function analyze() {
    setAnalyzing(true)
    setError('')
    try {
      const ex = pending.length > 0 ? await analyzeReceipt(pending) : await analyzeStoredReceipts(kept)
      setExtraction(ex)
      setForm(previous => applyExtraction(previous, ex, data.expenses, suppliers))
    } catch (err) {
      setError(`הזיהוי נכשל: ${errorMessage(err)}`)
    } finally {
      setAnalyzing(false)
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const result = formToDraft(form)
    if ('error' in result) { setError(result.error); return }
    setSaving(true)
    setError('')
    try {
      await saveExpense({
        ...result.draft,
        id: expense?.id,
        ...(extraction !== undefined ? { extraction, supplierTaxId: extraction?.supplier_tax_id?.replace(/\D/g, '') || null } : {}),
        keepReceiptUrls: kept,
        newReceipts: await Promise.all(pending.map(file => blobToDataUrl(file.blob))),
      })
      onClose()
    } catch (err) {
      setError(errorMessage(err))
      setSaving(false)
    }
  }

  async function toggleSent() {
    if (!current) return
    try {
      await setExpensesSent([current.id], !current.sentAt)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const hasFiles = kept.length > 0 || pending.length > 0
  const busy = saving || preparing || analyzing

  return (
    <Modal title={expense ? 'עריכת הוצאה' : 'הוצאה חדשה'} onClose={onClose}>
      <form onSubmit={event => void submit(event)}>
        {current?.sentAt && (
          <p className="muted">נשלח לרו״ח ב-{new Date(current.sentAt).toLocaleDateString('he-IL')}</p>
        )}
        {duplicate && (
          <div className="notice-card">
            <p className="card-title">נראה שהמסמך הזה כבר קיים</p>
            <p className="muted">
              {duplicate.topic} מ-{formatDate(duplicate.date)}, {formatMoney(duplicate.amount)}. בדקו שזה לא אותו מסמך.
            </p>
          </div>
        )}

        <div className="field">
          <span>קבלה / חשבונית</span>
          <ReceiptFilesEditor
            kept={kept}
            pending={pending}
            onRemoveKept={url => setKept(previous => previous.filter(item => item !== url))}
            onRemovePending={removePending}
            onFiles={files => void addFiles(files)}
            busy={preparing}
          />
          {hasFiles && canAnalyze() && (
            <button type="button" className="btn btn-ghost" onClick={() => void analyze()} disabled={busy}>
              {analyzing ? 'מזהה…' : 'מילוי אוטומטי מהקובץ'}
            </button>
          )}
        </div>

        <ExpenseFields values={form} onChange={setForm} supplierNames={suppliers} />

        {error && <p className="error">{error}</p>}
        <div className="form-actions">
          <button className="btn btn-primary" type="submit" disabled={busy}>{saving ? 'שומר…' : 'שמירה'}</button>
          <button className="btn btn-ghost" type="button" onClick={onClose}>ביטול</button>
          {current && isSendable(current) && (
            <button className="btn btn-ghost" type="button" onClick={() => void toggleSent()} disabled={busy}>
              {current.sentAt ? 'סימון כלא נשלח' : 'סימון כנשלח לרו״ח'}
            </button>
          )}
          {expense && <button className="btn btn-danger" type="button" onClick={() => onDelete(expense.id)}>מחיקה</button>}
        </div>
      </form>
    </Modal>
  )
}
