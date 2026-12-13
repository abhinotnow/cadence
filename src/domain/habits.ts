import { dateFromKey, shiftDate } from './dates'
import type { Habit, HabitConfiguration } from './types'

function currentConfiguration(habit: Habit): HabitConfiguration {
  return { tracking: habit.tracking, unit: habit.unit, target: habit.target, schedule: habit.schedule }
}

export function withHabitHistory(habit: Habit): Habit {
  const configurationHistory = habit.configurationHistory?.length
    ? habit.configurationHistory
    : [{ ...currentConfiguration(habit), effectiveFrom: habit.startsOn }]
  const inactivePeriods = habit.inactivePeriods ?? (habit.archivedAt
    ? [{ from: shiftDate(habit.archivedAt.slice(0, 10), 1) }]
    : [])
  return { ...habit, configurationHistory, inactivePeriods }
}

export function configurationOnDate(habit: Habit, date: string): HabitConfiguration {
  const history = habit.configurationHistory
  if (!history?.length) return currentConfiguration(habit)
  const version = [...history].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
    .filter((item) => item.effectiveFrom <= date).at(-1)
  return version ? { tracking: version.tracking, unit: version.unit, target: version.target, schedule: version.schedule } : currentConfiguration(habit)
}

export function habitOnDate(habit: Habit, date: string): Habit {
  return { ...habit, ...configurationOnDate(habit, date) }
}

export function isHabitActiveOn(habit: Habit, date: string): boolean {
  if (date < habit.startsOn) return false
  const periods = habit.inactivePeriods
  if (periods?.length) return !periods.some((period) => date >= period.from && (!period.through || date <= period.through))
  return !habit.archivedAt || date <= habit.archivedAt.slice(0, 10)
}

export function reviseHabit(previous: Habit, proposed: Habit, effectiveDate: string): Habit {
  const old = withHabitHistory(previous)
  const nextConfig = currentConfiguration(proposed)
  const previousDayConfig = configurationOnDate(old, shiftDate(effectiveDate, -1))
  const effectiveDayConfig = configurationOnDate(old, effectiveDate)
  const changed = JSON.stringify(effectiveDayConfig) !== JSON.stringify(nextConfig)
  let configurationHistory = [...old.configurationHistory!]
  if (changed || configurationHistory.some((version) => version.effectiveFrom === effectiveDate)) {
    configurationHistory = configurationHistory.filter((version) => version.effectiveFrom < effectiveDate)
    if (JSON.stringify(previousDayConfig) !== JSON.stringify(nextConfig)) configurationHistory.push({ ...nextConfig, effectiveFrom: effectiveDate })
  }

  let inactivePeriods = [...old.inactivePeriods!]
  const wasArchived = Boolean(previous.archivedAt)
  const willBeArchived = Boolean(proposed.archivedAt)
  if (!wasArchived && willBeArchived) inactivePeriods.push({ from: shiftDate(effectiveDate, 1) })
  if (wasArchived && !willBeArchived) {
    let open = -1
    for (let index = inactivePeriods.length - 1; index >= 0; index -= 1) {
      if (!inactivePeriods[index]!.through) { open = index; break }
    }
    if (open >= 0) {
      const from = inactivePeriods[open]!.from
      if (effectiveDate < from) inactivePeriods.splice(open, 1)
      else inactivePeriods[open] = { from, through: shiftDate(effectiveDate, -1) }
    }
  }
  return { ...proposed, configurationHistory, inactivePeriods }
}

export function isValidHabitValue(habit: Habit, value: true | number | undefined): boolean {
  return habit.tracking === 'number'
    ? typeof value === 'number' && Number.isFinite(value) && value >= 0
    : value === true
}

export function isHabitScheduledOn(habit: Habit, date: string): boolean {
  if (!isHabitActiveOn(habit, date)) return false
  const schedule = configurationOnDate(habit, date).schedule
  if (schedule.type === 'daily') return true
  if (schedule.type === 'days') return schedule.days.includes(dateFromKey(date).getDay())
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
