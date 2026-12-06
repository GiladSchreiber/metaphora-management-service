import { useState, type FormEvent, type ReactNode } from 'react'
import { Field } from '../../components/ui'
import { errorMessage } from '../../lib/format'
import { auth } from '../../repositories/workforce'
import { useAuthStore } from '../../store/authStore'
import type { WorkerRegistration } from '../../lib/workforce/types'

function AuthCard({ title, lede, children }: { title: string; lede?: ReactNode; children: ReactNode }) {
  return (
    <main className="auth-page">
      <div className="auth-card">
        <img className="auth-logo" src="/logo.webp" width={438} height={312} alt="מטאפורה" />
        <h1 className="auth-title">{title}</h1>
        {lede && <p className="auth-lede">{lede}</p>}
        {children}
      </div>
    </main>
  )
}

function SignOutLink() {
  const signOut = useAuthStore(state => state.signOut)
  return <button type="button" className="link-btn" onClick={() => void signOut()}>התנתקות</button>
}

export function LoginPage() {
  const sendCode = useAuthStore(state => state.sendCode)
  const verifyCode = useAuthStore(state => state.verifyCode)
  const signInWithPassword = useAuthStore(state => state.signInWithPassword)
  const storeError = useAuthStore(state => state.error)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [withPassword, setWithPassword] = useState(false)
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submitEmail(event: { preventDefault(): void }) {
    event.preventDefault()
    const value = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) { setError('המייל לא נראה תקין'); return }
    setBusy(true)
    setError('')
    try {
      if (withPassword) {
        await signInWithPassword(value, password)
        return
      }
      await sendCode(value)
      setStep('code')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function submitCode(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await verifyCode(email, code)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  if (step === 'code') {
    return (
      <AuthCard
        title="בדקו את המייל"
        lede={auth.sendsEmail
          ? <>שלחנו ל-<span className="ltr">{email.trim()}</span> קישור כניסה וקוד. לחצו על הקישור, או הקלידו כאן את הקוד.</>
          : 'מצב מקומי: אין מייל. כל קוד של 6 ספרות מכניס.'}
      >
        <form onSubmit={submitCode}>
          <Field label="קוד מהמייל">
            <span className="auth-code">
              <input
                value={code}
                onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                required
              />
            </span>
          </Field>
          {error && <p className="error">{error}</p>}
          <button type="submit" className="btn btn-primary btn-wide" disabled={busy || code.length !== 6}>כניסה</button>
        </form>
        <div className="auth-links">
          <button type="button" className="link-btn" onClick={() => { setStep('email'); setCode(''); setError('') }}>מייל אחר</button>
          <button type="button" className="link-btn" onClick={event => void submitEmail(event)} disabled={busy}>שליחה מחדש</button>
        </div>
      </AuthCard>
    )
  }

  return (
    <AuthCard title="כניסה" lede={withPassword ? 'כניסה לחשבון עם סיסמה.' : 'נשלח אליכם קוד כניסה במייל. אין צורך בסיסמה.'}>
      {!auth.sendsEmail && <p className="local-note">מצב מקומי: הנתונים נשמרים בדפדפן הזה בלבד. העובד הראשון שנרשם הופך למנהל.</p>}
      <form onSubmit={submitEmail}>
        <Field label="מייל">
          <input
            type="email"
            className="ltr"
            value={email}
            onChange={event => setEmail(event.target.value)}
            autoComplete="email"
            autoFocus
            required
          />
        </Field>
        {withPassword && (
          <Field label="סיסמה">
            <input
              type="password"
              className="ltr"
              value={password}
              onChange={event => setPassword(event.target.value)}
              autoComplete="current-password"
              required
            />
          </Field>
        )}
        {(error || storeError) && <p className="error">{error || storeError}</p>}
        <button type="submit" className="btn btn-primary btn-wide" disabled={busy}>
          {withPassword ? 'כניסה' : 'שליחת קוד'}
        </button>
      </form>
      <div className="auth-links">
        <button type="button" className="link-btn" onClick={() => { setWithPassword(on => !on); setPassword(''); setError('') }}>
          {withPassword ? 'כניסה עם קוד במייל' : 'כניסה עם סיסמה'}
        </button>
      </div>
    </AuthCard>
  )
}

const emptyRegistration: WorkerRegistration = {
  name: '',
  idNumber: '',
  phone: '',
  bankNumber: '',
  bankBranch: '',
  bankAccount: '',
}

export function RegisterPage() {
  const email = useAuthStore(state => state.email)
  const register = useAuthStore(state => state.register)
  const [form, setForm] = useState(emptyRegistration)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const set = (key: keyof WorkerRegistration) => (event: { target: { value: string } }) =>
    setForm(current => ({ ...current, [key]: event.target.value }))

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!form.name.trim()) { setError('יש להזין שם מלא'); return }
    setBusy(true)
    setError('')
    try {
      await register(form)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <AuthCard title="הצטרפות לצוות" lede={<>נכנסתם בתור <span className="ltr">{email}</span>. מלאו את הפרטים, ומנהל יאשר אתכם.</>}>
      <form onSubmit={submit}>
        <Field label="שם מלא">
          <input value={form.name} onChange={set('name')} autoComplete="name" required autoFocus />
        </Field>
        <div className="field-row">
          <Field label="תעודת זהות">
            <input value={form.idNumber} onChange={set('idNumber')} inputMode="numeric" />
          </Field>
          <Field label="טלפון">
            <input value={form.phone} onChange={set('phone')} type="tel" autoComplete="tel" className="ltr" />
          </Field>
        </div>
        <h2 className="section-title">פרטי בנק למשכורת</h2>
        <div className="field-row field-row-3">
          <Field label="בנק">
            <input value={form.bankNumber} onChange={set('bankNumber')} inputMode="numeric" />
          </Field>
          <Field label="סניף">
            <input value={form.bankBranch} onChange={set('bankBranch')} inputMode="numeric" />
          </Field>
          <Field label="חשבון">
            <input value={form.bankAccount} onChange={set('bankAccount')} inputMode="numeric" />
          </Field>
        </div>
        {error && <p className="error">{error}</p>}
        <button type="submit" className="btn btn-primary btn-wide" disabled={busy}>שליחה</button>
      </form>
      <div className="auth-links"><SignOutLink /></div>
    </AuthCard>
  )
}

export function PendingPage() {
  const worker = useAuthStore(state => state.worker)
  const refreshWorker = useAuthStore(state => state.refreshWorker)
  const [busy, setBusy] = useState(false)

  async function refresh() {
    setBusy(true)
    await refreshWorker()
    setBusy(false)
  }

  return (
    <AuthCard title={`שלום ${worker?.name.split(' ')[0] ?? ''}`} lede="הפרטים נשלחו. מנהל צריך לאשר אתכם לפני הכניסה.">
      <button type="button" className="btn btn-primary btn-wide" onClick={refresh} disabled={busy}>בדיקה שוב</button>
      <div className="auth-links"><SignOutLink /></div>
    </AuthCard>
  )
}

export function InactivePage() {
  return (
    <AuthCard title="אין גישה" lede="החשבון הזה כבר לא פעיל. אם זו טעות, פנו למנהל.">
      <div className="auth-links"><SignOutLink /></div>
    </AuthCard>
  )
}

export function LoadingPage() {
  return <p className="loading page">טוען…</p>
}
