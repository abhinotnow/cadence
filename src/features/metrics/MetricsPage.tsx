import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { formatDate, shiftDate, todayKey } from '../../domain/dates'
import { configurationOnDate, isHabitScheduledOn, weekStart } from '../../domain/habits'
import { dateRange, summarizeHabit, valueLabelOnDate, type MetricPeriod } from '../../domain/metrics'
import type { Area, AreaColor, Habit, HabitLog, TrackingTask } from '../../domain/types'

function IconMark({ color }: { color: AreaColor }) {
  return <span className={`area-mark area-${color}`} aria-hidden="true" />
}

function CadenceMark() {
  return <svg className="cadence-mark" viewBox="0 0 23 15" aria-hidden="true" shapeRendering="crispEdges">
    <path d="M0 6h3v3H0zm4-3h3v9H4zm12 1h3v7h-3zm4 2h3v3h-3z" fill="currentColor" />
    <path d="M8 0h3v15H8zm4 2h3v11h-3z" className="mark-peak" />
  </svg>
}

export function MetricsPage({ areas, habits, logs, tasks, dayBoundaryHour, onViewDate }: { areas: Area[]; habits: Habit[]; logs: HabitLog[]; tasks: TrackingTask[]; dayBoundaryHour: number; onViewDate: (date: string) => void }) {
  const [areaId, setAreaId] = useState(areas[0]?.id ?? '')
  const [habitId, setHabitId] = useState<string | null>(null)
  const [period, setPeriod] = useState<MetricPeriod>('month')
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const weekStartsOn = 1
  const today = todayKey(dayBoundaryHour)
  const orderedAreas = [...areas].filter((area) => showArchived || !area.archivedAt).sort((a, b) => a.position - b.position)
  const activeArea = orderedAreas.find((area) => area.id === areaId) ?? orderedAreas[0]
  const areaHabits = activeArea ? habits
    .filter((habit) => habit.areaId === activeArea.id && (!habit.archivedAt || logs.some((log) => log.habitId === habit.id) || tasks.some((task) => task.habitId === habit.id)))
    .map((habit) => ({ ...habit, inactivePeriods: [...(habit.inactivePeriods ?? []), ...(activeArea.inactivePeriods ?? [])] }))
    .sort((a, b) => a.position - b.position) : []
  const activeHabit = areaHabits.find((habit) => habit.id === habitId)
  const summaryTasks = tasks.filter((task) => !logs.some((log) => log.habitId === task.habitId && log.date === task.date))
  const summaries = new Map(areaHabits.map((habit) => [habit.id, summarizeHabit(habit, logs, period, new Date(), summaryTasks, dayBoundaryHour, { weekStartsOn: 1 })]))
  const selectedSummary = activeHabit ? summaries.get(activeHabit.id) : undefined
  const selectedConfig = activeHabit && selectedSummary ? configurationOnDate(activeHabit, selectedSummary.end) : undefined
  const selectedRecords = selectedSummary ? [...selectedSummary.logs].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt) : []
  const selectedDayRecords = selectedDate ? selectedRecords.filter((record) => record.date === selectedDate) : []
  const selectedWasScheduled = activeHabit && selectedDate && configurationOnDate(activeHabit, selectedDate).schedule.type !== 'weekly' && configurationOnDate(activeHabit, selectedDate).schedule.type !== 'none'
    ? selectedDate >= activeHabit.startsOn && isHabitScheduledOn(activeHabit, selectedDate)
    : false
  const availableActivity = areaHabits.flatMap((habit) => [habit.startsOn, ...logs.filter((log) => log.habitId === habit.id).map((log) => log.date), ...tasks.filter((task) => task.habitId === habit.id).map((task) => task.date)]).filter((date) => date <= today).sort()[0]
  const historyDays = availableActivity ? Math.min(7, Math.max(1, Math.floor((new Date(`${today}T12:00:00`).getTime() - new Date(`${availableActivity}T12:00:00`).getTime()) / 86400000) + 1)) : 0
  const calendarDates = selectedSummary ? dateRange(selectedSummary.start, selectedSummary.end) : []
  const calendarLead = calendarDates.length ? (new Date(`${calendarDates[0]}T12:00:00`).getDay() - weekStartsOn + 7) % 7 : 0
  const calendarSlots: (string | null)[] = [...Array.from({ length: calendarLead }, () => null), ...calendarDates]
  const calendarWeeks = Array.from({ length: Math.ceil(calendarSlots.length / 7) }, (_, weekIndex) => Array.from({ length: 7 }, (_, dayIndex) => calendarSlots[weekIndex * 7 + dayIndex] ?? null))
  const calendarWeekdayLabels = Array.from({ length: 7 }, (_, index) => ['M', 'T', 'W', 'T', 'F', 'S', 'S'][(index + weekStartsOn + 6) % 7]!)
  const recordsByDate = new Map(selectedRecords.map((record) => [record.date, record]))
  const numericRecords = selectedRecords.filter((record): record is HabitLog & { value: number } => typeof record.value === 'number').sort((a, b) => a.date.localeCompare(b.date))
  const valueDomain = (() => {
    const values = numericRecords.map((record) => record.value)
    const low = values.length ? Math.min(...values) : 0
    const high = values.length ? Math.max(...values) : 1
    const pad = Math.max((high - low) * .12, Math.abs(high) * .05, 1)
    return { min: low - pad, max: high + pad }
  })()
  const chartStartMs = selectedSummary ? Date.parse(`${selectedSummary.start}T00:00:00Z`) : 0
  const chartEndMs = selectedSummary ? Date.parse(`${selectedSummary.end}T00:00:00Z`) : chartStartMs
  const chartDurationMs = Math.max(0, chartEndMs - chartStartMs)
  const chartX = (date: string) => chartDurationMs === 0 ? 300 : 24 + ((Date.parse(`${date}T00:00:00Z`) - chartStartMs) / chartDurationMs) * 552
  const chartY = (value: number) => 174 - (value - valueDomain.min) / (valueDomain.max - valueDomain.min) * 148
  const chartBarWidth = Math.max(3, Math.min(12, 552 / Math.max(1, chartDurationMs / 86400000 + 1) * 0.56))
  const weeklyQuotaRows = (() => {
    if (!selectedSummary || !activeHabit || activeHabit.schedule.type !== 'weekly') return []
    const first = weekStart(selectedSummary.start, weekStartsOn)
    const rows: { start: string; count: number; quota: number }[] = []
    for (let cursor = first; cursor <= selectedSummary.end; cursor = shiftDate(cursor, 7)) {
      const end = shiftDate(cursor, 6)
      const config = configurationOnDate(activeHabit, end <= selectedSummary.end ? end : selectedSummary.end)
      rows.push({ start: cursor, count: selectedRecords.filter((record) => record.date >= cursor && record.date <= end).length, quota: config.schedule.type === 'weekly' ? config.schedule.count : 0 })
    }
    return rows
  })()
  const changeArea = (nextAreaId: string) => { setAreaId(nextAreaId); setHabitId(null); setSelectedDate(null) }
  const showHabit = (nextHabitId: string) => { setHabitId(nextHabitId); setSelectedDate(null) }
  const periodLabels: Record<MetricPeriod, string> = { week: 'Week', month: 'Month', year: 'Year', all: 'All history' }

  return <>
    <header className="metrics-heading"><h1>Metrics</h1></header>
    {areas.some((area) => area.archivedAt) && <label className="archive-toggle metrics-archive-toggle"><input className="checkbox checkbox-sm" type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />Show archived areas</label>}
    {orderedAreas.length === 0 ? <div className="empty-state"><CadenceMark /><h2>No areas to review</h2><p>Add an area and a habit to start a personal history.</p></div> : <div className="metrics-layout">
      <nav className="metrics-area-nav" aria-label="Choose metrics area"><span className="label-caps">AREA</span>{orderedAreas.map((area) => <button key={area.id} className={area.id === activeArea?.id ? 'selected' : ''} aria-pressed={area.id === activeArea?.id} onClick={() => changeArea(area.id)}><IconMark color={area.color} /><span>{area.name}</span><ChevronRight size={15} /></button>)}</nav>
      <section className="metrics-workspace">
        <div className="metrics-workspace-heading"><div><h2>{activeArea?.name}</h2><p>{habitId && activeHabit ? 'One habit, one clear history.' : 'Each habit keeps its own measure and history.'}</p></div><div className="period-switch" role="group" aria-label="Metrics period">{(['week', 'month', 'year', 'all'] as const).map((value) => <button key={value} className={period === value ? 'selected' : ''} aria-pressed={period === value} onClick={() => { setPeriod(value); setSelectedDate(null) }}>{value === 'all' ? 'ALL' : value.toUpperCase()}</button>)}</div></div>
        {!activeHabit ? <>
          {historyDays > 0 && historyDays < 7 && <p className="metrics-progress">Day {historyDays} of 7, your first picture arrives soon. Early metrics are shown below.</p>}
          {areaHabits.length ? <div className="metric-habit-overview"><div className="metric-list-heading"><span>Habit</span><span>Recent measure</span><span>Period</span></div><div className="metric-habit-list">{areaHabits.map((habit) => {
            const summary = summaries.get(habit.id)!
            const record = [...summary.logs].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)[0]
            const latest = record ? valueLabelOnDate(habit, record.date, record.value) : 'No logs yet'
            const periodConfig = configurationOnDate(habit, summary.end)
            const periodResult = summary.expected === null ? `${summary.loggedCount} days logged` : summary.consistency === null ? 'No scheduled days' : `${summary.loggedCount} / ${summary.expected} days`
            const periodNote = summary.expected === null ? (record ? formatDate(record.date, { month: 'short', day: 'numeric' }) : 'Unscheduled') : summary.consistency === null ? 'No denominator' : `${Math.round(summary.consistency * 100)}% of quota`
            return <button key={habit.id} className={`metric-habit-row ${periodConfig.tracking === 'check' ? 'is-check' : ''}`} onClick={() => showHabit(habit.id)}><span className="metric-habit-name">{habit.name}<small>{periodConfig.tracking === 'number' ? periodConfig.unit || 'Numeric habit' : periodConfig.schedule.type === 'weekly' ? `${periodConfig.schedule.count}× each week` : periodConfig.schedule.type === 'none' ? 'No schedule' : 'Check-in'}</small></span><span className="metric-habit-stat">{latest}<small>{record ? formatDate(record.date, { month: 'short', day: 'numeric' }) : 'No entry in this period'}</small></span><span className="metric-habit-stat">{periodResult}<small>{periodNote}</small></span><ChevronRight size={16} /></button>
          })}</div></div> : <div className="empty-state"><CadenceMark /><h2>No habits in {activeArea?.name}</h2><p>Add a habit in Settings to create a history for this area.</p></div>}
        </> : <>
          <button className="metrics-back-button" onClick={() => { setHabitId(null); setSelectedDate(null) }}><ChevronLeft size={16} />All {activeArea?.name} habits</button>
          {selectedSummary && <div className="habit-metric-detail">
            <section className="metric-detail-summary"><div className="metric-detail-title"><div><h2>{activeHabit.name}</h2><p>{selectedConfig?.tracking === 'number' ? selectedConfig.unit || 'Numeric log' : selectedConfig?.schedule.type === 'weekly' ? `${selectedConfig.schedule.count} logs per week` : selectedConfig?.schedule.type === 'none' ? 'Recorded log history' : 'Done / not done'}</p></div><span>{periodLabels[period]} · {formatDate(selectedSummary.start, { month: 'short', day: 'numeric' })}–{formatDate(selectedSummary.end, { month: 'short', day: 'numeric' })}</span></div><div className="metric-detail-facts">
              <div><strong>{selectedSummary.loggedCount}</strong><span>days logged</span></div>
              {selectedSummary.expected !== null && <div><strong>{selectedSummary.consistency === null ? '—' : `${Math.round(selectedSummary.consistency * 100)}%`}</strong><span>{selectedConfig?.schedule.type === 'weekly' ? 'quota met' : 'scheduled days'}</span></div>}
            {selectedSummary.targetCount !== null && <div><strong>{selectedSummary.targetMetCount ?? 0} / {selectedSummary.targetCount}</strong><span>logs met target</span></div>}
            </div></section>
            {numericRecords.length > 0 || configurationOnDate(activeHabit, selectedSummary.end).tracking === 'number' ? <section className="metric-visual-section"><div className="metric-detail-section-heading"><div><h3>Values</h3><p>Units and targets follow the configuration active on each date.</p></div></div>{numericRecords.length ? <><div className="metric-chart-wrap"><svg className="habit-value-chart" viewBox="0 0 600 220" role="group" aria-label={`${activeHabit.name} values in recorded units`}>
              {[0, 1, 2].map((line) => { const y = 24 + line * 72; const value = valueDomain.max - (valueDomain.max - valueDomain.min) * line / 2; return <g key={line}><line className="metric-chart-gridline" x1="24" x2="576" y1={y} y2={y} /><text className="metric-chart-label" x="2" y={y - 4}>{Number(value.toFixed(1))}</text></g> })}
              {numericRecords.map((record) => { const x = chartX(record.date); const top = chartY(record.value); const selected = selectedDate === record.date; return <g key={record.id} className={`habit-chart-point ${selected ? 'is-selected' : ''}`} role="button" tabIndex={0} aria-label={`${formatDate(record.date)}, ${valueLabelOnDate(activeHabit, record.date, record.value)}`} onClick={() => setSelectedDate(record.date)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedDate(record.date) } }}><title>{formatDate(record.date)} · {valueLabelOnDate(activeHabit, record.date, record.value)}</title><rect className="habit-chart-hit" x={x - Math.max(8, chartBarWidth) / 2} y="22" width={Math.max(16, chartBarWidth)} height="156" /><rect className="habit-chart-bar" x={x - chartBarWidth / 2} y={top} width={chartBarWidth} height={Math.max(3, 174 - top)} /></g> })}
              <text className="metric-chart-date" x="24" y="210">{formatDate(selectedSummary.start, { month: 'short', day: 'numeric' })}</text><text className="metric-chart-date" x="576" y="210" textAnchor="end">{formatDate(selectedSummary.end, { month: 'short', day: 'numeric' })}</text>
            </svg></div><p className="metric-chart-hint">Select a point to inspect that day’s value.</p></> : <p className="metric-empty-chart">No numeric logs in this period.</p>}</section> : configurationOnDate(activeHabit, selectedSummary.end).schedule.type === 'weekly' ? <section className="metric-visual-section"><div className="metric-detail-section-heading"><div><h3>Weekly quota</h3><p>Logs count toward the weekly target; weekdays are not scored.</p></div></div><div className="weekly-quota-list">{weeklyQuotaRows.map((row) => <div className="weekly-quota-row" key={row.start}><span>Week of {formatDate(row.start, { month: 'short', day: 'numeric' })}</span><div className="quota-dots" aria-label={`${row.count} of ${row.quota} logs`}><i style={{ width: `${row.quota ? Math.min(100, row.count / row.quota * 100) : 0}%` }} /></div><strong>{row.count} / {row.quota}</strong></div>)}</div></section> : <section className="metric-visual-section"><div className="metric-detail-section-heading"><div><h3>Calendar</h3><p>Logged dates stand out; scheduled dates without a log stay outlined.</p></div></div><div className="calendar-heatmap"><div className="calendar-scroll"><div className="calendar-day-labels"><span className="calendar-month-label" />{calendarWeekdayLabels.map((label, index) => <span key={`${label}-${index}`}>{label}</span>)}</div><div className="calendar-weeks">{calendarWeeks.map((week, weekIndex) => {
              const firstDate = week.find((date): date is string => Boolean(date))
              const showMonth = firstDate && new Date(`${firstDate}T12:00:00`).getDate() <= 7
              return <div className="calendar-week" key={weekIndex}><span className="calendar-month-label">{showMonth && firstDate ? formatDate(firstDate, { month: 'short' }) : ''}</span>{week.map((date, dayIndex) => {
                if (!date) return <span key={`blank-${weekIndex}-${dayIndex}`} className="calendar-cell-spacer" aria-hidden="true" />
                const logged = recordsByDate.has(date)
                const scheduled = configurationOnDate(activeHabit, date).schedule.type !== 'none' && date >= activeHabit.startsOn && isHabitScheduledOn(activeHabit, date)
                return <button key={date} className={`calendar-cell ${logged ? 'is-logged' : scheduled ? 'is-scheduled' : ''} ${selectedDate === date ? 'is-selected' : ''}`} aria-label={`${formatDate(date)} · ${logged ? 'logged' : scheduled ? 'scheduled, not logged' : 'not scheduled'}`} title={`${formatDate(date)} · ${logged ? 'Logged' : scheduled ? 'Scheduled · no log' : 'Not scheduled'}`} onClick={() => setSelectedDate(date)} />
              })}</div>
            })}</div></div></div><div className="calendar-legend"><span><i />Logged</span><span><i className="legend-scheduled" />Scheduled, not logged</span></div></section>}
            {selectedDate && <section className="metric-selected-day"><div><strong>{formatDate(selectedDate)}</strong><p>{selectedDayRecords.length ? selectedDayRecords.map((record) => `${valueLabelOnDate(activeHabit, record.date, record.value)}${record.note ? ` · ${record.note}` : ''}`).join(' · ') : selectedWasScheduled ? 'Scheduled, not logged' : 'No log on this date'}</p></div><button className="btn btn-ghost btn-sm" onClick={() => onViewDate(selectedDate)}>OPEN IN TODAY</button></section>}
            <section className="metric-history"><div className="metric-detail-section-heading"><div><h3>Recent history</h3><p>{selectedSummary.logs.length} log days in this period</p></div></div>{selectedRecords.length ? <div className="history-list">{selectedRecords.slice(0, 12).map((record) => <button key={record.id} className="history-row" onClick={() => setSelectedDate(record.date)}><time>{formatDate(record.date, { weekday: 'short', month: 'short', day: 'numeric' })}</time><strong>{valueLabelOnDate(activeHabit, record.date, record.value)}</strong><span>{record.note || record.taskTitle || ''}</span></button>)}</div> : <p className="empty-inline">No logs for this period yet.</p>}</section>
          </div>}
        </>}
      </section>
    </div>}
  </>
}
