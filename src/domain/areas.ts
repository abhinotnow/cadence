import type { AreaColor } from './types'
import { shiftDate } from './dates'
import type { Area, HabitInactivePeriod } from './types'

export const AREA_COLORS: AreaColor[] = ['blue', 'sage', 'sand', 'rose', 'violet', 'teal']

export function withAreaHistory(area: Area): Area {
  return { ...area, inactivePeriods: area.inactivePeriods ?? (area.archivedAt ? [{ from: shiftDate(area.archivedAt.slice(0, 10), 1) }] : []) }
}

export function isAreaActiveOn(area: Area, date: string): boolean {
  if (area.inactivePeriods?.length) return !area.inactivePeriods.some((period) => date >= period.from && (!period.through || date <= period.through))
  return !area.archivedAt || date <= area.archivedAt.slice(0, 10)
}

export function reviseArea(previous: Area, proposed: Area, effectiveDate: string): Area {
  const old = withAreaHistory(previous)
  let inactivePeriods: HabitInactivePeriod[] = [...old.inactivePeriods!]
  if (!previous.archivedAt && proposed.archivedAt) inactivePeriods.push({ from: shiftDate(effectiveDate, 1) })
  if (previous.archivedAt && !proposed.archivedAt) {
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
  return { ...proposed, inactivePeriods }
}
