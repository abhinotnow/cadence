import type { AppData, AppSettings, Area, AreaDayNote, Habit, HabitLog, HabitSkip, SyncSnapshot, TrackingTask, VaultSnapshot } from '../domain/types'
import { shiftDate, todayKey } from '../domain/dates'

const DATABASE_NAME = 'cadence-habits'
const DATABASE_VERSION = 4
const STORES = ['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes', 'settings', 'syncTombstones', 'syncState'] as const
export const LOCAL_DATA_CHANGE_EVENT = 'cadence:local-data-change'

function notifyLocalDataChange(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(LOCAL_DATA_CHANGE_EVENT))
}

function makeId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not read local data.'))
  })
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not save local data.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The save was cancelled.'))
  })
}

let databasePromise: Promise<IDBDatabase> | undefined

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)
    request.onupgradeneeded = (event) => {
      const db = request.result
      if (!db.objectStoreNames.contains('areas')) {
        const areas = db.createObjectStore('areas', { keyPath: 'id' })
        areas.createIndex('position', 'position')
      }
      if (!db.objectStoreNames.contains('habits')) {
        const habits = db.createObjectStore('habits', { keyPath: 'id' })
        habits.createIndex('areaId', 'areaId')
      }
      if (!db.objectStoreNames.contains('logs')) {
        const logs = db.createObjectStore('logs', { keyPath: 'id' })
        logs.createIndex('date', 'date')
        logs.createIndex('areaId', 'areaId')
        logs.createIndex('habitId', 'habitId')
        logs.createIndex('habitDate', ['habitId', 'date'], { unique: true })
      }
      if (!db.objectStoreNames.contains('tasks')) {
        const tasks = db.createObjectStore('tasks', { keyPath: 'id' })
        tasks.createIndex('date', 'date')
        tasks.createIndex('habitId', 'habitId')
        tasks.createIndex('habitDate', ['habitId', 'date'])
      } else if (event.oldVersion < 4) {
        const tasks = request.transaction!.objectStore('tasks')
        if (tasks.indexNames.contains('habitDate')) tasks.deleteIndex('habitDate')
        tasks.createIndex('habitDate', ['habitId', 'date'])
      }
      if (!db.objectStoreNames.contains('habitSkips')) {
        const skips = db.createObjectStore('habitSkips', { keyPath: 'id' })
        skips.createIndex('date', 'date')
        skips.createIndex('habitId', 'habitId')
        skips.createIndex('habitDate', ['habitId', 'date'], { unique: true })
      }
      if (!db.objectStoreNames.contains('areaNotes')) {
        const notes = db.createObjectStore('areaNotes', { keyPath: 'id' })
        notes.createIndex('date', 'date')
        notes.createIndex('areaId', 'areaId')
      }
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('syncTombstones')) db.createObjectStore('syncTombstones', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('syncState')) db.createObjectStore('syncState', { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      databasePromise = undefined
      reject(request.error ?? new Error('The local database could not be opened.'))
    }
    request.onblocked = () => reject(new Error('Close another open copy of the app, then reload.'))
  })
  return databasePromise
}

async function readStore<T>(storeName: typeof STORES[number]): Promise<T[]> {
  const db = await openDatabase()
  const tx = db.transaction(storeName, 'readonly')
  return requestResult(tx.objectStore(storeName).getAll()) as Promise<T[]>
}

async function put<T>(storeName: typeof STORES[number], value: T): Promise<void> {
  const db = await openDatabase()
  const tx = db.transaction(storeName, 'readwrite')
  tx.objectStore(storeName).put(value)
  await transactionDone(tx)
}

export async function loadAppData(): Promise<AppData> {
  const [areas, habits, logs, tasks, skips, areaNotes, settingsRows] = await Promise.all([
    readStore<Area>('areas'),
    readStore<Habit>('habits'),
    readStore<HabitLog>('logs'),
    readStore<TrackingTask>('tasks'),
    readStore<HabitSkip>('habitSkips'),
    readStore<AreaDayNote>('areaNotes'),
    readStore<AppSettings>('settings'),
  ])
  let settings: AppSettings = settingsRows[0] ?? { id: 'app', theme: 'system', accent: 'orange', setupComplete: false, motion: 'calm', hapticsEnabled: true, dayBoundaryHour: 0, notificationsEnabled: false, reminders: [], todayView: 'list' }
  settings = { ...settings, motion: settings.motion ?? 'calm', hapticsEnabled: settings.hapticsEnabled ?? true, dayBoundaryHour: 0, notificationsEnabled: settings.notificationsEnabled ?? false, reminders: settings.reminders ?? [], todayView: settings.todayView ?? 'list', celebrationsEnabled: settings.celebrationsEnabled ?? true, splashScreen: settings.splashScreen ?? 'quick', noteSoundsEnabled: settings.noteSoundsEnabled ?? false, restDayEnabled: settings.restDayEnabled ?? false, restDayWeekday: settings.restDayWeekday ?? 0, weekStartsOn: settings.weekStartsOn ?? 1 }
  if (!settings.vaultId) {
    settings = { ...settings, vaultId: makeId() }
    await put('settings', settings)
  }
  if (settingsRows.length === 0) await put('settings', settings)
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) void navigator.storage.persist().catch(() => false)
  const habitById = new Map(habits.map((habit) => [habit.id, habit]))
  const normalizedTasks = tasks.map((task) => {
    if (task.title) return task
    const habit = task.habitId ? habitById.get(task.habitId) : undefined
    const matchingLog = logs.find((log) => log.habitId === task.habitId && log.date === task.date)
    const migrated = {
      ...task,
      title: habit?.name ?? 'Task',
      ...(matchingLog ? { completedAt: task.completedAt ?? matchingLog.updatedAt, ...(habit?.tracking === 'check' ? { value: true as const } : {}) } : {}),
    }
    return migrated
  })
  await Promise.all(normalizedTasks.filter((_, index) => !tasks[index].title).map((task) => put('tasks', task)))
  return {
    areas: areas.sort((a, b) => a.position - b.position),
    habits: habits.sort((a, b) => a.areaId.localeCompare(b.areaId) || a.position - b.position),
    logs: logs.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt),
    tasks: normalizedTasks.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt),
    skips: skips.sort((a, b) => a.date.localeCompare(b.date)),
    areaNotes,
    settings,
  }
}

export async function saveArea(area: Area): Promise<void> { await put('areas', { ...area, updatedAt: Date.now() }); notifyLocalDataChange() }
export async function saveHabit(habit: Habit): Promise<void> { await put('habits', { ...habit, updatedAt: Date.now() }); notifyLocalDataChange() }
export async function saveLog(log: HabitLog): Promise<void> {
  const saved = { ...log, updatedAt: Math.max(log.updatedAt, Date.now() + 2) }
  const db = await openDatabase()
  const tx = db.transaction(['logs', 'syncTombstones'], 'readwrite')
  tx.objectStore('logs').put(saved)
  tx.objectStore('syncTombstones').delete(`logs:${log.habitId}:${log.date}`)
  await transactionDone(tx)
  notifyLocalDataChange()
}
export async function saveTask(task: TrackingTask): Promise<void> {
  const saved = { ...task, updatedAt: Math.max(task.updatedAt ?? task.createdAt, Date.now() + 2) }
  const db = await openDatabase()
  const tx = db.transaction(['tasks', 'syncTombstones'], 'readwrite')
  tx.objectStore('tasks').put(saved)
  tx.objectStore('syncTombstones').delete(`tasks:${task.id}`)
  await transactionDone(tx)
  notifyLocalDataChange()
}
export async function saveHabitSkip(skip: HabitSkip): Promise<void> {
  const saved = { ...skip, updatedAt: Math.max(skip.updatedAt, Date.now() + 2) }
  const db = await openDatabase()
  const tx = db.transaction(['habitSkips', 'syncTombstones'], 'readwrite')
  tx.objectStore('habitSkips').put(saved)
  tx.objectStore('syncTombstones').delete(`skips:${skip.habitId}:${skip.date}`)
  await transactionDone(tx)
  notifyLocalDataChange()
}
export async function saveAreaNote(note: AreaDayNote): Promise<void> { await put('areaNotes', { ...note, updatedAt: Date.now() }); notifyLocalDataChange() }
export async function saveSettings(settings: AppSettings): Promise<void> { await put('settings', settings); notifyLocalDataChange() }
export async function resetLocalVault(): Promise<void> {
  const db = await openDatabase()
  const tx = db.transaction([...STORES], 'readwrite')
  for (const storeName of STORES) tx.objectStore(storeName).clear()
  await transactionDone(tx)
  notifyLocalDataChange()
}
export async function deleteLog(id: string): Promise<void> {
  const db = await openDatabase()
  const tx = db.transaction(['logs', 'syncTombstones'], 'readwrite')
  const store = tx.objectStore('logs')
  const request = store.get(id)
  request.onsuccess = () => {
    const log = request.result as HabitLog | undefined
    store.delete(id)
    if (log) tx.objectStore('syncTombstones').put({ id: `logs:${log.habitId}:${log.date}`, collection: 'logs', key: `${log.habitId}:${log.date}`, deletedAt: Date.now() + 1 })
  }
  await transactionDone(tx)
  notifyLocalDataChange()
}
export async function deleteTask(id: string): Promise<void> {
  const db = await openDatabase()
  const tx = db.transaction(['tasks', 'syncTombstones'], 'readwrite')
  const store = tx.objectStore('tasks')
  const request = store.get(id)
  request.onsuccess = () => {
    const task = request.result as TrackingTask | undefined
    store.delete(id)
    if (task) tx.objectStore('syncTombstones').put({ id: `tasks:${task.id}`, collection: 'tasks', key: task.id, deletedAt: Date.now() + 1 })
  }
  await transactionDone(tx)
  notifyLocalDataChange()
}

export async function deleteHabitSkip(id: string): Promise<void> {
  const db = await openDatabase()
  const tx = db.transaction(['habitSkips', 'syncTombstones'], 'readwrite')
  const store = tx.objectStore('habitSkips')
  const request = store.get(id)
  request.onsuccess = () => {
    const skip = request.result as HabitSkip | undefined
    store.delete(id)
    if (skip) tx.objectStore('syncTombstones').put({ id: `skips:${skip.habitId}:${skip.date}`, collection: 'skips', key: `${skip.habitId}:${skip.date}`, deletedAt: Date.now() + 1 })
  }
  await transactionDone(tx)
  notifyLocalDataChange()
}

export async function loadSyncSnapshot(): Promise<SyncSnapshot> {
  const [areas, habits, logs, tasks, skips, areaNotes, tombstones] = await Promise.all([
    readStore<Area>('areas'), readStore<Habit>('habits'), readStore<HabitLog>('logs'),
    readStore<TrackingTask>('tasks'), readStore<HabitSkip>('habitSkips'), readStore<AreaDayNote>('areaNotes'), readStore<SyncSnapshot['tombstones'][number]>('syncTombstones'),
  ])
  return { areas, habits, logs, tasks, skips, areaNotes, tombstones }
}

export async function loadVaultSnapshot(): Promise<VaultSnapshot> {
  const data = await loadAppData()
  const tombstones = await readStore<SyncSnapshot['tombstones'][number]>('syncTombstones')
  return { vaultId: data.settings.vaultId!, exportedAt: Date.now(), settings: { theme: data.settings.theme, accent: data.settings.accent, stylePack: data.settings.stylePack, setupComplete: data.settings.setupComplete, motion: data.settings.motion, hapticsEnabled: data.settings.hapticsEnabled, dayBoundaryHour: data.settings.dayBoundaryHour, notificationsEnabled: data.settings.notificationsEnabled, reminders: data.settings.reminders, todayView: data.settings.todayView, demoMode: data.settings.demoMode, celebrationsEnabled: data.settings.celebrationsEnabled, splashScreen: data.settings.splashScreen, noteSoundsEnabled: data.settings.noteSoundsEnabled, restDayEnabled: data.settings.restDayEnabled, restDayWeekday: data.settings.restDayWeekday, weekStartsOn: data.settings.weekStartsOn }, areas: data.areas, habits: data.habits, logs: data.logs, tasks: data.tasks, skips: data.skips, areaNotes: data.areaNotes, tombstones }
}

type VaultChoice = Record<string, 'local' | 'incoming'>

export async function applyVaultSnapshot(snapshot: VaultSnapshot, choices: VaultChoice = {}, replace = false): Promise<void> {
  const current = await loadVaultSnapshot()
  if (!replace && snapshot.vaultId !== current.vaultId) throw new Error('This file belongs to a different vault. Choose Replace this vault to continue.')
  const merge = <T,>(collection: string, local: T[], incoming: T[], keyOf: (item: T) => string): T[] => {
    if (replace) return incoming
    const records = new Map(local.map((item) => [keyOf(item), item]))
    for (const item of incoming) {
      const key = keyOf(item)
      if (!records.has(key) || choices[`${collection}:${key}`] === 'incoming') records.set(key, item)
    }
    return [...records.values()]
  }
  const areas = merge('areas', current.areas, snapshot.areas, (item) => item.id)
  const habits = merge('habits', current.habits, snapshot.habits, (item) => item.id)
  const logs = merge('logs', current.logs, snapshot.logs, (item) => `${item.habitId}:${item.date}`)
  const tasks = merge('tasks', current.tasks, snapshot.tasks, (item) => item.id)
  const skips = merge('skips', current.skips, snapshot.skips, (item) => `${item.habitId}:${item.date}`)
  const areaNotes = merge('areaNotes', current.areaNotes, snapshot.areaNotes, (item) => item.id)
  const tombstonesById = new Map<string, SyncSnapshot['tombstones'][number]>()
  for (const item of replace ? snapshot.tombstones : [...current.tombstones, ...snapshot.tombstones]) {
    const previous = tombstonesById.get(item.id)
    if (!previous || item.deletedAt > previous.deletedAt) tombstonesById.set(item.id, item)
  }
  const tombstones = [...tombstonesById.values()]
  const deletedAfter = (collection: string, key: string) => tombstones.find((item) => item.collection === collection && item.key === key)?.deletedAt ?? -1
  const liveLogs = logs.filter((item) => deletedAfter('logs', `${item.habitId}:${item.date}`) < item.updatedAt)
  const liveTasks = tasks.filter((item) => deletedAfter('tasks', item.id) < (item.updatedAt ?? item.createdAt))
  const liveSkips = skips.filter((item) => deletedAfter('skips', `${item.habitId}:${item.date}`) < item.updatedAt)
  const settings = (await readStore<AppSettings>('settings'))[0] ?? { id: 'app' as const, theme: 'system' as const, accent: 'orange' as const, setupComplete: false }
  const db = await openDatabase()
  const tx = db.transaction(['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes', 'syncTombstones', 'syncState', 'settings'], 'readwrite')
  const stores = ['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes', 'syncTombstones'] as const
  if (replace) {
    for (const name of stores) tx.objectStore(name).clear()
    tx.objectStore('syncState').clear()
  }
  for (const item of areas) tx.objectStore('areas').put(item)
  for (const item of habits) tx.objectStore('habits').put(item)
  for (const item of liveLogs) tx.objectStore('logs').put(item)
  for (const item of liveTasks) tx.objectStore('tasks').put(item)
  for (const item of liveSkips) tx.objectStore('habitSkips').put(item)
  for (const item of areaNotes) tx.objectStore('areaNotes').put(item)
  for (const item of tombstones) tx.objectStore('syncTombstones').put(item)
  tx.objectStore('settings').put({ ...settings, ...(replace ? snapshot.settings : {}), motion: replace ? snapshot.settings.motion ?? 'calm' : settings.motion, hapticsEnabled: replace ? snapshot.settings.hapticsEnabled ?? true : settings.hapticsEnabled, dayBoundaryHour: 0, notificationsEnabled: replace ? snapshot.settings.notificationsEnabled ?? false : settings.notificationsEnabled, reminders: replace ? snapshot.settings.reminders ?? [] : settings.reminders, todayView: replace ? snapshot.settings.todayView ?? 'list' : settings.todayView, celebrationsEnabled: replace ? snapshot.settings.celebrationsEnabled ?? true : settings.celebrationsEnabled, splashScreen: replace ? snapshot.settings.splashScreen ?? 'quick' : settings.splashScreen, noteSoundsEnabled: replace ? snapshot.settings.noteSoundsEnabled ?? false : settings.noteSoundsEnabled, restDayEnabled: replace ? snapshot.settings.restDayEnabled ?? false : settings.restDayEnabled, restDayWeekday: replace ? snapshot.settings.restDayWeekday ?? 0 : settings.restDayWeekday, weekStartsOn: replace ? snapshot.settings.weekStartsOn ?? 1 : settings.weekStartsOn, demoMode: replace ? snapshot.settings.demoMode ?? false : settings.demoMode, vaultId: snapshot.vaultId, setupComplete: replace ? snapshot.settings.setupComplete : settings.setupComplete || areas.length > 0 || habits.length > 0 })
  await transactionDone(tx)
  notifyLocalDataChange()
}

export async function applySyncSnapshot(snapshot: SyncSnapshot): Promise<void> {
  const settings = (await readStore<AppSettings>('settings'))[0] ?? { id: 'app', theme: 'system', accent: 'orange', setupComplete: false, motion: 'calm', hapticsEnabled: true, dayBoundaryHour: 0, notificationsEnabled: false, reminders: [] }
  const nextSettings = { ...settings, setupComplete: settings.setupComplete || snapshot.areas.length > 0 || snapshot.habits.length > 0 }
  const db = await openDatabase()
  const tx = db.transaction(['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes', 'syncTombstones', 'syncState', 'settings'], 'readwrite')
  const stores = ['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes', 'syncTombstones'] as const
  for (const name of stores) tx.objectStore(name).clear()
  for (const area of snapshot.areas) tx.objectStore('areas').put(area)
  for (const habit of snapshot.habits) tx.objectStore('habits').put(habit)
  for (const log of snapshot.logs) tx.objectStore('logs').put(log)
  for (const task of snapshot.tasks) tx.objectStore('tasks').put(task)
  for (const skip of snapshot.skips) tx.objectStore('habitSkips').put(skip)
  for (const note of snapshot.areaNotes) tx.objectStore('areaNotes').put(note)
  for (const tombstone of snapshot.tombstones) tx.objectStore('syncTombstones').put(tombstone)
  tx.objectStore('settings').put(nextSettings)
  await transactionDone(tx)
}

export async function getLastSyncedAt(): Promise<number | null> {
  const rows = await readStore<{ id: 'sync'; lastSyncedAt: number }>('syncState')
  return rows[0]?.lastSyncedAt ?? null
}

export async function saveLastSyncedAt(lastSyncedAt: number): Promise<void> { await put('syncState', { id: 'sync', lastSyncedAt }) }

export async function createStarterAreas(names: string[]): Promise<void> {
  const colors = ['blue', 'sage', 'sand', 'rose', 'violet', 'teal'] as const
  const areas: Area[] = names.map((name, position) => ({ id: makeId(), name: name.trim(), color: colors[position % colors.length], position }))
  await completeSetup(areas, [])
}

export async function completeSetup(areas: Area[], habits: Habit[]): Promise<void> {
  const previousSettings = (await readStore<AppSettings>('settings'))[0]
  const settings: AppSettings = { ...previousSettings, id: 'app', theme: previousSettings?.theme ?? 'light', accent: previousSettings?.accent ?? 'orange', setupComplete: true, motion: previousSettings?.motion ?? 'calm', hapticsEnabled: previousSettings?.hapticsEnabled ?? true, dayBoundaryHour: 0, notificationsEnabled: previousSettings?.notificationsEnabled ?? false, reminders: previousSettings?.reminders ?? [], todayView: previousSettings?.todayView ?? 'list', demoMode: false, vaultId: previousSettings?.vaultId ?? makeId() }
  const db = await openDatabase()
  const tx = db.transaction(['areas', 'habits', 'settings'], 'readwrite')
  for (const area of areas) tx.objectStore('areas').put({ ...area, updatedAt: Date.now() })
  for (const habit of habits) tx.objectStore('habits').put({ ...habit, updatedAt: Date.now() })
  tx.objectStore('settings').put(settings)
  await transactionDone(tx)
}

export async function startDemoData(): Promise<void> {
  const db = await openDatabase()
  const tx = db.transaction(['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes', 'settings'], 'readwrite')
  const names = ['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes'] as const
  const counts = await Promise.all(names.map((name) => requestResult(tx.objectStore(name).count())))
  if (counts.some((count) => count > 0)) { tx.abort(); throw new Error('Sample data can only start in an empty vault. Your existing records were left unchanged.') }
  const fitnessId = makeId(); const learningId = makeId()
  const mobilityId = makeId(); const readingId = makeId()
  const today = todayKey()
  const areas: Area[] = [{ id: fitnessId, name: 'Fitness', color: 'sage', position: 0 }, { id: learningId, name: 'Learning', color: 'blue', position: 1 }]
  const habits: Habit[] = [
    { id: mobilityId, areaId: fitnessId, name: 'Mobility', tracking: 'check', unit: '', target: null, schedule: { type: 'daily' }, startsOn: shiftDate(today, -27), note: '', position: 0 },
    { id: readingId, areaId: learningId, name: 'Read', tracking: 'number', unit: 'pages', target: { kind: 'minimum', min: 10 }, schedule: { type: 'weekly', count: 4 }, startsOn: shiftDate(today, -27), note: '', position: 0 },
  ]
  for (const area of areas) tx.objectStore('areas').put(area)
  for (const habit of habits) tx.objectStore('habits').put(habit)
  for (let daysAgo = 1; daysAgo <= 21; daysAgo += 2) {
    const date = shiftDate(today, -daysAgo)
    const now = Date.now()
    tx.objectStore('logs').put({ id: makeId(), habitId: mobilityId, areaId: fitnessId, date, value: true, note: '', createdAt: now, updatedAt: now } satisfies HabitLog)
    if (daysAgo % 3 !== 0) tx.objectStore('logs').put({ id: makeId(), habitId: readingId, areaId: learningId, date, value: 8 + daysAgo % 15, note: '', createdAt: now, updatedAt: now } satisfies HabitLog)
  }
  const now = Date.now()
  tx.objectStore('tasks').put({ id: makeId(), areaId: fitnessId, habitId: mobilityId, date: today, title: 'Morning mobility', completedAt: now, value: true, createdAt: now, updatedAt: now } satisfies TrackingTask)
  tx.objectStore('tasks').put({ id: makeId(), areaId: learningId, date: today, title: 'Pick a book for this week', createdAt: now, updatedAt: now } satisfies TrackingTask)
  const previous = await requestResult(tx.objectStore('settings').get('app')) as AppSettings | undefined
  tx.objectStore('settings').put({ ...previous, id: 'app', theme: previous?.theme ?? 'light', accent: previous?.accent ?? 'orange', setupComplete: true, motion: previous?.motion ?? 'calm', hapticsEnabled: previous?.hapticsEnabled ?? true, dayBoundaryHour: 0, notificationsEnabled: false, reminders: [], todayView: previous?.todayView ?? 'list', demoMode: true, vaultId: previous?.vaultId ?? makeId() } satisfies AppSettings)
  await transactionDone(tx)
  notifyLocalDataChange()
}

export async function exitDemoMode(): Promise<void> {
  const db = await openDatabase()
  const names = ['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes', 'syncTombstones', 'syncState', 'settings'] as const
  const tx = db.transaction([...names], 'readwrite')
  const settings = await requestResult(tx.objectStore('settings').get('app')) as AppSettings | undefined
  if (!settings?.demoMode) { tx.abort(); throw new Error('This vault is not in demo mode.') }
  for (const name of names.slice(0, -1)) tx.objectStore(name).clear()
  tx.objectStore('settings').put({ ...settings, setupComplete: false, demoMode: false, notificationsEnabled: false, reminders: [], vaultId: makeId() })
  await transactionDone(tx)
  notifyLocalDataChange()
}

export function newId(): string { return makeId() }
