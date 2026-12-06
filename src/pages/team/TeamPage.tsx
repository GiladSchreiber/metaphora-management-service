import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { PageHead, RoleBadges } from '../../components/workforce'
import { formatDate } from '../../lib/format'
import { useWorkforceStore } from '../../store/workforceStore'
import type { Worker } from '../../lib/workforce/types'

function byFirstName(a: Worker, b: Worker): number {
  return (a.name.split(' ')[0] ?? '').localeCompare(b.name.split(' ')[0] ?? '', 'he') || a.name.localeCompare(b.name, 'he')
}

function WorkerTable({ workers }: { workers: Worker[] }) {
  const navigate = useNavigate()
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>שם</th>
            <th>תפקיד</th>
            <th className="num">שכר בסיס</th>
          </tr>
        </thead>
        <tbody>
          {workers.map(worker => (
            <tr key={worker.id} className="row-link" onClick={() => navigate(`/team/${worker.id}`)}>
              <td className="name-cell">{worker.name}</td>
              <td><RoleBadges roles={worker.roles} /></td>
              <td className="num">₪{worker.hourlyWage}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function TeamPage() {
  const navigate = useNavigate()
  const workers = useWorkforceStore(state => state.workers)

  const { pending, active, inactive } = useMemo(() => ({
    pending: workers.filter(worker => worker.status === 'pending').sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    active: workers.filter(worker => worker.status === 'active').sort(byFirstName),
    inactive: workers.filter(worker => worker.status === 'inactive').sort(byFirstName),
  }), [workers])

  return (
    <main className="page">
      <PageHead title="צוות" lede="עובדים חדשים נרשמים בעצמם עם המייל שלהם, ומנהל מאשר אותם כאן." />

      {pending.length > 0 && (
        <section className="team-pending">
          <h3 className="section-title">ממתינים לאישור ({pending.length})</h3>
          <ul className="list">
            {pending.map(worker => (
              <li key={worker.id}>
                <button type="button" className="card team-pending-card" onClick={() => navigate(`/team/${worker.id}`)}>
                  <span className="card-title">{worker.name}</span>
                  <span className="card-meta">
                    <span className="ltr">{worker.email}</span>
                    {worker.createdAt && <> · נרשם/ה {formatDate(worker.createdAt.slice(0, 10))}</>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {active.length === 0
        ? <p className="empty">אין עובדים פעילים עדיין.</p>
        : <WorkerTable workers={active} />}

      {inactive.length > 0 && (
        <details className="collapsible">
          <summary>הוסרו מהצוות ({inactive.length})</summary>
          <div><WorkerTable workers={inactive} /></div>
        </details>
      )}
    </main>
  )
}
