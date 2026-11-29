import { dateFromKey, localDateKey, shiftDate } from './dates'
import { habitTargetMet, isHabitScheduledOn, isValidHabitValue, weekStart } from './habits'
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

export function periodBounds(period: MetricPeriod, logs: HabitLog[], now = new Date(), dayBoundaryHour = 4, weekStartsOn = 1): { start: string; end: string } {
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
  if (habit.schedule.type === 'none') return null
  if (habit.schedule.type === 'weekly') {
    const first = start < habit.startsOn ? habit.startsOn : start
    let cursor = weekStart(first, weekStartsOn)
    let count = 0
    while (cursor <= end) {
      if (shiftDate(cursor, 6) >= habit.startsOn && cursor <= end) count += habit.schedule.count
      cursor = shiftDate(cursor, 7)
    }
    return count
  }
  let count = 0
  for (let cursor = start < habit.startsOn ? habit.startsOn : start; cursor <= end; cursor = shiftDate(cursor, 1)) {
    if (isHabitScheduledOn(habit, cursor) && (restDayWeekday === undefined || dateFromKey(cursor).getDay() !== restDayWeekday)) count += 1
  }
  return count
}

export function summarizeHabit(habit: Habit, allLogs: HabitLog[], period: MetricPeriod, now = new Date(), allTasks: TrackingTask[] = [], dayBoundaryHour = 4, options: { restDayWeekday?: number; weekStartsOn?: number } = {}): MetricSummary {
  const taskLogs: HabitLog[] = allTasks.filter((task) => task.habitId === habit.id && task.completedAt && isValidHabitValue(habit, task.value)).map((task) => ({
    id: `task:${task.id}`, habitId: habit.id, areaId: task.areaId, date: task.date, value: task.value!, note: task.note ?? '',
    createdAt: task.completedAt!, updatedAt: task.updatedAt ?? task.completedAt!, taskTitle: task.title,
  }))
  const habitLogs = [...allLogs.filter((log) => log.habitId === habit.id && isValidHabitValue(habit, log.value)), ...taskLogs]
  const bounds = periodBounds(period, habitLogs, now, dayBoundaryHour, options.weekStartsOn ?? 1)
  const logs = habitLogs.filter((log) => log.date >= bounds.start && log.date <= bounds.end)
  const dayTotals = new Map<string, number>()
  for (const log of logs) if (typeof log.value === 'number') dayTotals.set(log.date, (dayTotals.get(log.date) ?? 0) + log.value)
  const loggedDates = new Set(logs.map((log) => log.date))
  const expected = expectedCount(habit, bounds.start, bounds.end, options.restDayWeekday, options.weekStartsOn ?? 1)
  const targetLogs = habit.tracking === 'number' && habit.target ? [...dayTotals].map(([date, value]) => ({ date, value })) : []
  const targetMetCount = habit.target && targetLogs.length
    ? targetLogs.filter((log) => habitTargetMet(habit, log.value) === true).length
    : null
  return {
    ...bounds,
    logs,
    expected,
    loggedCount: loggedDates.size,
    consistency: expected === null ? null : expected === 0 ? null : Math.min(loggedDates.size, expected) / expected,
    targetCount: habit.target ? targetLogs.length : null,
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
  return `${rounded}${habit.unit ? ` ${habit.unit}` : ''}`
}

export function monthLabel(date: string): string {
  return new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' }).format(dateFromKey(date))
}
