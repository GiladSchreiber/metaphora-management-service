import { useState } from 'react'
import { PageHead, RoleBadges } from '../components/workforce'
import { errorMessage } from '../lib/format'
import { useAuthStore, useMe } from '../store/authStore'

export function ProfilePage() {
  const me = useMe()
  const signOut = useAuthStore(state => state.signOut)
  const [error, setError] = useState('')

  async function leave() {
    try {
      await signOut()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <main className="page">
      <PageHead title={me.name} />
      <div className="form-card">
        <dl className="task-details">
          <div><dt>מייל</dt><dd className="ltr">{me.email}</dd></div>
          <div><dt>תפקידים</dt><dd><RoleBadges roles={me.roles} /></dd></div>
          {me.phone && <div><dt>טלפון</dt><dd className="ltr">{me.phone}</dd></div>}
        </dl>
        <p className="muted">לשינוי פרטים אישיים או פרטי בנק פנו למנהל.</p>
        {error && <p className="error">{error}</p>}
        <button type="button" className="btn btn-danger" onClick={leave}>התנתקות</button>
      </div>
    </main>
  )
}
