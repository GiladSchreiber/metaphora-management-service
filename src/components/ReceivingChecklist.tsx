import { isChecklistLine, RECEIVED_LABELS } from '../lib/receipts'
import type { ExpenseLine, ReceivedStatus } from '../types'

const STATUSES: ReceivedStatus[] = ['ok', 'partial', 'missing']

/** Mark each delivered item as arrived, partly arrived or missing (as in the Baroque site).
 *  Shows names and quantities only, no prices. */
export function ReceivingChecklist({ lines, onChange, highlightUnset }: {
  lines: ExpenseLine[]
  onChange: (lines: ExpenseLine[]) => void
  highlightUnset?: boolean
}) {
  const allMarked = lines.every(line => !isChecklistLine(line) || line.receivedStatus)
  const update = (index: number, patch: Partial<ExpenseLine>) =>
    onChange(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)))

  return (
    <fieldset className="checklist">
      <div className="checklist-head">
        <legend>מה הגיע?</legend>
        <button
          type="button"
          className={`btn btn-ghost checklist-all${allMarked ? ' is-done' : ''}`}
          onClick={() => onChange(lines.map(line => (line.receivedStatus || !isChecklistLine(line) ? line : { ...line, receivedStatus: 'ok', receivedNote: '' })))}
        >
          ✓ סימון כל השאר כהגיע
        </button>
      </div>
      <ul>
        {lines.map((line, index) => isChecklistLine(line) && (
          <li key={index} className={`checklist-item${highlightUnset && !line.receivedStatus ? ' is-unset' : ''}`}>
            <div className="checklist-name">
              <span>{line.description}</span>
              {line.quantity != null && <span className="muted">{line.quantity}{line.unit ? ` ${line.unit}` : ''}</span>}
            </div>
            <div className="checklist-statuses" role="group" aria-label={`האם ${line.description} הגיע`}>
              {STATUSES.map(status => (
                <button
                  key={status}
                  type="button"
                  className={`checklist-status status-${status}${line.receivedStatus === status ? ' is-on' : ''}`}
                  aria-pressed={line.receivedStatus === status}
                  onClick={() => update(index, { receivedStatus: status, receivedNote: status === 'ok' ? '' : line.receivedNote ?? '' })}
                >
                  {RECEIVED_LABELS[status]}
                </button>
              ))}
            </div>
            {(line.receivedStatus === 'partial' || line.receivedStatus === 'missing') && (
              <input
                className="checklist-note"
                value={line.receivedNote ?? ''}
                onChange={event => update(index, { receivedNote: event.target.value })}
                placeholder={line.receivedStatus === 'partial' ? 'כמה הגיע? הערה…' : 'הערה (לא חובה)'}
                aria-label={`הערה על ${line.description}`}
              />
            )}
          </li>
        ))}
      </ul>
    </fieldset>
  )
}

/** Read-only mark next to an item, for admins. */
export function ReceivedMark({ line }: { line: Pick<ExpenseLine, 'receivedStatus' | 'receivedNote'> }) {
  if (!line.receivedStatus) return null
  return (
    <span className={`received-mark status-${line.receivedStatus}`} title={line.receivedNote || undefined}>
      {RECEIVED_LABELS[line.receivedStatus]}{line.receivedNote ? `: ${line.receivedNote}` : ''}
    </span>
  )
}
