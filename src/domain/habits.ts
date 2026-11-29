import { dateFromKey, shiftDate } from './dates'
import type { Habit } from './types'

export function isValidHabitValue(habit: Habit, value: true | number | undefined): boolean {
  return habit.tracking === 'number'
    ? typeof value === 'number' && Number.isFinite(value) && value >= 0
    : value === true
}

export function isHabitScheduledOn(habit: Habit, date: string): boolean {
  if (date < habit.startsOn || (habit.archivedAt && date > habit.archivedAt.slice(0, 10))) return false
  if (habit.schedule.type === 'daily') return true
  if (habit.schedule.type === 'days') return habit.schedule.days.includes(dateFromKey(date).getDay())
  return false
}

export function weekStart(date: string, startsOn = 1): string {
  const weekday = dateFromKey(date).getDay()
  return shiftDate(date, -((weekday - startsOn + 7) % 7))
}

export function habitTargetMet(habit: Habit, value: true | number): boolean | null {
  if (habit.tracking !== 'number' || typeof value !== 'number' || !habit.target) return null
  if (habit.target.kind === 'minimum') return value >= habit.target.min
  return value >= habit.target.min && value <= habit.target.max
}

export function formatTarget(habit: Habit): string {
  if (!habit.target || habit.tracking !== 'number') return ''
  const unit = habit.unit ? ` ${habit.unit}` : ''
  return habit.target.kind === 'minimum'
    ? `≥ ${habit.target.min}${unit}`
    : `${habit.target.min}–${habit.target.max}${unit}`
}
