import { useState, type FormEvent } from 'react'
import { newId } from '../data/database'
import { todayKey } from '../domain/dates'
import type { Habit, HabitSchedule, HabitTarget } from '../domain/types'

const COMMON_UNITS = ['L', 'mL', 'cups', 'oz', 'hours', 'minutes', 'seconds', 'pages', 'sessions', 'reps', 'steps', 'km', 'miles', 'kg', 'lb', 'times']

export function HabitEditor({ areaId, position, initial, startsOn, lockTracking = false, onSave, onCancel, submitLabel = 'Save habit' }: { areaId: string; position: number; initial?: Habit; startsOn?: string; lockTracking?: boolean; onSave: (habit: Habit) => void; onCancel: () => void; submitLabel?: string }) {
  const [name, setName] = useState(initial?.name ?? '')
  const [tracking, setTracking] = useState<Habit['tracking']>(initial?.tracking ?? 'check')
  const [unitChoice, setUnitChoice] = useState(initial?.unit && COMMON_UNITS.includes(initial.unit) ? initial.unit : initial?.unit ? 'custom' : 'L')
  const [customUnit, setCustomUnit] = useState(initial?.unit && !COMMON_UNITS.includes(initial.unit) ? initial.unit : '')
  const [scheduleType, setScheduleType] = useState<HabitSchedule['type']>(initial?.schedule.type ?? 'none')
  const [days, setDays] = useState<number[]>(initial?.schedule.type === 'days' ? initial.schedule.days : [])
  const [weeklyCount, setWeeklyCount] = useState(initial?.schedule.type === 'weekly' ? String(initial.schedule.count) : '3')
  const [targetKind, setTargetKind] = useState<'none' | HabitTarget['kind']>(initial?.target?.kind ?? 'none')
  const [targetMin, setTargetMin] = useState(initial?.target ? String(initial.target.min) : '')
  const [targetMax, setTargetMax] = useState(initial?.target?.kind === 'range' ? String(initial.target.max) : '')
  const [note, setNote] = useState(initial?.note ?? '')

  const save = (event: FormEvent) => {
    event.preventDefault()
    const schedule: HabitSchedule = scheduleType === 'days' ? { type: 'days', days } : scheduleType === 'weekly' ? { type: 'weekly', count: Math.min(7, Math.max(1, Number(weeklyCount) || 1)) } : { type: scheduleType }
    let target: HabitTarget | null = null
    if (tracking === 'number' && targetKind === 'minimum' && targetMin !== '') target = { kind: 'minimum', min: Number(targetMin) }
    if (tracking === 'number' && targetKind === 'range' && targetMin !== '' && targetMax !== '') target = { kind: 'range', min: Number(targetMin), max: Number(targetMax) }
    onSave({ id: initial?.id ?? newId(), areaId, name: name.trim(), tracking, unit: tracking === 'number' ? (unitChoice === 'custom' ? customUnit.trim() : unitChoice) : '', target, schedule, startsOn: initial?.startsOn ?? startsOn ?? todayKey(), note: note.trim(), position, archivedAt: initial?.archivedAt })
  }

  const dayNames = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
  return <form className="habit-editor" onSubmit={save}>
    <label className="field"><span>Habit name</span><input className="input input-sm" value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Mobility" enterKeyHint="next" required /></label>
    <div className="field-grid"><label className="field"><span>Track as</span><select className="select select-sm" value={tracking} disabled={lockTracking} onChange={(event) => setTracking(event.target.value as Habit['tracking'])}><option value="check">Done / not done</option><option value="number">Number with a unit</option></select></label>{tracking === 'number' && <label className="field"><span>Unit</span><select className="select select-sm" value={unitChoice} onChange={(event) => setUnitChoice(event.target.value)} disabled={lockTracking}><optgroup label="Volume">{['L', 'mL', 'cups', 'oz'].map((unit) => <option key={unit} value={unit}>{unit}</option>)}</optgroup><optgroup label="Time">{['hours', 'minutes', 'seconds'].map((unit) => <option key={unit} value={unit}>{unit}</option>)}</optgroup><optgroup label="Count">{['pages', 'sessions', 'reps', 'steps', 'times'].map((unit) => <option key={unit} value={unit}>{unit}</option>)}</optgroup><optgroup label="Distance">{['km', 'miles'].map((unit) => <option key={unit} value={unit}>{unit}</option>)}</optgroup><optgroup label="Weight">{['kg', 'lb'].map((unit) => <option key={unit} value={unit}>{unit}</option>)}</optgroup><option value="custom">Custom unit…</option></select></label>}</div>
    {tracking === 'number' && unitChoice === 'custom' && <label className="field"><span>Custom unit</span><input className="input input-sm" value={customUnit} onChange={(event) => setCustomUnit(event.target.value)} placeholder="e.g. bottles" required disabled={lockTracking} /></label>}
    {lockTracking && <small className="field-hint">Measurement is fixed once a habit has history. Create a new habit to track a different measure.</small>}
    {initial && <small className="field-hint">Schedule and target changes apply from today — past days keep their previous goal.</small>}
    <label className="field"><span>Schedule</span><select className="select select-sm" value={scheduleType} onChange={(event) => setScheduleType(event.target.value as HabitSchedule['type'])}><option value="none">No schedule</option><option value="daily">Every day</option><option value="days">Selected days</option><option value="weekly">Times per week</option></select></label>
    {scheduleType === 'days' && <div className="weekday-picker" role="group" aria-label="Choose weekdays">{dayNames.map((day, index) => <button type="button" key={`${day}-${index}`} className={days.includes(index) ? 'selected' : ''} aria-pressed={days.includes(index)} onClick={() => setDays((items) => items.includes(index) ? items.filter((item) => item !== index) : [...items, index])}>{day}</button>)}</div>}
    {scheduleType === 'days' && days.length === 0 && <small className="field-hint">Choose at least one day.</small>}
    {scheduleType === 'weekly' && <label className="field"><span>Times per week</span><input className="input input-sm short-number" type="number" min="1" max="7" value={weeklyCount} onChange={(event) => setWeeklyCount(event.target.value)} /></label>}
    {tracking === 'number' && <>
      <label className="field"><span>Target <small>optional</small></span><select className="select select-sm" value={targetKind} onChange={(event) => setTargetKind(event.target.value as typeof targetKind)}><option value="none">No target</option><option value="minimum">At least</option><option value="range">Within a range</option></select></label>
      {targetKind !== 'none' && <div className="target-fields"><label className="field"><span>{targetKind === 'minimum' ? 'Minimum' : 'From'}</span><input className="input input-sm" type="number" min="0" step="any" value={targetMin} onChange={(event) => setTargetMin(event.target.value)} required /></label>{targetKind === 'range' && <label className="field"><span>To</span><input className="input input-sm" type="number" min="0" step="any" value={targetMax} onChange={(event) => setTargetMax(event.target.value)} required /></label>}</div>}
    </>}
    <label className="field"><span>Note <small>optional</small></span><textarea className="textarea textarea-sm" rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder="A reminder about this habit" /></label>
    <div className="form-actions"><button className="btn btn-primary btn-sm" type="submit" disabled={!name.trim() || (tracking === 'number' && unitChoice === 'custom' && !customUnit.trim()) || (scheduleType === 'days' && days.length === 0) || (targetKind === 'range' && targetMax !== '' && targetMin !== '' && Number(targetMax) < Number(targetMin))}>{submitLabel}</button><button className="btn btn-ghost btn-sm" type="button" onClick={onCancel}>Cancel</button></div>
  </form>
}
