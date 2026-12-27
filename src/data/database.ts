import type { AppData, AppSettings, Area, AreaDayNote, Habit, HabitLog, HabitSkip, SyncTombstone, TrackingTask, VaultSnapshot } from '../domain/types'
import { shiftDate, todayKey } from '../domain/dates'
import { weekStart, withHabitHistory } from '../domain/habits'
import { withAreaHistory } from '../domain/areas'

const DATABASE_NAME = 'cadence-habits'
const DATABASE_VERSION = 9
const STORES = ['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes', 'settings', 'syncTombstones', 'liveVault', 'syncState'] as const
export const LOCAL_DATA_CHANGE_EVENT = 'cadence:local-data-change'
export const LIVE_VAULT_LOCKED = 'This local vault is locked. Enter its passphrase to unlock it.'

type LiveVaultEnvelope = { id: 'live'; format: 'cadence-live-vault'; version: 1; salt: string; iv: string; iterations: number; ciphertext: string }
export type PeerSyncState = { deviceId: string; peers: { id: string; name: string; token: string; relayUrl?: string; initiator?: boolean; baseline?: VaultSnapshot }[] }
type LiveVaultCache = { data: AppData; tombstones: SyncTombstone[]; syncState?: PeerSyncState; tempo?: unknown }
let liveVaultKey: CryptoKey | null = null
let liveVaultCache: LiveVaultCache | null = null
let liveVaultSalt: Uint8Array | null = null
const liveVaultChannel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('cadence-live-vault')
if (liveVaultChannel) liveVaultChannel.onmessage = (event) => {
  liveVaultKey = null; liveVaultSalt = null; liveVaultCache = null
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(event.data === 'disabled' ? 'cadence:live-vault-disabled' : 'cadence:live-vault-locked'))
}
const LIVE_KDF_ITERATIONS = 310_000

function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  return btoa(binary)
}

function decodeBase64(value: string): Uint8Array { return Uint8Array.from(atob(value), (character) => character.charCodeAt(0)) }

async function deriveLiveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: LIVE_KDF_ITERATIONS }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

async function encryptLiveCache(cache: LiveVaultCache, key: CryptoKey, salt: Uint8Array): Promise<LiveVaultEnvelope> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(cache)))
  return { id: 'live', format: 'cadence-live-vault', version: 1, salt: encodeBase64(salt), iv: encodeBase64(iv), iterations: LIVE_KDF_ITERATIONS, ciphertext: encodeBase64(new Uint8Array(ciphertext)) }
}

async function readLiveEnvelope(): Promise<LiveVaultEnvelope | undefined> {
  const db = await openDatabase()
  const tx = db.transaction('liveVault', 'readonly')
  return requestResult(tx.objectStore('liveVault').get('live')) as Promise<LiveVaultEnvelope | undefined>
}

async function persistLiveCache(cache: LiveVaultCache): Promise<void> {
  if (!liveVaultKey || !liveVaultSalt) throw new Error(LIVE_VAULT_LOCKED)
  const envelope = await encryptLiveCache(cache, liveVaultKey, liveVaultSalt)
  const db = await openDatabase()
  const tx = writeTransaction(db, 'liveVault')
  tx.objectStore('liveVault').put(envelope)
  await transactionDone(tx)
  liveVaultCache = cache
}

async function updateLiveCache(update: (cache: LiveVaultCache) => LiveVaultCache): Promise<boolean> {
  if (!liveVaultCache) {
    if (await readLiveEnvelope()) throw new Error(LIVE_VAULT_LOCKED)
    return false
  }
  const next = update(JSON.parse(JSON.stringify(liveVaultCache)) as LiveVaultCache)
  await persistLiveCache(next)
  notifyLocalDataChange()
  return true
}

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
    transaction.onerror = () => reject(writeFailure(transaction.error))
    transaction.onabort = () => reject(writeFailure(transaction.error))
  })
}

function writeFailure(cause: DOMException | null): Error {
  if (cause?.name === 'QuotaExceededError' || cause?.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
    const error = new Error('This browser is out of storage. Download an encrypted backup or free space on this device, then try again. This change was not saved.')
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('cadence:local-write-error', { detail: error.message }))
    return error
  }
  const error = new Error(cause?.message ? `Could not save this change. ${cause.message}` : 'Could not save this change. The local transaction was cancelled.')
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('cadence:local-write-error', { detail: error.message }))
  return error
}

function writeTransaction(db: IDBDatabase, storeNames: string | string[]): IDBTransaction {
  try { return db.transaction(storeNames, 'readwrite', { durability: 'strict' }) }
  catch { return db.transaction(storeNames, 'readwrite') }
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
      if (!db.objectStoreNames.contains('liveVault')) db.createObjectStore('liveVault', { keyPath: 'id' })
      if (event.oldVersion < 5 && db.objectStoreNames.contains('syncState')) db.deleteObjectStore('syncState')
      if (!db.objectStoreNames.contains('syncState')) db.createObjectStore('syncState', { keyPath: 'id' })
      if (event.oldVersion < 6 && db.objectStoreNames.contains('habits')) {
        const migrationCursor = request.transaction!.objectStore('habits').openCursor()
        migrationCursor.onsuccess = () => {
          const cursor = migrationCursor.result
          if (!cursor) return
          cursor.update(withHabitHistory(cursor.value as Habit))
          cursor.continue()
        }
      }
      if (event.oldVersion < 7 && db.objectStoreNames.contains('areas')) {
        const migrationCursor = request.transaction!.objectStore('areas').openCursor()
        migrationCursor.onsuccess = () => {
          const cursor = migrationCursor.result
          if (!cursor) return
          cursor.update(withAreaHistory(cursor.value as Area))
          cursor.continue()
        }
      }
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

const LIVE_DATA_STORES = ['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes', 'settings', 'syncTombstones', 'syncState'] as const

export async function getLiveVaultProtectionStatus(): Promise<{ enabled: boolean; unlocked: boolean }> {
  const envelope = await readLiveEnvelope()
  return { enabled: Boolean(envelope), unlocked: Boolean(envelope && liveVaultKey && liveVaultCache) }
}

export async function unlockLiveVault(passphrase: string): Promise<void> {
  const envelope = await readLiveEnvelope()
  if (!envelope) return
  try {
    if (envelope.format !== 'cadence-live-vault' || envelope.version !== 1 || envelope.iterations !== LIVE_KDF_ITERATIONS) throw new Error()
    const salt = decodeBase64(envelope.salt)
    const key = await deriveLiveKey(passphrase, salt)
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decodeBase64(envelope.iv) }, key, decodeBase64(envelope.ciphertext))
    const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as LiveVaultCache
    if (!parsed.data || !Array.isArray(parsed.data.areas) || !Array.isArray(parsed.data.habits) || !Array.isArray(parsed.data.logs) || !Array.isArray(parsed.data.tasks) || !Array.isArray(parsed.tombstones)) throw new Error()
    liveVaultKey = key
    liveVaultSalt = salt
    liveVaultCache = parsed
    notifyLocalDataChange()
  } catch {
    throw new Error('That passphrase did not unlock this vault. The stored data was left unchanged.')
  }
}

export async function enableLiveVaultProtection(passphrase: string): Promise<void> {
  if (passphrase.length < 10) throw new Error('Use a passphrase with at least 10 characters.')
  if ((await readLiveEnvelope())) throw new Error('Live vault protection is already enabled.')
  const data = await loadAppData()
  const tombstones = await readStore<SyncTombstone>('syncTombstones')
  const syncState = (await readStore<PeerSyncState & { id: 'sync' }>('syncState'))[0]
  const cache: LiveVaultCache = { data, tombstones, ...(syncState ? { syncState } : {}) }
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await deriveLiveKey(passphrase, salt)
  const envelope = await encryptLiveCache(cache, key, salt)
  const db = await openDatabase()
  const tx = writeTransaction(db, [...LIVE_DATA_STORES, 'liveVault'])
  for (const storeName of LIVE_DATA_STORES) tx.objectStore(storeName).clear()
  tx.objectStore('liveVault').put(envelope)
  await transactionDone(tx)
  liveVaultKey = key
  liveVaultSalt = salt
  liveVaultCache = cache
  liveVaultChannel?.postMessage('locked')
  notifyLocalDataChange()
}

export function lockLiveVault(): void {
  liveVaultKey = null
  liveVaultSalt = null
  liveVaultCache = null
  liveVaultChannel?.postMessage('locked')
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('cadence:live-vault-locked'))
  notifyLocalDataChange()
}

export async function disableLiveVaultProtection(): Promise<void> {
  if (!liveVaultCache || !liveVaultKey) throw new Error(LIVE_VAULT_LOCKED)
  const cache = liveVaultCache
  const db = await openDatabase()
  const tx = writeTransaction(db, [...LIVE_DATA_STORES, 'liveVault'])
  tx.objectStore('liveVault').clear()
  for (const area of cache.data.areas) tx.objectStore('areas').put(area)
  for (const habit of cache.data.habits) tx.objectStore('habits').put(habit)
  for (const log of cache.data.logs) tx.objectStore('logs').put(log)
  for (const task of cache.data.tasks) tx.objectStore('tasks').put(task)
  for (const skip of cache.data.skips) tx.objectStore('habitSkips').put(skip)
  for (const note of cache.data.areaNotes) tx.objectStore('areaNotes').put(note)
  tx.objectStore('settings').put(cache.data.settings)
  for (const tombstone of cache.tombstones) tx.objectStore('syncTombstones').put(tombstone)
  if (cache.syncState) tx.objectStore('syncState').put({ ...cache.syncState, id: 'sync' })
  await transactionDone(tx)
  liveVaultKey = null
  liveVaultSalt = null
  liveVaultCache = null
  liveVaultChannel?.postMessage('disabled')
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('cadence:live-vault-disabled'))
  notifyLocalDataChange()
}

export async function restoreLockedVaultFromBackup(snapshot: VaultSnapshot): Promise<void> {
  if (!(await readLiveEnvelope())) throw new Error('This device does not currently have a locked encrypted vault.')
  const settings: AppSettings = {
    id: 'app', theme: snapshot.settings.theme, accent: snapshot.settings.accent, stylePack: snapshot.settings.stylePack,
    setupComplete: snapshot.settings.setupComplete || snapshot.areas.length > 0 || snapshot.habits.length > 0,
    motion: snapshot.settings.motion ?? 'calm', hapticsEnabled: snapshot.settings.hapticsEnabled ?? true,
    dayBoundaryHour: 0, notificationsEnabled: snapshot.settings.notificationsEnabled ?? false,
    reminders: snapshot.settings.reminders ?? [], todayView: snapshot.settings.todayView ?? 'list',
    demoMode: snapshot.settings.demoMode ?? false, celebrationsEnabled: snapshot.settings.celebrationsEnabled ?? true,
    splashScreen: snapshot.settings.splashScreen ?? 'quick', noteSoundsEnabled: snapshot.settings.noteSoundsEnabled ?? false,
    restDayEnabled: snapshot.settings.restDayEnabled ?? false, restDayWeekday: snapshot.settings.restDayWeekday ?? 0,
    weekStartsOn: snapshot.settings.weekStartsOn ?? 1, vaultId: snapshot.vaultId,
  }
  const db = await openDatabase()
  const tx = writeTransaction(db, [...LIVE_DATA_STORES, 'liveVault'])
  for (const storeName of LIVE_DATA_STORES) tx.objectStore(storeName).clear()
  tx.objectStore('liveVault').clear()
  for (const item of snapshot.areas.map(withAreaHistory)) tx.objectStore('areas').put(item)
  for (const item of snapshot.habits.map(withHabitHistory)) tx.objectStore('habits').put(item)
  for (const item of snapshot.logs) tx.objectStore('logs').put(item)
  for (const item of snapshot.tasks) tx.objectStore('tasks').put(item)
  for (const item of snapshot.skips) tx.objectStore('habitSkips').put(item)
  for (const item of snapshot.areaNotes) tx.objectStore('areaNotes').put(item)
  for (const item of snapshot.tombstones) tx.objectStore('syncTombstones').put(item)
  tx.objectStore('settings').put(settings)
  await transactionDone(tx)
  liveVaultKey = null; liveVaultSalt = null; liveVaultCache = null
  liveVaultChannel?.postMessage('disabled')
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('cadence:live-vault-disabled'))
  notifyLocalDataChange()
}

async function put<T>(storeName: typeof STORES[number], value: T): Promise<void> {
  const db = await openDatabase()
  const tx = writeTransaction(db, storeName)
  tx.objectStore(storeName).put(value)
  await transactionDone(tx)
}

export async function loadAppData(): Promise<AppData> {
  if (await readLiveEnvelope()) {
    if (!liveVaultCache || !liveVaultKey) throw new Error(LIVE_VAULT_LOCKED)
    return liveVaultCache.data
  }
  const [areas, habits, logs, tasks, skips, areaNotes, settingsRows] = await Promise.all([
    readStore<Area>('areas'),
    readStore<Habit>('habits'),
    readStore<HabitLog>('logs'),
    readStore<TrackingTask>('tasks'),
    readStore<HabitSkip>('habitSkips'),
    readStore<AreaDayNote>('areaNotes'),
    readStore<AppSettings>('settings'),
  ])
  const normalizedAreas = areas.map(withAreaHistory)
  const normalizedHabits = habits.map(withHabitHistory)
  await Promise.all(normalizedAreas.filter((_, index) => !areas[index]?.inactivePeriods).map((area) => put('areas', area)))
  await Promise.all(normalizedHabits.filter((_, index) => !habits[index]?.configurationHistory || !habits[index]?.inactivePeriods).map((habit) => put('habits', habit)))
  let settings: AppSettings = settingsRows[0] ?? { id: 'app', theme: 'light', accent: 'blue', stylePack: 'pixel-cream', setupComplete: false, motion: 'calm', hapticsEnabled: true, dayBoundaryHour: 0, notificationsEnabled: false, reminders: [], todayView: 'list' }
  settings = { ...settings, motion: settings.motion ?? 'calm', hapticsEnabled: settings.hapticsEnabled ?? true, dayBoundaryHour: 0, notificationsEnabled: settings.notificationsEnabled ?? false, reminders: settings.reminders ?? [], todayView: settings.todayView ?? 'list', celebrationsEnabled: settings.celebrationsEnabled ?? true, splashScreen: settings.splashScreen ?? 'quick', noteSoundsEnabled: settings.noteSoundsEnabled ?? false, restDayEnabled: settings.restDayEnabled ?? false, restDayWeekday: settings.restDayWeekday ?? 0, weekStartsOn: settings.weekStartsOn ?? 1 }
  if (!settings.vaultId) {
    settings = { ...settings, vaultId: makeId() }
    await put('settings', settings)
  }
  if (settingsRows.length === 0) await put('settings', settings)
  const habitById = new Map(normalizedHabits.map((habit) => [habit.id, habit]))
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
    areas: normalizedAreas.sort((a, b) => a.position - b.position),
    habits: normalizedHabits.sort((a, b) => a.areaId.localeCompare(b.areaId) || a.position - b.position),
    logs: logs.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt),
    tasks: normalizedTasks.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt),
    skips: skips.sort((a, b) => a.date.localeCompare(b.date)),
    areaNotes,
    settings,
  }
}

export async function saveArea(area: Area): Promise<void> {
  const saved = { ...withAreaHistory(area), updatedAt: Date.now() }
  if (await updateLiveCache((cache) => ({ ...cache, data: { ...cache.data, areas: [...cache.data.areas.filter((item) => item.id !== area.id), saved] } }))) return
  await put('areas', saved); notifyLocalDataChange()
}
export async function saveHabit(habit: Habit): Promise<void> {
  const saved = { ...withHabitHistory(habit), updatedAt: Date.now() }
  if (await updateLiveCache((cache) => ({ ...cache, data: { ...cache.data, habits: [...cache.data.habits.filter((item) => item.id !== habit.id), saved] } }))) return
  await put('habits', saved); notifyLocalDataChange()
}
export async function saveLog(log: HabitLog): Promise<void> {
  const saved = { ...log, updatedAt: Math.max(log.updatedAt, Date.now() + 2) }
  if (await updateLiveCache((cache) => ({ ...cache, data: { ...cache.data, logs: [...cache.data.logs.filter((item) => !(item.habitId === saved.habitId && item.date === saved.date)), saved] }, tombstones: cache.tombstones.filter((item) => !(item.collection === 'logs' && item.key === `${saved.habitId}:${saved.date}`)) }))) return
  const db = await openDatabase()
  const tx = writeTransaction(db, ['logs', 'syncTombstones'])
  tx.objectStore('logs').put(saved)
  tx.objectStore('syncTombstones').delete(`logs:${log.habitId}:${log.date}`)
  await transactionDone(tx)
  notifyLocalDataChange()
}
export async function saveTask(task: TrackingTask): Promise<void> {
  const saved = { ...task, updatedAt: Math.max(task.updatedAt ?? task.createdAt, Date.now() + 2) }
  if (await updateLiveCache((cache) => ({ ...cache, data: { ...cache.data, tasks: [...cache.data.tasks.filter((item) => item.id !== saved.id), saved] }, tombstones: cache.tombstones.filter((item) => !(item.collection === 'tasks' && item.key === saved.id)) }))) return
  const db = await openDatabase()
  const tx = writeTransaction(db, ['tasks', 'syncTombstones'])
  tx.objectStore('tasks').put(saved)
  tx.objectStore('syncTombstones').delete(`tasks:${task.id}`)
  await transactionDone(tx)
  notifyLocalDataChange()
}
export async function saveHabitSkip(skip: HabitSkip): Promise<void> {
  const saved = { ...skip, updatedAt: Math.max(skip.updatedAt, Date.now() + 2) }
  if (await updateLiveCache((cache) => ({ ...cache, data: { ...cache.data, skips: [...cache.data.skips.filter((item) => !(item.habitId === saved.habitId && item.date === saved.date)), saved] }, tombstones: cache.tombstones.filter((item) => !(item.collection === 'skips' && item.key === `${saved.habitId}:${saved.date}`)) }))) return
  const db = await openDatabase()
  const tx = writeTransaction(db, ['habitSkips', 'syncTombstones'])
  tx.objectStore('habitSkips').put(saved)
  tx.objectStore('syncTombstones').delete(`skips:${skip.habitId}:${skip.date}`)
  await transactionDone(tx)
  notifyLocalDataChange()
}
export async function saveAreaNote(note: AreaDayNote): Promise<void> {
  const saved = { ...note, updatedAt: Date.now() }
  if (await updateLiveCache((cache) => ({ ...cache, data: { ...cache.data, areaNotes: [...cache.data.areaNotes.filter((item) => item.id !== saved.id), saved] } }))) return
  await put('areaNotes', saved); notifyLocalDataChange()
}
export async function saveSettings(settings: AppSettings): Promise<void> {
  if (await updateLiveCache((cache) => ({ ...cache, data: { ...cache.data, settings } }))) return
  await put('settings', settings); notifyLocalDataChange()
}
export async function resetLocalVault(): Promise<void> {
  const db = await openDatabase()
  const tx = writeTransaction(db, [...STORES])
  for (const storeName of STORES) tx.objectStore(storeName).clear()
  await transactionDone(tx)
  lockLiveVault()
  notifyLocalDataChange()
}
export async function deleteLog(id: string): Promise<void> {
  if (await updateLiveCache((cache) => {
    const log = cache.data.logs.find((item) => item.id === id)
    return { ...cache, data: { ...cache.data, logs: cache.data.logs.filter((item) => item.id !== id) }, tombstones: log ? [...cache.tombstones.filter((item) => item.id !== `logs:${log.habitId}:${log.date}`), { id: `logs:${log.habitId}:${log.date}`, collection: 'logs', key: `${log.habitId}:${log.date}`, deletedAt: Date.now() + 1 }] : cache.tombstones }
  })) return
  const db = await openDatabase()
  const tx = writeTransaction(db, ['logs', 'syncTombstones'])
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
  if (await updateLiveCache((cache) => ({ ...cache, data: { ...cache.data, tasks: cache.data.tasks.filter((item) => item.id !== id) }, tombstones: [...cache.tombstones.filter((item) => !(item.collection === 'tasks' && item.key === id)), { id: `tasks:${id}`, collection: 'tasks', key: id, deletedAt: Date.now() + 1 }] }))) return
  const db = await openDatabase()
  const tx = writeTransaction(db, ['tasks', 'syncTombstones'])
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
  if (await updateLiveCache((cache) => {
    const skip = cache.data.skips.find((item) => item.id === id)
    return { ...cache, data: { ...cache.data, skips: cache.data.skips.filter((item) => item.id !== id) }, tombstones: skip ? [...cache.tombstones.filter((item) => item.id !== `skips:${skip.habitId}:${skip.date}`), { id: `skips:${skip.habitId}:${skip.date}`, collection: 'skips', key: `${skip.habitId}:${skip.date}`, deletedAt: Date.now() + 1 }] : cache.tombstones }
  })) return
  const db = await openDatabase()
  const tx = writeTransaction(db, ['habitSkips', 'syncTombstones'])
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

export async function loadVaultSnapshot(): Promise<VaultSnapshot> {
  if (await readLiveEnvelope()) {
    if (!liveVaultCache || !liveVaultKey) throw new Error(LIVE_VAULT_LOCKED)
    const data = liveVaultCache.data
    return {
      vaultId: data.settings.vaultId!, exportedAt: Date.now(),
      settings: { theme: data.settings.theme, accent: data.settings.accent, stylePack: data.settings.stylePack, setupComplete: data.settings.setupComplete, motion: data.settings.motion, hapticsEnabled: data.settings.hapticsEnabled, dayBoundaryHour: data.settings.dayBoundaryHour, notificationsEnabled: data.settings.notificationsEnabled, reminders: data.settings.reminders, todayView: data.settings.todayView, demoMode: data.settings.demoMode, celebrationsEnabled: data.settings.celebrationsEnabled, splashScreen: data.settings.splashScreen, noteSoundsEnabled: data.settings.noteSoundsEnabled, restDayEnabled: data.settings.restDayEnabled, restDayWeekday: data.settings.restDayWeekday, weekStartsOn: data.settings.weekStartsOn, tempoEnabled: data.settings.tempoEnabled },
      areas: data.areas, habits: data.habits, logs: data.logs, tasks: data.tasks, skips: data.skips, areaNotes: data.areaNotes, tombstones: liveVaultCache.tombstones,
      ...(liveVaultCache.tempo !== undefined ? { tempo: liveVaultCache.tempo } : {}),
    }
  }
  const data = await loadAppData()
  const tombstones = await readStore<SyncTombstone>('syncTombstones')
  const { loadPlainTempoState } = await import('../tempo/store')
  const tempo = await loadPlainTempoState().catch(() => undefined)
  return {
    vaultId: data.settings.vaultId!, exportedAt: Date.now(),
    settings: { theme: data.settings.theme, accent: data.settings.accent, stylePack: data.settings.stylePack, setupComplete: data.settings.setupComplete, motion: data.settings.motion, hapticsEnabled: data.settings.hapticsEnabled, dayBoundaryHour: data.settings.dayBoundaryHour, notificationsEnabled: data.settings.notificationsEnabled, reminders: data.settings.reminders, todayView: data.settings.todayView, demoMode: data.settings.demoMode, celebrationsEnabled: data.settings.celebrationsEnabled, splashScreen: data.settings.splashScreen, noteSoundsEnabled: data.settings.noteSoundsEnabled, restDayEnabled: data.settings.restDayEnabled, restDayWeekday: data.settings.restDayWeekday, weekStartsOn: data.settings.weekStartsOn, tempoEnabled: data.settings.tempoEnabled },
    areas: data.areas, habits: data.habits, logs: data.logs, tasks: data.tasks, skips: data.skips, areaNotes: data.areaNotes, tombstones,
    ...(tempo !== undefined ? { tempo } : {}),
  }
}

export async function loadPeerSyncState(): Promise<PeerSyncState> {
  if (await readLiveEnvelope()) {
    if (!liveVaultCache || !liveVaultKey) throw new Error(LIVE_VAULT_LOCKED)
    if (liveVaultCache.syncState) return liveVaultCache.syncState
    const created = { deviceId: makeId(), peers: [] }
    await persistLiveCache({ ...liveVaultCache, syncState: created })
    return created
  }
  const saved = (await readStore<PeerSyncState & { id: 'sync' }>('syncState'))[0]
  if (saved) return saved
  const created = { deviceId: makeId(), peers: [] }
  await put('syncState', { ...created, id: 'sync' })
  return created
}

export async function savePeerSyncState(state: PeerSyncState): Promise<void> {
  if (await updateLiveCache((cache) => ({ ...cache, syncState: state }))) return
  await put('syncState', { ...state, id: 'sync' })
}

export async function applyPeerSyncSnapshot(snapshot: VaultSnapshot, expectedCurrent?: VaultSnapshot): Promise<void> {
  const local = await loadVaultSnapshot()
  if (expectedCurrent && JSON.stringify([local.areas, local.habits, local.logs, local.tasks, local.skips, local.areaNotes, local.tombstones]) !== JSON.stringify([expectedCurrent.areas, expectedCurrent.habits, expectedCurrent.logs, expectedCurrent.tasks, expectedCurrent.skips, expectedCurrent.areaNotes, expectedCurrent.tombstones])) throw new Error('This device changed during sync. No incoming records were applied; run Sync now again to compare the latest changes.')
  const safe = { ...snapshot, vaultId: snapshot.vaultId || local.vaultId, areas: snapshot.areas.map(withAreaHistory), habits: snapshot.habits.map(withHabitHistory) }
  const currentSettings = (liveVaultCache?.data.settings ?? (await readStore<AppSettings>('settings'))[0])!
  const settings = { ...currentSettings, vaultId: safe.vaultId, tempoEnabled: currentSettings.tempoEnabled ?? snapshot.settings.tempoEnabled, setupComplete: currentSettings.setupComplete || safe.areas.length > 0 || safe.habits.length > 0 }
  const nextTempo = safe.tempo ?? liveVaultCache?.tempo
  if (liveVaultCache && liveVaultKey) {
    await persistLiveCache({ data: { areas: safe.areas, habits: safe.habits, logs: safe.logs, tasks: safe.tasks, skips: safe.skips, areaNotes: safe.areaNotes, settings }, tombstones: safe.tombstones, syncState: liveVaultCache.syncState, ...(nextTempo !== undefined ? { tempo: nextTempo } : {}) })
    notifyLocalDataChange(); return
  }
  const db = await openDatabase()
  const names = ['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes', 'syncTombstones'] as const
  const tx = writeTransaction(db, [...names, 'settings'])
  for (const name of names) tx.objectStore(name).clear()
  for (const item of safe.areas) tx.objectStore('areas').put(item)
  for (const item of safe.habits) tx.objectStore('habits').put(item)
  for (const item of safe.logs) tx.objectStore('logs').put(item)
  for (const item of safe.tasks) tx.objectStore('tasks').put(item)
  for (const item of safe.skips) tx.objectStore('habitSkips').put(item)
  for (const item of safe.areaNotes) tx.objectStore('areaNotes').put(item)
  for (const item of safe.tombstones) tx.objectStore('syncTombstones').put(item)
  tx.objectStore('settings').put(settings)
  await transactionDone(tx)
  if (safe.tempo !== undefined) {
    const { savePlainTempoState } = await import('../tempo/store')
    await savePlainTempoState(safe.tempo as any).catch(() => undefined)
  }
  notifyLocalDataChange()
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
  const areas = merge('areas', current.areas, snapshot.areas, (item) => item.id).map(withAreaHistory)
  const habits = merge('habits', current.habits, snapshot.habits, (item) => item.id).map(withHabitHistory)
  const logs = merge('logs', current.logs, snapshot.logs, (item) => `${item.habitId}:${item.date}`)
  const tasks = merge('tasks', current.tasks, snapshot.tasks, (item) => item.id)
  const skips = merge('skips', current.skips, snapshot.skips, (item) => `${item.habitId}:${item.date}`)
  const areaNotes = merge('areaNotes', current.areaNotes, snapshot.areaNotes, (item) => item.id)
  const tombstonesById = new Map<string, SyncTombstone>()
  for (const item of replace ? snapshot.tombstones : [...current.tombstones, ...snapshot.tombstones]) {
    const previous = tombstonesById.get(item.id)
    if (!previous || item.deletedAt > previous.deletedAt) tombstonesById.set(item.id, item)
  }
  const tombstones = [...tombstonesById.values()]
  const deletedAfter = (collection: string, key: string) => tombstones.find((item) => item.collection === collection && item.key === key)?.deletedAt ?? -1
  const liveLogs = logs.filter((item) => deletedAfter('logs', `${item.habitId}:${item.date}`) < item.updatedAt)
  const liveTasks = tasks.filter((item) => deletedAfter('tasks', item.id) < (item.updatedAt ?? item.createdAt))
  const liveSkips = skips.filter((item) => deletedAfter('skips', `${item.habitId}:${item.date}`) < item.updatedAt)
  const settings = (liveVaultCache?.data.settings ?? (await readStore<AppSettings>('settings'))[0]) ?? { id: 'app' as const, theme: 'light' as const, accent: 'blue' as const, stylePack: 'pixel-cream' as const, setupComplete: false }
  const nextSettings: AppSettings = { ...settings, ...(replace ? snapshot.settings : {}), motion: replace ? snapshot.settings.motion ?? 'calm' : settings.motion, hapticsEnabled: replace ? snapshot.settings.hapticsEnabled ?? true : settings.hapticsEnabled, dayBoundaryHour: 0, notificationsEnabled: replace ? snapshot.settings.notificationsEnabled ?? false : settings.notificationsEnabled, reminders: replace ? snapshot.settings.reminders ?? [] : settings.reminders, todayView: replace ? snapshot.settings.todayView ?? 'list' : settings.todayView, celebrationsEnabled: replace ? snapshot.settings.celebrationsEnabled ?? true : settings.celebrationsEnabled, splashScreen: replace ? snapshot.settings.splashScreen ?? 'quick' : settings.splashScreen, noteSoundsEnabled: replace ? snapshot.settings.noteSoundsEnabled ?? false : settings.noteSoundsEnabled, restDayEnabled: replace ? snapshot.settings.restDayEnabled ?? false : settings.restDayEnabled, restDayWeekday: replace ? snapshot.settings.restDayWeekday ?? 0 : settings.restDayWeekday, weekStartsOn: replace ? snapshot.settings.weekStartsOn ?? 1 : settings.weekStartsOn, tempoEnabled: replace ? snapshot.settings.tempoEnabled ?? settings.tempoEnabled : settings.tempoEnabled ?? snapshot.settings.tempoEnabled, demoMode: replace ? snapshot.settings.demoMode ?? false : settings.demoMode, vaultId: snapshot.vaultId, setupComplete: replace ? snapshot.settings.setupComplete : settings.setupComplete || areas.length > 0 || habits.length > 0 }
  const nextTempo = snapshot.tempo ?? liveVaultCache?.tempo
  if (liveVaultCache && liveVaultKey) {
    await persistLiveCache({ data: { areas, habits, logs: liveLogs, tasks: liveTasks, skips: liveSkips, areaNotes, settings: nextSettings }, tombstones, syncState: liveVaultCache.syncState, ...(nextTempo !== undefined ? { tempo: nextTempo } : {}) })
    notifyLocalDataChange()
    return
  }
  const db = await openDatabase()
  const tx = writeTransaction(db, ['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes', 'syncTombstones', 'settings'])
  const stores = ['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes', 'syncTombstones'] as const
  if (replace) {
    for (const name of stores) tx.objectStore(name).clear()
  }
  for (const item of areas) tx.objectStore('areas').put(item)
  for (const item of habits) tx.objectStore('habits').put(item)
  for (const item of liveLogs) tx.objectStore('logs').put(item)
  for (const item of liveTasks) tx.objectStore('tasks').put(item)
  for (const item of liveSkips) tx.objectStore('habitSkips').put(item)
  for (const item of areaNotes) tx.objectStore('areaNotes').put(item)
  for (const item of tombstones) tx.objectStore('syncTombstones').put(item)
  tx.objectStore('settings').put(nextSettings)
  await transactionDone(tx)
  if (snapshot.tempo !== undefined) {
    const { savePlainTempoState } = await import('../tempo/store')
    await savePlainTempoState(snapshot.tempo as any).catch(() => undefined)
  }
  notifyLocalDataChange()
}

export async function createStarterAreas(names: string[]): Promise<void> {
  const colors = ['blue', 'sage', 'sand', 'rose', 'violet', 'teal'] as const
  const areas: Area[] = names.map((name, position) => ({ id: makeId(), name: name.trim(), color: colors[position % colors.length], position }))
  await completeSetup(areas, [])
}

export async function completeSetup(areas: Area[], habits: Habit[]): Promise<void> {
  const previousSettings = (await readStore<AppSettings>('settings'))[0]
  const settings: AppSettings = { ...previousSettings, id: 'app', theme: previousSettings?.theme ?? 'light', accent: previousSettings?.accent ?? 'blue', stylePack: previousSettings?.stylePack ?? 'pixel-cream', setupComplete: true, motion: previousSettings?.motion ?? 'calm', hapticsEnabled: previousSettings?.hapticsEnabled ?? true, dayBoundaryHour: 0, notificationsEnabled: previousSettings?.notificationsEnabled ?? false, reminders: previousSettings?.reminders ?? [], todayView: previousSettings?.todayView ?? 'list', demoMode: false, vaultId: previousSettings?.vaultId ?? makeId() }
  const db = await openDatabase()
  const tx = writeTransaction(db, ['areas', 'habits', 'settings'])
  for (const area of areas) tx.objectStore('areas').put({ ...area, updatedAt: Date.now() })
  for (const habit of habits) tx.objectStore('habits').put({ ...withHabitHistory(habit), updatedAt: Date.now() })
  tx.objectStore('settings').put(settings)
  await transactionDone(tx)
}

export async function startDemoData(): Promise<void> {
  const db = await openDatabase()
  const tx = writeTransaction(db, ['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes', 'settings'])
  const names = ['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes'] as const
  const counts = await Promise.all(names.map((name) => requestResult(tx.objectStore(name).count())))
  if (counts.some((count) => count > 0)) { tx.abort(); throw new Error('Sample data can only start in an empty vault. Your existing records were left unchanged.') }
  const fitnessId = makeId(); const learningId = makeId()
  const mobilityId = makeId(); const readingId = makeId()
  const today = todayKey()
  const startsOn = shiftDate(today, -27)
  const updatedScheduleOn = shiftDate(weekStart(today, 1), -7)
  const archivedFrom = shiftDate(today, -12)
  const archivedThrough = shiftDate(today, -9)
  const areas: Area[] = [{ id: fitnessId, name: 'Fitness', color: 'sage', position: 0 }, { id: learningId, name: 'Learning', color: 'blue', position: 1 }]
  const habits: Habit[] = [
    { id: mobilityId, areaId: fitnessId, name: 'Mobility', tracking: 'check', unit: '', target: null, schedule: { type: 'daily' }, startsOn, note: '', position: 0, inactivePeriods: [{ from: archivedFrom, through: archivedThrough }] },
    { id: readingId, areaId: learningId, name: 'Read', tracking: 'number', unit: 'pages', target: { kind: 'minimum', min: 12 }, schedule: { type: 'weekly', count: 4 }, startsOn, note: '', position: 0, configurationHistory: [
      { tracking: 'number', unit: 'pages', target: { kind: 'minimum', min: 10 }, schedule: { type: 'weekly', count: 3 }, effectiveFrom: startsOn },
      { tracking: 'number', unit: 'pages', target: { kind: 'minimum', min: 12 }, schedule: { type: 'weekly', count: 4 }, effectiveFrom: updatedScheduleOn },
    ] },
  ]
  for (const area of areas) tx.objectStore('areas').put(area)
  for (const habit of habits) tx.objectStore('habits').put(withHabitHistory(habit))
  for (let daysAgo = 1; daysAgo <= 21; daysAgo += 2) {
    const date = shiftDate(today, -daysAgo)
    if (date >= archivedFrom && date <= archivedThrough) continue
    const now = Date.now()
    tx.objectStore('logs').put({ id: makeId(), habitId: mobilityId, areaId: fitnessId, date, value: true, note: '', createdAt: now, updatedAt: now } satisfies HabitLog)
    if (daysAgo % 3 !== 0) tx.objectStore('logs').put({ id: makeId(), habitId: readingId, areaId: learningId, date, value: 8 + daysAgo % 15, note: '', createdAt: now, updatedAt: now } satisfies HabitLog)
  }
  const now = Date.now()
  tx.objectStore('tasks').put({ id: makeId(), areaId: fitnessId, habitId: mobilityId, date: today, title: 'Morning mobility', completedAt: now, value: true, createdAt: now, updatedAt: now } satisfies TrackingTask)
  tx.objectStore('tasks').put({ id: makeId(), areaId: learningId, date: today, title: 'Pick a book for this week', createdAt: now, updatedAt: now } satisfies TrackingTask)
  const previous = await requestResult(tx.objectStore('settings').get('app')) as AppSettings | undefined
  tx.objectStore('settings').put({ ...previous, id: 'app', theme: previous?.theme ?? 'light', accent: previous?.accent ?? 'blue', stylePack: previous?.stylePack ?? 'pixel-cream', setupComplete: true, motion: previous?.motion ?? 'calm', hapticsEnabled: previous?.hapticsEnabled ?? true, dayBoundaryHour: 0, notificationsEnabled: false, reminders: [], todayView: previous?.todayView ?? 'list', demoMode: true, vaultId: previous?.vaultId ?? makeId() } satisfies AppSettings)
  await transactionDone(tx)
  notifyLocalDataChange()
}

export async function exitDemoMode(): Promise<void> {
  if (await updateLiveCache((cache) => {
    if (!cache.data.settings.demoMode) throw new Error('This vault is not in demo mode.')
    return { data: { ...cache.data, areas: [], habits: [], logs: [], tasks: [], skips: [], areaNotes: [], settings: { ...cache.data.settings, setupComplete: false, demoMode: false, notificationsEnabled: false, reminders: [], vaultId: makeId() } }, tombstones: [] }
  })) return
  const db = await openDatabase()
  const names = ['areas', 'habits', 'logs', 'tasks', 'habitSkips', 'areaNotes', 'syncTombstones', 'settings'] as const
  const tx = writeTransaction(db, [...names])
  const settings = await requestResult(tx.objectStore('settings').get('app')) as AppSettings | undefined
  if (!settings?.demoMode) { tx.abort(); throw new Error('This vault is not in demo mode.') }
  for (const name of names.slice(0, -1)) tx.objectStore(name).clear()
  tx.objectStore('settings').put({ ...settings, setupComplete: false, demoMode: false, notificationsEnabled: false, reminders: [], vaultId: makeId() })
  await transactionDone(tx)
  notifyLocalDataChange()
}

export function newId(): string { return makeId() }

export async function isLiveVaultActive(): Promise<boolean> {
  return Boolean(await readLiveEnvelope())
}

export function readLiveVaultTempo<T>(): T | undefined {
  if (!liveVaultCache || !liveVaultKey) return undefined
  return liveVaultCache.tempo as T | undefined
}

export async function writeLiveVaultTempo<T>(value: T): Promise<boolean> {
  return updateLiveCache((cache) => ({ ...cache, tempo: value }))
}
