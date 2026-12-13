import type { VaultSnapshot } from '../domain/types'

export type SyncCollection = 'areas' | 'habits' | 'logs' | 'tasks' | 'skips' | 'areaNotes'
export type SyncConflict = { id: string; collection: SyncCollection; label: string; local: unknown; remote: unknown; localChanges: string[]; remoteChanges: string[] }
export type SyncPlan = { conflicts: SyncConflict[]; merged: VaultSnapshot }

const identity: Record<SyncCollection, (value: any) => string> = {
  areas: (value) => value.id, habits: (value) => value.id,
  logs: (value) => `${value.habitId}:${value.date}`, tasks: (value) => value.id,
  skips: (value) => `${value.habitId}:${value.date}`, areaNotes: (value) => value.id,
}
const labelOf = (collection: SyncCollection, item: any) => collection === 'areas' ? `Area: ${item.name}` : collection === 'habits' ? `Habit: ${item.name}` : collection === 'tasks' ? `Task: ${item.title}` : collection === 'logs' ? `Log: ${item.date}` : collection === 'skips' ? `Skipped: ${item.date}` : `Area note: ${item.date}`
const same = (a: unknown, b: unknown) => JSON.stringify(a, (key, value) => key === 'updatedAt' ? undefined : value) === JSON.stringify(b, (key, value) => key === 'updatedAt' ? undefined : value)
const scheduleText = (value: any) => !value ? 'not set' : value.type === 'daily' ? 'daily' : value.type === 'none' ? 'unscheduled' : value.type === 'weekly' ? `${value.count} days per week` : `selected weekdays (${value.days?.join(', ') ?? ''})`
const valueText = (key: string, value: any): string => {
  if (value === undefined || value === null || value === '') return 'empty'
  if (key === 'schedule') return scheduleText(value)
  if (key === 'target') return value.kind === 'range' ? `${value.min}–${value.max}` : `minimum ${value.min}`
  if (key === 'completedAt') return value ? 'completed' : 'not completed'
  if (key === 'configurationHistory') return 'habit schedule/target history updated'
  if (key === 'inactivePeriods') return 'inactive dates updated'
  if (key === 'archivedAt') return value ? `archived from ${value}` : 'active'
  if (typeof value === 'object') return JSON.stringify(value)
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return String(value).slice(0, 80)
}
function changes(base: any, value: any): string[] {
  if (!base) return ['Created on this device']
  if (!value) return ['Deleted on this side']
  const keys = new Set([...Object.keys(base), ...Object.keys(value)])
  return [...keys].filter((key) => key !== 'updatedAt' && !same(base[key], value[key])).slice(0, 5).map((key) => `${key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}: ${valueText(key, base[key])} → ${valueText(key, value[key])}`)
}

export function planPeerMerge(base: VaultSnapshot | undefined, local: VaultSnapshot, remote: VaultSnapshot, choices: Record<string, 'local' | 'remote'> = {}): SyncPlan {
  const conflicts: SyncConflict[] = []
  const merged: any = { ...local, exportedAt: Date.now(), tombstones: [...local.tombstones] }
  for (const collection of Object.keys(identity) as SyncCollection[]) {
    const keyOf = identity[collection]
    const before = new Map((base?.[collection] ?? []).map((item: any) => [keyOf(item), item]))
    const here = new Map(local[collection].map((item: any) => [keyOf(item), item]))
    const there = new Map(remote[collection].map((item: any) => [keyOf(item), item]))
    const output = new Map(here)
    for (const key of new Set([...before.keys(), ...here.keys(), ...there.keys()])) {
      const b = before.get(key), l = here.get(key), r = there.get(key)
      if (same(l, r)) continue
      const localChanged = !same(l, b), remoteChanged = !same(r, b)
      if (localChanged && remoteChanged) {
        const id = `${collection}:${key}`
        const conflict: SyncConflict = { id, collection, label: labelOf(collection, l ?? r ?? b), local: l, remote: r, localChanges: changes(b, l), remoteChanges: changes(b, r) }
        conflicts.push(conflict)
        if (choices[id] === 'remote') r === undefined ? output.delete(key) : output.set(key, r)
      } else if (remoteChanged) r === undefined ? output.delete(key) : output.set(key, r)
    }
    merged[collection] = [...output.values()]
  }
  const tombstones = new Map<string, VaultSnapshot['tombstones'][number]>()
  for (const t of [...local.tombstones, ...remote.tombstones]) if (!tombstones.has(t.id) || tombstones.get(t.id)!.deletedAt < t.deletedAt) tombstones.set(t.id, t)
  merged.tombstones = [...tombstones.values()]
  return { conflicts, merged }
}
