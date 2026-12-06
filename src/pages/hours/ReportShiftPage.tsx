import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { ShiftForm } from '../../components/ShiftForm'
import { PageHead } from '../../components/workforce'
import { canReportForOthers, isWorker, type ShiftInput } from '../../lib/workforce/types'
import { useMe } from '../../store/authStore'
import { useWorkforceStore } from '../../store/workforceStore'
import { copyShiftMessage } from './shiftMessage'

export function ReportShiftPage() {
  const me = useMe()
  const navigate = useNavigate()
  const workers = useWorkforceStore(state => state.workers)
  const addShift = useWorkforceStore(state => state.addShift)

  const reportForOptions = useMemo(() => {
    if (!canReportForOthers(me)) return undefined
    const options = workers
      .filter(worker => worker.status === 'active' && isWorker(worker.roles))
      .sort((a, b) => a.name.localeCompare(b.name, 'he'))
      .map(worker => ({ value: worker.id, label: worker.id === me.id ? `${worker.name} (אני)` : worker.name }))
    if (!options.some(option => option.value === me.id)) options.unshift({ value: me.id, label: `${me.name} (אני)` })
    return options
  }, [workers, me])

  async function submit(input: ShiftInput) {
    const activeNames = workers.filter(worker => worker.status === 'active').map(worker => worker.name)
    const owner = workers.find(worker => worker.id === input.employeeId) ?? me
    const copied = copyShiftMessage(input, owner.name, activeNames)
    await addShift(input)
    await copied
    navigate('/my-hours')
  }

  return (
    <main className="page">
      <PageHead title="דיווח שעות" lede="אחרי השליחה הדיווח מועתק, ואפשר להדביק אותו בקבוצת הוואטסאפ." />
      <div className="form-card hours-form-card">
        <ShiftForm
          employeeId={me.id}
          onSubmit={submit}
          showDutyShift={canReportForOthers(me)}
          reportForOptions={reportForOptions}
        />
      </div>
    </main>
  )
}
