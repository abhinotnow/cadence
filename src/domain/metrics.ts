import { dateFromKey, localDateKey, shiftDate } from './dates'
import { configurationOnDate, habitOnDate, habitTargetMet, isHabitActiveOn, isHabitScheduledOn, isValidHabitValue, weekStart } from './habits'
import type { Habit, HabitLog, TrackingTask } from './types'

export type MetricPeriod = 'week' | 'month' | 'year' | 'all'

export type MetricSummary = {
  start: string
  end: string
  logs: HabitLog[]
  expected: number | null
  loggedCount: number
  consistency: number | null
  targetCount: number | null
  targetMetCount: number | null
}

export function periodBounds(period: MetricPeriod, logs: HabitLog[], now = new Date(), dayBoundaryHour = 0, weekStartsOn = 1): { start: string; end: string } {
  const effectiveNow = new Date(now)
  if (effectiveNow.getHours() < dayBoundaryHour) effectiveNow.setDate(effectiveNow.getDate() - 1)
  const end = localDateKey(effectiveNow)
  if (period === 'week') {
    return { start: weekStart(end, weekStartsOn), end }
  }
  if (period === 'month') return { start: localDateKey(new Date(effectiveNow.getFullYear(), effectiveNow.getMonth(), 1)), end }
  if (period === 'year') return { start: localDateKey(new Date(effectiveNow.getFullYear(), 0, 1)), end }
  const firstLog = logs.map((log) => log.date).sort()[0]
  return { start: firstLog ?? end, end }
}

function expectedCount(habit: Habit, start: string, end: string, restDayWeekday?: number, weekStartsOn = 1): number | null {
  if (configurationOnDate(habit, start).schedule.type === 'none' && !habit.configurationHistory?.some((item) => item.schedule.type !== 'none' && item.effectiveFrom > start && item.effectiveFrom <= end)) return null
  let count = 0
  const first = start < habit.startsOn ? habit.startsOn : start
  for (let cursor = weekStart(first, weekStartsOn); cursor <= end; cursor = shiftDate(cursor, 7)) {
    const weekEnd = shiftDate(cursor, 6)
    const configDate = weekEnd <= end ? weekEnd : end
    const schedule = configurationOnDate(habit, configDate).schedule
    if (schedule.type === 'weekly') {
      if (weekEnd >= habit.startsOn) {
        let activeDays = 0
        for (let date = cursor < habit.startsOn ? habit.startsOn : cursor; date <= weekEnd && date <= end; date = shiftDate(date, 1)) {
          if (isHabitActiveOn(habit, date)) activeDays += 1
        }
        if (activeDays > 0) {
          count += activeDays >= 7 ? schedule.count : Math.min(schedule.count, Math.max(1, Math.round(schedule.count * activeDays / 7)))
        }
      }
      continue
    }
    for (let date = cursor < first ? first : cursor; date <= weekEnd && date <= end; date = shiftDate(date, 1)) {
      if (configurationOnDate(habit, date).schedule.type !== 'none' && isHabitScheduledOn(habit, date) && (restDayWeekday === undefined || dateFromKey(date).getDay() !== restDayWeekday)) count += 1
    }
  }
  return count
}

export function summarizeHabit(habit: Habit, allLogs: HabitLog[], period: MetricPeriod, now = new Date(), allTasks: TrackingTask[] = [], dayBoundaryHour = 0, options: { restDayWeekday?: number; weekStartsOn?: number } = {}): MetricSummary {
  const taskLogs: HabitLog[] = allTasks.filter((task) => task.habitId === habit.id && task.completedAt && isValidHabitValue(habitOnDate(habit, task.date), task.value)).map((task) => ({
    id: `task:${task.id}`, habitId: habit.id, areaId: task.areaId, date: task.date, value: task.value!, note: task.note ?? '',
    createdAt: task.completedAt!, updatedAt: task.updatedAt ?? task.completedAt!, taskTitle: task.title,
  }))
  const habitLogs = [...allLogs.filter((log) => log.habitId === habit.id && isValidHabitValue(habitOnDate(habit, log.date), log.value)), ...taskLogs]
  const bounds = periodBounds(period, habitLogs, now, dayBoundaryHour, options.weekStartsOn ?? 1)
  const logs = habitLogs.filter((log) => log.date >= bounds.start && log.date <= bounds.end)
  const dayTotals = new Map<string, number>()
  for (const log of logs) if (typeof log.value === 'number') dayTotals.set(log.date, (dayTotals.get(log.date) ?? 0) + log.value)
  const loggedDates = new Set(logs.map((log) => log.date))
  const expected = expectedCount(habit, bounds.start, bounds.end, options.restDayWeekday, options.weekStartsOn ?? 1)
  const targetLogs = [...dayTotals].map(([date, value]) => ({ date, value })).filter(({ date }) => {
    const config = configurationOnDate(habit, date)
    return config.tracking === 'number' && Boolean(config.target)
  })
  const targetMetCount = targetLogs.length
    ? targetLogs.filter((log) => habitTargetMet(habitOnDate(habit, log.date), log.value) === true).length
    : null
  return {
    ...bounds,
    logs,
    expected,
    loggedCount: loggedDates.size,
    consistency: expected === null ? null : expected === 0 ? null : Math.min(loggedDates.size, expected) / expected,
    targetCount: targetLogs.length ? targetLogs.length : null,
    targetMetCount,
  }
}

export function dateRange(start: string, end: string): string[] {
  const dates: string[] = []
  for (let cursor = start; cursor <= end; cursor = shiftDate(cursor, 1)) dates.push(cursor)
  return dates
}

export function valueLabel(habit: Habit, value: true | number): string {
  if (value === true) return 'Logged'
  const rounded = Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)))
  let unit = habit.unit
  if (unit && value === 1) {
    const singular: Record<string, string> = {
      hours: 'hour', minutes: 'minute', seconds: 'second', pages: 'page',
      sessions: 'session', reps: 'rep', steps: 'step', miles: 'mile',
      cups: 'cup', times: 'time', bottles: 'bottle',
    }
    unit = singular[unit] ?? unit
  }
  return `${rounded}${unit ? ` ${unit}` : ''}`
}

export function valueLabelOnDate(habit: Habit, date: string, value: true | number): string {
  return valueLabel(habitOnDate(habit, date), value)
}

export function monthLabel(date: string): string {
  return new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' }).format(dateFromKey(date))
}
