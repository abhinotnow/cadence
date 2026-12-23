import { useState } from 'react'
import { Check, Pencil, ShieldAlert, X } from 'lucide-react'
import type { PendingAction, ProposedAction } from '../../tempo/types'

function summarizeAction(action: ProposedAction): { label: string; title: string; meta: string } {
  switch (action.action_type) {
    case 'create_area':
      return { label: 'CREATE AREA', title: action.name, meta: `Color: ${action.color}` }
    case 'archive_area':
      return { label: 'ARCHIVE AREA', title: action.area_id, meta: `Effective ${action.archived_at}` }
    case 'create_habit':
      return {
        label: 'CREATE HABIT',
        title: action.name,
        meta: `${action.tracking === 'number' ? `${action.unit || 'numeric'}` : 'check-in'} · starts ${action.starts_on}`,
      }
    case 'update_habit':
      return {
        label: 'UPDATE HABIT',
        title: action.name ?? action.habit_id,
        meta: `Effective ${action.effective_from}${action.note ? ` · ${action.note}` : ''}`,
      }
    case 'archive_habit':
      return { label: 'ARCHIVE HABIT', title: action.habit_id, meta: `Effective ${action.archived_at}` }
    case 'skip_habit':
      return { label: 'SKIP HABIT', title: action.habit_id, meta: `${action.date}${action.reason ? ` · ${action.reason}` : ''}` }
    case 'create_task':
      return {
        label: 'CREATE TASK',
        title: action.title,
        meta: `${action.date}${action.time ? ` at ${action.time}` : ' · unscheduled'}`,
      }
    case 'reschedule_task':
      return {
        label: 'RESCHEDULE TASK',
        title: action.task_id,
        meta: `→ ${action.new_date}${action.new_time ? ` at ${action.new_time}` : ''}`,
      }
  }
}

const REJECT_REASONS = ['Wrong time', 'Not today', 'Not needed']

export function ProposalCard({
  item,
  onApprove,
  onReject,
}: {
  item: PendingAction
  onApprove: (action: ProposedAction, modified: boolean) => void
  onReject: (actionType: string, reason: string, time?: string | null) => void
}) {
  const [modifying, setModifying] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [draftTitle, setDraftTitle] = useState(
    item.action.action_type === 'create_task' ? item.action.title : item.action.action_type === 'create_habit' || item.action.action_type === 'create_area' ? item.action.name : '',
  )
  const [draftDate, setDraftDate] = useState(
    item.action.action_type === 'create_task' || item.action.action_type === 'skip_habit'
      ? item.action.date
      : item.action.action_type === 'reschedule_task'
        ? item.action.new_date
        : '',
  )
  const [draftTime, setDraftTime] = useState(
    item.action.action_type === 'create_task'
      ? (item.action.time ?? '')
      : item.action.action_type === 'reschedule_task'
        ? (item.action.new_time ?? '')
        : '',
  )

  const summary = summarizeAction(item.action)
  const blocked = item.status === 'validation_failed'
  const resolved = item.status === 'approved' || item.status === 'modified' || item.status === 'rejected'

  const commitModify = () => {
    const base = item.action
    if (base.action_type === 'create_task') {
      onApprove({ ...base, title: draftTitle.trim() || base.title, date: draftDate || base.date, time: draftTime.trim() || null }, true)
    } else if (base.action_type === 'reschedule_task') {
      onApprove({ ...base, new_date: draftDate || base.new_date, new_time: draftTime.trim() || null }, true)
    } else if (base.action_type === 'create_habit') {
      onApprove({ ...base, name: draftTitle.trim() || base.name }, true)
    } else if (base.action_type === 'create_area') {
      onApprove({ ...base, name: draftTitle.trim() || base.name }, true)
    } else {
      onApprove(base, true)
    }
    setModifying(false)
  }

  return (
    <article className={`tempo-proposal ${blocked ? 'is-blocked' : ''} ${resolved ? 'is-resolved' : ''}`}>
      <div className="tempo-proposal-head">
        <span className="tempo-chip">{summary.label}</span>
        {blocked && (
          <span className="tempo-chip is-danger">
            <ShieldAlert size={11} /> BLOCKED
          </span>
        )}
        {item.status === 'approved' && <span className="tempo-chip is-sage">APPROVED</span>}
        {item.status === 'modified' && <span className="tempo-chip is-accent">MODIFIED</span>}
        {item.status === 'rejected' && <span className="tempo-chip is-warn">REJECTED</span>}
      </div>

      <div>
        <div className="tempo-proposal-title">{summary.title}</div>
        <div className="tempo-proposal-meta">{summary.meta}</div>
        {item.rationale && item.rationale !== 'No rationale' && (
          <div className="tempo-proposal-meta" style={{ marginTop: 4 }}>{item.rationale}</div>
        )}
      </div>

      {blocked && item.validation_errors.length > 0 && (
        <ul className="tempo-proposal-errors">
          {item.validation_errors.map((err, idx) => (
            <li key={idx}>{err}</li>
          ))}
        </ul>
      )}

      {modifying && !resolved && !blocked && (
        <div className="tempo-modify-grid">
          {(item.action.action_type === 'create_task' || item.action.action_type === 'create_habit' || item.action.action_type === 'create_area') && (
            <label className="field">
              <span>Title</span>
              <input className="input input-sm" value={draftTitle} onChange={(e) => setDraftTitle(e.target.value)} />
            </label>
          )}
          {(item.action.action_type === 'create_task' || item.action.action_type === 'reschedule_task') && (
            <>
              <label className="field">
                <span>Date</span>
                <input className="input input-sm" type="date" value={draftDate} onChange={(e) => setDraftDate(e.target.value)} />
              </label>
              <label className="field">
                <span>Time (HH:MM)</span>
                <input className="input input-sm" placeholder="18:00" value={draftTime} onChange={(e) => setDraftTime(e.target.value)} />
              </label>
            </>
          )}
          <div className="tempo-proposal-buttons" style={{ gridColumn: '1 / -1' }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={commitModify}>
              <Check size={14} /> Apply modified
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setModifying(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {rejecting && !resolved && !blocked && (
        <div className="tempo-proposal-buttons">
          {REJECT_REASONS.map((reason) => (
            <button
              key={reason}
              type="button"
              className="btn btn-sm"
              onClick={() => {
                const t = item.action.action_type === 'create_task' ? item.action.time : item.action.action_type === 'reschedule_task' ? item.action.new_time : null
                onReject(item.action.action_type, reason, t)
                setRejecting(false)
              }}
            >
              {reason}
            </button>
          ))}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRejecting(false)}>
            Cancel
          </button>
        </div>
      )}

      {!resolved && !blocked && !modifying && !rejecting && (
        <div className="tempo-proposal-buttons">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onApprove(item.action, false)}>
            <Check size={14} /> Approve
          </button>
          {(item.action.action_type === 'create_task' || item.action.action_type === 'reschedule_task' || item.action.action_type === 'create_habit' || item.action.action_type === 'create_area') && (
            <button type="button" className="btn btn-sm" onClick={() => setModifying(true)}>
              <Pencil size={13} /> Modify
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRejecting(true)}>
            <X size={14} /> Reject
          </button>
        </div>
      )}
    </article>
  )
}
