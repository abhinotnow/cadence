import { useEffect, useRef, useState } from 'react'
import { applyPeerSyncSnapshot, loadPeerSyncState, loadVaultSnapshot, savePeerSyncState, type PeerSyncState } from './database'
import { planPeerMerge, type SyncConflict } from './peerMerge'
import { newPairingToken, pairingCode, parsePairingCode, synchronizePeer, type Peer } from './peerSync'
import type { VaultSnapshot } from '../domain/types'

export const DEFAULT_SYNC_RELAY = import.meta.env.VITE_SYNC_RELAY_URL ?? ''

export type PendingSyncChoice = {
  conflicts: SyncConflict[]
  choices: Record<string, 'local' | 'remote'>
  resolve: (snapshot: VaultSnapshot) => void
  reject: (error: Error) => void
  remote: VaultSnapshot
  baseline?: VaultSnapshot
  differentVaults: boolean
}

export type PeerSyncController = ReturnType<typeof usePeerSync>

/** Shared peer-sync state and actions for both Settings and quick header sync. */
export function usePeerSync({ onRefresh, onMessage }: { onRefresh: () => Promise<void>; onMessage: (message: string) => void }) {
  const [state, setState] = useState<PeerSyncState>({ deviceId: '', peers: [] })
  const [pairCode, setPairCode] = useState('')
  const [deviceName, setDeviceName] = useState('My device')
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<PendingSyncChoice | null>(null)
  const pendingRef = useRef<PendingSyncChoice | null>(null)

  const reload = async () => {
    const saved = await loadPeerSyncState()
    setState(saved)
    if (!saved.deviceId) await savePeerSyncState(saved)
  }

  useEffect(() => {
    void reload()
  }, [])

  const createPairing = async () => {
    setError('')
    if (!DEFAULT_SYNC_RELAY) {
      setError('Relay URL is not configured in this build.')
      return
    }
    const token = newPairingToken()
    const next: PeerSyncState = {
      ...state,
      deviceId: state.deviceId || crypto.randomUUID(),
      peers: [...state.peers, { id: `pending-${token.slice(0, 8)}`, name: 'New device', token, relayUrl: DEFAULT_SYNC_RELAY, initiator: true }],
    }
    try {
      await savePeerSyncState(next)
      setState(next)
      setPairCode(pairingCode(token, DEFAULT_SYNC_RELAY))
      setProgress('Code created. Paste it on the other device, then sync both.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this pairing.')
    }
  }

  const joinPairing = async (rawCode: string) => {
    setError('')
    try {
      const parsed = parsePairingCode(rawCode, DEFAULT_SYNC_RELAY)
      const next: PeerSyncState = {
        ...state,
        deviceId: state.deviceId || crypto.randomUUID(),
        peers: [...state.peers, { id: `pending-${parsed.token.slice(0, 8)}`, name: deviceName.trim() || 'Paired device', token: parsed.token, relayUrl: parsed.relayUrl, initiator: false }],
      }
      await savePeerSyncState(next)
      setState(next)
      setPairCode('')
      setProgress('Device added. Press Sync now on both devices.')
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not join this pairing.')
      return false
    }
  }

  const runSync = async (peer: Peer) => {
    if (!peer.relayUrl) {
      const message = 'This pairing has no relay address. Remove it and pair again.'
      setError(message)
      onMessage(message)
      return
    }
    setBusy(true)
    setError('')
    setProgress(`Connecting to ${peer.name}…`)
    onMessage(`Syncing with ${peer.name}…`)
    try {
      const local = await loadVaultSnapshot()
      const result = await synchronizePeer({
        peer,
        isInitiator: Boolean(peer.initiator),
        relayUrl: peer.relayUrl,
        local,
        localDeviceId: state.deviceId,
        localName: deviceName,
        onProgress: setProgress,
        persistCommitted: (snapshot) => applyPeerSyncSnapshot(snapshot, local),
        resolveRemote: async (remote) => {
          if (!remote || !Array.isArray(remote.areas) || !Array.isArray(remote.habits) || !Array.isArray(remote.logs) || !Array.isArray(remote.tasks) || !Array.isArray(remote.skips) || !Array.isArray(remote.areaNotes) || !Array.isArray(remote.tombstones)) {
            throw new Error('The other device sent an invalid vault. No changes were applied.')
          }
          const plan = planPeerMerge(peer.baseline, local, remote)
          if (!plan.conflicts.length && (peer.baseline || remote.vaultId === local.vaultId)) return plan.merged
          return new Promise<VaultSnapshot>((resolve, reject) => {
            const request: PendingSyncChoice = {
              conflicts: plan.conflicts,
              choices: {},
              resolve,
              reject,
              remote,
              baseline: peer.baseline,
              differentVaults: !peer.baseline && remote.vaultId !== local.vaultId,
            }
            pendingRef.current = request
            setPending(request)
            setProgress('Choose which version to keep for each conflict.')
          })
        },
      })
      const savedSnapshot = await loadVaultSnapshot()
      const next: PeerSyncState = {
        ...state,
        peers: state.peers.map((item) => item.token === peer.token ? { ...item, id: result.remoteDeviceId || item.id, name: result.remoteName || item.name, baseline: savedSnapshot } : item),
      }
      await savePeerSyncState(next)
      setState(next)
      await onRefresh()
      setProgress('Sync complete.')
      onMessage('Peer sync complete')
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Peer sync failed. Local data unchanged.'
      setError(message)
      setProgress('')
      onMessage(message)
    } finally {
      setBusy(false)
    }
  }

  const chooseConflict = (conflictId: string, side: 'local' | 'remote') => {
    const current = pendingRef.current
    if (!current) return
    const next: PendingSyncChoice = { ...current, choices: { ...current.choices, [conflictId]: side } }
    pendingRef.current = next
    setPending(next)
  }

  const confirmConflicts = () => {
    const current = pendingRef.current
    if (!current || current.conflicts.some((conflict) => !current.choices[conflict.id])) return
    const local = (async () => {
      const snapshot = await loadVaultSnapshot()
      const merged = planPeerMerge(current.baseline, snapshot, current.remote, current.choices).merged
      current.resolve(merged)
      pendingRef.current = null
      setPending(null)
    })()
    void local.catch((cause) => current.reject(cause instanceof Error ? cause : new Error('Could not prepare the merge.')))
  }

  const cancelConflicts = () => {
    const current = pendingRef.current
    if (!current) return
    current.reject(new Error('Sync cancelled. No changes were applied.'))
    pendingRef.current = null
    setPending(null)
  }

  const removePeer = async (token: string) => {
    const next: PeerSyncState = { ...state, peers: state.peers.filter((peer) => peer.token !== token) }
    await savePeerSyncState(next)
    setState(next)
    setPairCode('')
  }

  return {
    state,
    pairCode,
    setPairCode,
    deviceName,
    setDeviceName,
    progress,
    error,
    busy,
    pending,
    reload,
    createPairing,
    joinPairing,
    runSync,
    chooseConflict,
    confirmConflicts,
    cancelConflicts,
    removePeer,
  }
}
