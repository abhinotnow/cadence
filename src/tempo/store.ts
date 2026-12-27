import { isLiveVaultActive, readLiveVaultTempo, writeLiveVaultTempo } from '../data/database'
import type { MemoryItem, TempoLocalState, TempoThread } from './types'

export function createThread(title = 'New chat'): TempoThread {
  return {
    id: crypto.randomUUID(),
    title,
    messages: [],
    workflowStage: 'context_gathering',
    updatedAt: Date.now(),
  }
}

export function deriveThreadTitle(text: string): string {
  const cleaned = text.trim().replace(/\s+/g, ' ')
  if (!cleaned) return 'New chat'
  return cleaned.length > 36 ? `${cleaned.slice(0, 36)}…` : cleaned
}

export function ensureThreads(state: TempoLocalState): TempoLocalState {
  if (state.threads && state.threads.length > 0) {
    const activeExists = state.threads.some((t) => t.id === state.activeThreadId)
    return activeExists ? state : { ...state, activeThreadId: state.threads[0]!.id }
  }
  const migrated = createThread(
    state.messages.length > 0
      ? deriveThreadTitle(state.messages.find((m) => m.role === 'user')?.content ?? 'Previous chat')
      : 'New chat',
  )
  migrated.messages = state.messages
  migrated.workflowStage = state.workflowStage
  return {
    ...state,
    threads: [migrated],
    activeThreadId: migrated.id,
  }
}

const TEMPO_DB_NAME = 'cadence-tempo'
const TEMPO_DB_VERSION = 1
const TEMPO_STORE = 'state'
const STATE_KEY = 'tempo'

export function emptyTempoState(): TempoLocalState {
  const initial = createThread()
  return {
    memories: [],
    messages: [],
    feedback: [],
    workflowStage: 'context_gathering',
    threads: [initial],
    activeThreadId: initial.id,
  }
}

function openTempoDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(TEMPO_DB_NAME, TEMPO_DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(TEMPO_STORE)) {
        db.createObjectStore(TEMPO_STORE)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Could not open Tempo local store.'))
  })
}

async function readPlainTempoState(): Promise<TempoLocalState | undefined> {
  const db = await openTempoDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TEMPO_STORE, 'readonly')
    const req = tx.objectStore(TEMPO_STORE).get(STATE_KEY)
    req.onsuccess = () => resolve(req.result as TempoLocalState | undefined)
    req.onerror = () => reject(req.error ?? new Error('Could not read Tempo local state.'))
  })
}

async function writePlainTempoState(state: TempoLocalState): Promise<void> {
  const db = await openTempoDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TEMPO_STORE, 'readwrite')
    tx.objectStore(TEMPO_STORE).put(state, STATE_KEY)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('Could not save Tempo local state.'))
  })
}

export async function loadPlainTempoState(): Promise<TempoLocalState | undefined> {
  return readPlainTempoState()
}

export async function savePlainTempoState(state: TempoLocalState): Promise<void> {
  await writePlainTempoState(ensureThreads(state))
}

async function clearPlainTempoState(): Promise<void> {
  const db = await openTempoDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TEMPO_STORE, 'readwrite')
    tx.objectStore(TEMPO_STORE).delete(STATE_KEY)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('Could not clear Tempo local state.'))
  })
}

export async function clearTempoState(): Promise<void> {
  await clearPlainTempoState()
  if (await isLiveVaultActive()) {
    await writeLiveVaultTempo(emptyTempoState())
  }
}

/**
 * Loads Tempo state.
 * - When Cadence's AES-256-GCM liveVault is active, reads strictly from the decrypted
 *   in-memory vault envelope (migrating any leftover plaintext state into encrypted storage).
 * - Otherwise reads from the local `cadence-tempo` IndexedDB database.
 */
export async function loadTempoState(): Promise<{ state: TempoLocalState; encrypted: boolean }> {
  if (await isLiveVaultActive()) {
    const encryptedState = readLiveVaultTempo<TempoLocalState>()
    if (encryptedState) return { state: ensureThreads(encryptedState), encrypted: true }
    const plain = await readPlainTempoState()
    const initial = ensureThreads(plain ?? emptyTempoState())
    if (plain) {
      await writeLiveVaultTempo(initial)
      await clearPlainTempoState()
    }
    return { state: initial, encrypted: true }
  }
  const plain = await readPlainTempoState()
  return { state: ensureThreads(plain ?? emptyTempoState()), encrypted: false }
}

export async function saveTempoState(state: TempoLocalState): Promise<boolean> {
  const wroteEncrypted = await writeLiveVaultTempo(state)
  if (wroteEncrypted) {
    await clearPlainTempoState()
    return true
  }
  await writePlainTempoState(state)
  return false
}

export function mergeUpdatedMemories(current: MemoryItem[], updates: MemoryItem[]): MemoryItem[] {
  if (!updates.length) return current
  const map = new Map(current.map((m) => [m.id, m]))
  for (const item of updates) {
    map.set(item.id, item)
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(b.last_accessed_at).getTime() - new Date(a.last_accessed_at).getTime(),
  )
}
