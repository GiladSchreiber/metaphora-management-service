import { useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { EditIcon } from '../../components/icons'
import { Field } from '../../components/ui'
import { ConfirmModal, PageHead, RoleBadges } from '../../components/workforce'
import { errorMessage, formatDate } from '../../lib/format'
import { currentMonth } from '../../lib/workforce/dates'
import { ROLE_LABELS, ROLE_ORDER, type Role, type Worker, type WorkerPatch, type WorkerStatus } from '../../lib/workforce/types'
import { useMe } from '../../store/authStore'
import { useWorkforceStore } from '../../store/workforceStore'

const STATUS_LABELS: Record<WorkerStatus, string> = {
  pending: 'ממתין לאישור',
  active: 'פעיל',
  inactive: 'הוסר מהצוות',
}

interface WorkerForm {
  name: string
  roles: Role[]
  hourlyWage: string
  wageFrom: string
  prevWage: string
  /** Owner: paid only by global entries, tips to the business. */
  owner: boolean
  idNumber: string
  phone: string
  bankNumber: string
  bankBranch: string
  bankAccount: string
  /** Empty keeps the current password. */
  password: string
}

function formFor(worker: Worker): WorkerForm {
  return {
    name: worker.name,
    roles: worker.roles,
    hourlyWage: String(worker.hourlyWage),
    wageFrom: worker.wageFrom ?? '',
    prevWage: worker.prevWage != null ? String(worker.prevWage) : '',
    owner: worker.isOwner === true,
    idNumber: worker.idNumber,
    phone: worker.phone,
    bankNumber: worker.bankNumber,
    bankBranch: worker.bankBranch,
    bankAccount: worker.bankAccount,
    password: '',
  }
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  if (children === '' || children == null) return null
  return <div><dt>{label}</dt><dd>{children}</dd></div>
}

export function WorkerPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const me = useMe()
  const worker = useWorkforceStore(state => state.workers.find(item => item.id === id))
  const updateWorker = useWorkforceStore(state => state.updateWorker)
  const setWorkerPassword = useWorkforceStore(state => state.setWorkerPassword)
  // A pending worker opens straight into the form, so the admin can set positions and wage before approving.
  const [form, setForm] = useState<WorkerForm | null>(() => worker?.status === 'pending' ? formFor(worker) : null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)

  if (!worker) {
    return (
      <main className="page">
        <PageHead title="פרטי עובד" />
        <p className="empty">העובד לא נמצא. <Link to="/team">חזרה לצוות</Link></p>
      </main>
    )
  }

  const isMe = worker.id === me.id

  function edit(key: keyof Omit<WorkerForm, 'roles' | 'owner'>) {
    return (event: { target: { value: string } }) => {
      const value = event.target.value
      setForm(current => {
        if (!current || !worker) return current
        const next = { ...current, [key]: value }
        // A raise: keep the stored wage for earlier shifts, from the 1st of this month.
        if (key === 'hourlyWage' && worker.status !== 'pending' && value !== String(worker.hourlyWage) && current.prevWage === '') {
          next.prevWage = String(worker.hourlyWage)
          if (!current.wageFrom) next.wageFrom = `${currentMonth()}-01`
        }
        return next
      })
    }
  }

  function toggleRole(role: Role) {
    setForm(current => current && {
      ...current,
      roles: current.roles.includes(role) ? current.roles.filter(item => item !== role) : [...current.roles, role],
    })
  }

  function patchFrom(current: WorkerForm): WorkerPatch {
    if (!current.name.trim()) throw new Error('יש להזין שם')
    if (current.roles.length === 0) throw new Error('יש לבחור לפחות תפקיד אחד')
    if (isMe && worker!.roles.includes('admin') && !current.roles.includes('admin')) {
      throw new Error('אי אפשר להסיר מעצמך את תפקיד המנהל. בקשו ממנהל אחר.')
    }
    const wage = Number(current.hourlyWage)
    if (current.hourlyWage.trim() === '' || !Number.isFinite(wage) || wage < 0) throw new Error('יש להזין שכר לשעה תקין')
    const prevWage = current.prevWage.trim() === '' ? null : Number(current.prevWage)
    if (prevWage != null && (!Number.isFinite(prevWage) || prevWage < 0)) throw new Error('השכר הקודם לא תקין')
    if ((prevWage == null) !== !current.wageFrom) throw new Error('יש למלא גם תאריך וגם שכר קודם, או להשאיר את שניהם ריקים')
    if (current.roles.includes('admin') && !worker!.hasPassword && !current.password) throw new Error('למנהל צריך סיסמה')
    if (current.password && current.password.length < 6) throw new Error('הסיסמה צריכה להיות לפחות 6 תווים')
    return {
      name: current.name.trim(),
      roles: ROLE_ORDER.filter(role => current.roles.includes(role)),
      hourlyWage: wage,
      wageFrom: current.wageFrom || null,
      prevWage,
      isOwner: current.owner,
      idNumber: current.idNumber,
      phone: current.phone,
      bankNumber: current.bankNumber,
      bankBranch: current.bankBranch,
      bankAccount: current.bankAccount,
    }
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  function save(event: { preventDefault(): void }, status?: WorkerStatus) {
    event.preventDefault()
    if (!form) return
    void run(async () => {
      const patch = patchFrom(form)
      const admin = patch.roles!.includes('admin')
      // Set the password first, so admin access never exists without one.
      if (admin && form.password) await setWorkerPassword(worker!.id, form.password)
      await updateWorker(worker!.id, status ? { ...patch, status } : patch)
      // Without the admin position, they go back to signing in with the email alone.
      if (!admin && worker!.hasPassword) await setWorkerPassword(worker!.id, null)
      if (worker!.status !== 'pending' || status) setForm(null)
    })
  }

  function setStatus(status: WorkerStatus) {
    if (isMe && status !== 'active') throw new Error('אי אפשר להסיר את עצמך מהצוות')
    return updateWorker(worker!.id, { status })
  }

  return (
    <main className="page">
      <PageHead title={worker.name} lede={<><RoleBadges roles={worker.roles} /> · {STATUS_LABELS[worker.status]}</>}>
        {!form && (
          <button type="button" className="icon-btn" onClick={() => { setForm(formFor(worker)); setError('') }} aria-label="עריכה" title="עריכה">
            <EditIcon />
          </button>
        )}
      </PageHead>

      {form ? (
        <form className="form-card" onSubmit={event => save(event)}>
          {worker.status === 'pending' && (
            <p className="notice-card"><span>בחרו תפקידים ושכר, ואז אשרו את ההצטרפות.</span></p>
          )}
          <Field label="שם מלא">
            <input value={form.name} onChange={edit('name')} required />
          </Field>
          <fieldset className="worker-roles">
            <legend>תפקידים</legend>
            <div className="chips">
              {ROLE_ORDER.map(role => (
                <label key={role} className={form.roles.includes(role) ? 'chip chip-on' : 'chip'}>
                  <input type="checkbox" checked={form.roles.includes(role)} onChange={() => toggleRole(role)} />
                  {ROLE_LABELS[role]}
                </label>
              ))}
            </div>
          </fieldset>
          {form.roles.includes('admin') && (
            <>
              <Field label={worker.hasPassword ? 'סיסמה חדשה' : 'סיסמת מנהל'}>
                <input
                  type="password"
                  className="ltr"
                  value={form.password}
                  onChange={edit('password')}
                  autoComplete="new-password"
                  placeholder={worker.hasPassword ? 'ריק = בלי שינוי' : ''}
                  required={!worker.hasPassword}
                />
              </Field>
              <p className="field-hint">מנהל נכנס עם המייל ועם הסיסמה הזו. שאר העובדים נכנסים עם המייל בלבד.</p>
            </>
          )}
          <Field label="שכר לשעה (₪)">
            <input type="number" inputMode="decimal" min={0} step="0.01" value={form.hourlyWage} onChange={edit('hourlyWage')} required />
          </Field>
          <div className="field-row">
            <Field label="בתוקף מתאריך">
              <input type="date" value={form.wageFrom} onChange={edit('wageFrom')} />
            </Field>
            <Field label="שכר קודם (₪)">
              <input type="number" inputMode="decimal" min={0} step="0.01" value={form.prevWage} onChange={edit('prevWage')} placeholder="—" />
            </Field>
          </div>
          <label className="select-all">
            <input
              type="checkbox"
              className="check"
              checked={form.owner}
              onChange={event => { const owner = event.target.checked; setForm(current => current && { ...current, owner }) }}
            />
            בעלים: בלי שכר שעתי, רק גלובלי
          </label>
          {form.owner && (
            <p className="field-hint">השעות נרשמות אבל לא משולמות. השכר הוא רק מה שמוזן כגלובלי בשעות. החלק של הבעלים בטיפ, גם בהתלמדויות, הולך לעסק.</p>
          )}
          <p className="field-hint">
            אם מולאו, השכר הקודם חל על משמרות שלפני התאריך, והשכר הנוכחי מהתאריך ואילך.
            אם ריקים, השכר הנוכחי חל על כל התקופה.
          </p>

          <h3 className="section-title">פרטים אישיים</h3>
          <div className="field-row">
            <Field label="תעודת זהות">
              <input value={form.idNumber} onChange={edit('idNumber')} inputMode="numeric" />
            </Field>
            <Field label="טלפון">
              <input value={form.phone} onChange={edit('phone')} type="tel" className="ltr" />
            </Field>
          </div>
          <Field label="מייל (הכניסה לאתר)">
            <input value={worker.email} className="ltr" readOnly disabled />
          </Field>

          <h3 className="section-title">פרטי בנק</h3>
          <div className="field-row field-row-3">
            <Field label="בנק">
              <input value={form.bankNumber} onChange={edit('bankNumber')} inputMode="numeric" />
            </Field>
            <Field label="סניף">
              <input value={form.bankBranch} onChange={edit('bankBranch')} inputMode="numeric" />
            </Field>
            <Field label="חשבון">
              <input value={form.bankAccount} onChange={edit('bankAccount')} inputMode="numeric" />
            </Field>
          </div>

          {error && <p className="error">{error}</p>}
          <div className="form-actions">
            {worker.status === 'pending' ? (
              <>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={event => save(event, 'active')}>
                  אישור והוספה לצוות
                </button>
                <button type="submit" className="btn" disabled={busy}>שמירה בלי אישור</button>
                <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void run(async () => {
                  await setStatus('inactive')
                  navigate('/team')
                })}>
                  דחייה
                </button>
              </>
            ) : (
              <>
                <button type="submit" className="btn btn-primary" disabled={busy}>שמירה</button>
                <button type="button" className="btn btn-ghost" onClick={() => { setForm(null); setError('') }}>ביטול</button>
              </>
            )}
          </div>
        </form>
      ) : (
        <>
          <section className="form-card worker-section">
            <h3 className="section-title">פרטים כלליים</h3>
            <dl className="task-details">
              <Row label="תפקידים"><RoleBadges roles={worker.roles} /></Row>
              {worker.isOwner
                ? <Row label="בעלים">רק גלובלי, הטיפ לעסק</Row>
                : <Row label="שכר לשעה">₪{worker.hourlyWage}</Row>}
              {worker.wageFrom && worker.prevWage != null && (
                <>
                  <Row label="בתוקף מתאריך">{formatDate(worker.wageFrom)}</Row>
                  <Row label="שכר קודם">₪{worker.prevWage}</Row>
                </>
              )}
            </dl>
          </section>
          <section className="form-card worker-section">
            <h3 className="section-title">פרטים אישיים</h3>
            <dl className="task-details">
              <Row label="תעודת זהות">{worker.idNumber}</Row>
              <Row label="טלפון">{worker.phone && <span className="ltr">{worker.phone}</span>}</Row>
              <Row label="מייל"><span className="ltr">{worker.email}</span></Row>
            </dl>
          </section>
          {(worker.bankNumber || worker.bankBranch || worker.bankAccount) && (
            <section className="form-card worker-section">
              <h3 className="section-title">פרטי בנק</h3>
              <dl className="task-details">
                <Row label="בנק">{worker.bankNumber}</Row>
                <Row label="סניף">{worker.bankBranch}</Row>
                <Row label="חשבון">{worker.bankAccount}</Row>
              </dl>
            </section>
          )}

          {error && <p className="error">{error}</p>}
          <div className="form-actions">
            {worker.status === 'active' && (
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => {
                if (isMe) { setError('אי אפשר להסיר את עצמך מהצוות'); return }
                setConfirmRemove(true)
              }}>
                הסרה מהצוות
              </button>
            )}
            {worker.status === 'inactive' && (
              <button type="button" className="btn" disabled={busy} onClick={() => void run(() => setStatus('active'))}>
                החזרה לצוות
              </button>
            )}
          </div>
        </>
      )}

      {confirmRemove && (
        <ConfirmModal
          title={`להסיר את ${worker.name} מהצוות?`}
          message="העובד לא יוכל להיכנס לאתר. השעות שדווחו נשמרות, ואפשר להחזיר אותו לצוות בכל עת."
          confirmLabel="הסרה"
          onConfirm={async () => {
            await setStatus('inactive')
            navigate('/team')
          }}
          onClose={() => setConfirmRemove(false)}
        />
      )}
    </main>
  )
}
