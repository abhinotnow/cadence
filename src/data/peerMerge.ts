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

type TempoLike = {
  memories?: Array<{ id: string; last_accessed_at?: string; created_at?: string; [k: string]: unknown }>
  messages?: unknown[]
  feedback?: Array<{ action_type?: string; outcome?: string; time?: string | null; reason?: string; [k: string]: unknown }>
  workflowStage?: string
  threads?: Array<{ id: string; updatedAt?: number; [k: string]: unknown }>
  activeThreadId?: string
  [k: string]: unknown
}

export function mergeTempoState(localRaw: unknown, remoteRaw: unknown): unknown {
  if (!localRaw && !remoteRaw) return undefined
  if (!localRaw) return remoteRaw
  if (!remoteRaw) return localRaw
  const local = localRaw as TempoLike
  const remote = remoteRaw as TempoLike

  // Merge memories by ID (newer last_accessed_at / created_at wins)
  const memTime = (m: { last_accessed_at?: string; created_at?: string }) =>
    Date.parse(m.last_accessed_at ?? m.created_at ?? '') || 0
  const memories = new Map<string, NonNullable<TempoLike['memories']>[number]>()
  for (const m of [...(local.memories ?? []), ...(remote.memories ?? [])]) {
    if (!m || typeof m.id !== 'string') continue
    const prev = memories.get(m.id)
    if (!prev || memTime(m) >= memTime(prev)) memories.set(m.id, m)
  }

  // Merge chat threads by ID (newer updatedAt wins)
  const threads = new Map<string, NonNullable<TempoLike['threads']>[number]>()
  for (const t of [...(local.threads ?? []), ...(remote.threads ?? [])]) {
    if (!t || typeof t.id !== 'string') continue
    const prev = threads.get(t.id)
    if (!prev || (t.updatedAt ?? 0) >= (prev.updatedAt ?? 0)) threads.set(t.id, t)
  }
  const mergedThreads = [...threads.values()].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))

  // Union feedback entries without exact duplicates
  const seenFeedback = new Set<string>()
  const feedback: NonNullable<TempoLike['feedback']> = []
  for (const f of [...(local.feedback ?? []), ...(remote.feedback ?? [])]) {
    const key = JSON.stringify(f)
    if (!seenFeedback.has(key)) {
      seenFeedback.add(key)
      feedback.push(f)
    }
  }

  const activeThreadId =
    local.activeThreadId && threads.has(local.activeThreadId)
      ? local.activeThreadId
      : remote.activeThreadId && threads.has(remote.activeThreadId)
        ? remote.activeThreadId
        : mergedThreads[0]?.id

  return {
    ...local,
    memories: [...memories.values()],
    threads: mergedThreads,
    activeThreadId,
    feedback,
  }
}

export function planPeerMerge(base: VaultSnapshot | undefined, local: VaultSnapshot, remote: VaultSnapshot, choices: Record<string, 'local' | 'remote'> = {}): SyncPlan {
  const conflicts: SyncConflict[] = []
  // Converge both paired devices onto one deterministic vaultId so future syncs don't re-trigger first-time merge
  const unifiedVaultId = [local.vaultId, remote.vaultId].sort()[0]!
  const mergedTempo = mergeTempoState(local.tempo, remote.tempo)
  const mergedSettings = {
    ...local.settings,
    tempoEnabled: local.settings.tempoEnabled ?? remote.settings.tempoEnabled,
  }
  const merged: any = {
    ...local,
    vaultId: unifiedVaultId,
    settings: mergedSettings,
    exportedAt: Date.now(),
    tombstones: [...local.tombstones],
    ...(mergedTempo !== undefined ? { tempo: mergedTempo } : {}),
  }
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
