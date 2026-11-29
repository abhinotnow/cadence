import type { SupabaseClient } from '@supabase/supabase-js'
import type { Area, AreaDayNote, Habit, HabitSkip, SyncSnapshot, SyncTombstone } from '../domain/types'
import { applySyncSnapshot, loadSyncSnapshot, saveLastSyncedAt } from './database'

type VersionedSnapshot = { payload: SyncSnapshot; revision: number }

function timestamp(record: { updatedAt?: number; createdAt?: number }): number {
  return record.updatedAt ?? record.createdAt ?? 0
}

function mergeRecords<T extends { updatedAt?: number; createdAt?: number }>(local: T[], remote: T[], keyOf: (record: T) => string): T[] {
  const merged = new Map<string, T>()
  for (const record of [...remote, ...local]) {
    const key = keyOf(record)
    const current = merged.get(key)
    if (!current || timestamp(record) >= timestamp(current)) merged.set(key, record)
  }
  return [...merged.values()]
}

function mergeTombstones(local: SyncTombstone[], remote: SyncTombstone[]): SyncTombstone[] {
  const merged = new Map<string, SyncTombstone>()
  for (const tombstone of [...remote, ...local]) {
    const current = merged.get(tombstone.id)
    if (!current || tombstone.deletedAt >= current.deletedAt) merged.set(tombstone.id, tombstone)
  }
  return [...merged.values()]
}

function mergeSnapshots(local: SyncSnapshot, remote: SyncSnapshot): SyncSnapshot {
  const tombstones = mergeTombstones(local.tombstones, remote.tombstones)
  const deletedAfter = (collection: SyncTombstone['collection'], key: string) => tombstones.find((item) => item.collection === collection && item.key === key)?.deletedAt ?? -1
  const logs = mergeRecords(local.logs, remote.logs, (log) => `${log.habitId}:${log.date}`)
    .filter((log) => deletedAfter('logs', `${log.habitId}:${log.date}`) < log.updatedAt)
  const tasks = mergeRecords(local.tasks, remote.tasks, (task) => task.id)
    .filter((task) => {
      const byId = deletedAfter('tasks', task.id)
      const legacyKey = `${task.habitId}:${task.date}`
      const legacyDelete = task.title ? -1 : deletedAfter('tasks', legacyKey)
      return Math.max(byId, legacyDelete) < timestamp(task)
    })
  const skips = mergeRecords(local.skips, remote.skips, (skip) => `${skip.habitId}:${skip.date}`)
    .filter((skip) => deletedAfter('skips', `${skip.habitId}:${skip.date}`) < timestamp(skip))
  const areas = mergeRecords<Area>(local.areas, remote.areas, (area) => area.id)
  const habits = mergeRecords<Habit>(local.habits, remote.habits, (habit) => habit.id)
  const areaNotes = mergeRecords<AreaDayNote>(local.areaNotes, remote.areaNotes, (note) => note.id)
  return { areas, habits, logs, tasks, skips, areaNotes, tombstones }
}

function isSnapshot(value: unknown): value is SyncSnapshot {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<SyncSnapshot>
  return ['areas', 'habits', 'logs', 'tasks', 'areaNotes', 'tombstones'].every((key) => Array.isArray(candidate[key as keyof SyncSnapshot]))
    && (candidate.skips === undefined || Array.isArray(candidate.skips))
}

async function readCloud(client: SupabaseClient, userId: string): Promise<VersionedSnapshot | null> {
  const { data, error } = await client.from('cadence_snapshots').select('payload, revision').eq('user_id', userId).maybeSingle()
  if (error) throw error
  if (!data) return null
  if (!isSnapshot(data.payload)) throw new Error('The cloud copy is not in a format this version can read. Your local data is unchanged.')
  const payload = data.payload as SyncSnapshot & { skips?: HabitSkip[] }
  return { payload: { ...payload, skips: payload.skips ?? [] }, revision: Number(data.revision) }
}

export async function syncUserData(client: SupabaseClient, userId: string): Promise<number> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const [local, remote] = await Promise.all([loadSyncSnapshot(), readCloud(client, userId)])
    const merged = remote ? mergeSnapshots(local, remote.payload) : local
    if (!remote) {
      const { error } = await client.from('cadence_snapshots').insert({ user_id: userId, payload: merged, revision: 1 })
      if (error?.code === '23505') continue
      if (error) throw error
      await applySyncSnapshot(merged)
      await saveLastSyncedAt(Date.now())
      return 1
    }
    const nextRevision = remote.revision + 1
    const { data, error } = await client.from('cadence_snapshots')
      .update({ payload: merged, revision: nextRevision, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('revision', remote.revision)
      .select('revision')
      .maybeSingle()
    if (error) throw error
    if (!data) continue
    await applySyncSnapshot(merged)
    await saveLastSyncedAt(Date.now())
    return Number(data.revision)
  }
  throw new Error('Another device synced at the same time. Tap Sync now to try again.')
}
