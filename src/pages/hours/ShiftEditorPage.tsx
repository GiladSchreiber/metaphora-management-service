import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ShiftForm } from '../../components/ShiftForm'
import { ConfirmModal, PageHead } from '../../components/workforce'
import { defaultEntryDate } from '../../lib/workforce/dates'
import { canReportForOthers, type ShiftInput } from '../../lib/workforce/types'
import { useWorkforceStore } from '../../store/workforceStore'
import { copyShiftMessage } from './shiftMessage'

/** Admins add any entry for a worker (including fixed amounts), or edit and delete one. */
export function ShiftEditorPage() {
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const shifts = useWorkforceStore(state => state.shifts)
  const workers = useWorkforceStore(state => state.workers)
  const addShift = useWorkforceStore(state => state.addShift)
  const updateShift = useWorkforceStore(state => state.updateShift)
  const deleteShift = useWorkforceStore(state => state.deleteShift)
  const activeMonth = useWorkforceStore(state => state.activeMonth)
  const setActiveMonth = useWorkforceStore(state => state.setActiveMonth)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const shift = id ? shifts.find(item => item.id === id) : undefined
  const workerId = shift?.employeeId ?? params.get('worker') ?? ''
  const worker = workers.find(item => item.id === workerId)

  const workerName = worker?.name ?? ''

  if ((id && !shift) || !worker) {
    return (
      <main className="page">
        <PageHead title={id ? 'עריכת רשומה' : 'רשומה חדשה'} />
        <p className="empty">{id ? 'הרשומה לא נמצאה.' : 'העובד לא נמצא.'}</p>
        <button type="button" className="btn" onClick={() => navigate('/hours')}>חזרה לשעות</button>
      </main>
    )
  }

  async function submit(input: ShiftInput) {
    // Copy the same WhatsApp text a worker gets after reporting. Start before any await (iOS Safari).
    const activeNames = workers.filter(item => item.status === 'active').map(item => item.name)
    const copied = copyShiftMessage(input, workerName, activeNames)
    if (id) await updateShift(id, input)
    else await addShift(input)
    // Show the month the entry went into, so it is not hidden behind another month.
    const savedMonth = input.date.slice(0, 7)
    if (activeMonth && savedMonth !== activeMonth) setActiveMonth(savedMonth)
    await copied
    navigate(-1)
  }

  return (
    <main className="page">
      <PageHead
        title={id ? `עריכת רשומה — ${worker.name}` : `רשומה חדשה — ${worker.name}`}
        lede="אחרי השמירה הדיווח מועתק, ואפשר להדביק אותו בקבוצת הוואטסאפ."
      >
        <button type="button" className="btn btn-ghost" onClick={() => navigate(-1)}>חזרה</button>
      </PageHead>
      <div className="form-card hours-form-card">
        <ShiftForm
          key={shift?.id ?? 'new'}
          employeeId={worker.id}
          initialValues={shift ?? { type: 'global', date: defaultEntryDate(activeMonth) }}
          onSubmit={submit}
          submitLabel={id ? 'שמירת שינויים' : 'הוספת רשומה'}
          adminMode
          showDutyShift={canReportForOthers(worker)}
          isEdit={Boolean(id)}
        />
        {id && (
          <button type="button" className="btn btn-danger btn-wide" onClick={() => setConfirmDelete(true)}>מחיקת רשומה</button>
        )}
      </div>
      {confirmDelete && id && (
        <ConfirmModal
          title="למחוק את הרשומה?"
          message="אי אפשר לבטל את המחיקה."
          onConfirm={async () => {
            await deleteShift(id)
            navigate(-1)
          }}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </main>
  )
}
