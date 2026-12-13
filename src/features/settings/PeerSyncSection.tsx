import { useEffect, useRef, useState } from 'react'
import { Link2, Unplug } from 'lucide-react'
import { applyPeerSyncSnapshot, loadPeerSyncState, loadVaultSnapshot, savePeerSyncState, type PeerSyncState } from '../../data/database'
import { planPeerMerge, type SyncConflict } from '../../data/peerMerge'
import { newPairingToken, pairingCode, parsePairingCode, synchronizePeer } from '../../data/peerSync'
import type { VaultSnapshot } from '../../domain/types'

const DEFAULT_RELAY = import.meta.env.VITE_SYNC_RELAY_URL ?? ''
type PendingChoice = { conflicts: SyncConflict[]; choices: Record<string, 'local' | 'remote'>; resolve: (snapshot: VaultSnapshot) => void; reject: (error: Error) => void; remote: VaultSnapshot; baseline?: VaultSnapshot; differentVaults: boolean }

export function PeerSyncSection({ onRefresh, onMessage }: { onRefresh: () => Promise<void>; onMessage: (message: string) => void }) {
  const [state, setState] = useState<PeerSyncState>({ deviceId: '', peers: [] })
  const [pairCode, setPairCode] = useState('')
  const [joinCode, setJoinCode] = useState('')
  const [deviceName, setDeviceName] = useState('My device')
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<PendingChoice | null>(null)
  const pendingRef = useRef<PendingChoice | null>(null)
  useEffect(() => { void loadPeerSyncState().then((saved) => { setState(saved); if (!saved.deviceId) void savePeerSyncState(saved) }) }, [])

  const createPairing = async () => {
    setError('')
    if (!DEFAULT_RELAY) { setError('Peer sync is not configured yet. Deploy the Cadence relay and set VITE_SYNC_RELAY_URL, then rebuild the app.'); return }
    const token = newPairingToken()
    const next = { ...state, deviceId: state.deviceId || crypto.randomUUID(), peers: [...state.peers, { id: `pending-${token.slice(0, 8)}`, name: 'New device', token, relayUrl: DEFAULT_RELAY, initiator: true }] }
    try { await savePeerSyncState(next); setState(next); setPairCode(pairingCode(token, DEFAULT_RELAY)); setProgress('Pairing code created. Enter it on the other device, then press Sync now on both.') }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save this pairing.') }
  }

  const joinPairing = async () => {
    try {
      const parsed = parsePairingCode(joinCode, DEFAULT_RELAY)
      const next = { ...state, deviceId: state.deviceId || crypto.randomUUID(), peers: [...state.peers, { id: `pending-${parsed.token.slice(0, 8)}`, name: deviceName.trim() || 'Paired device', token: parsed.token, relayUrl: parsed.relayUrl, initiator: false }] }
      await savePeerSyncState(next); setState(next); setJoinCode(''); setPairCode('')
      setProgress('Device added. Press Sync now on both devices to establish the pair.')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not join this pairing.') }
  }

  const runSync = async (peer: PeerSyncState['peers'][number]) => {
    if (!peer.relayUrl) { setError('This pairing has no relay address. Remove it and pair again.'); return }
    setBusy(true); setError(''); setProgress('Connecting to the other device…')
    try {
      const local = await loadVaultSnapshot()
      const result = await synchronizePeer({ peer, isInitiator: Boolean(peer.initiator), relayUrl: peer.relayUrl, local, localDeviceId: state.deviceId, localName: deviceName,
        onProgress: setProgress,
        persistCommitted: (snapshot) => applyPeerSyncSnapshot(snapshot, local),
        resolveRemote: async (remote) => {
          if (!remote || !Array.isArray(remote.areas) || !Array.isArray(remote.habits) || !Array.isArray(remote.logs) || !Array.isArray(remote.tasks) || !Array.isArray(remote.skips) || !Array.isArray(remote.areaNotes) || !Array.isArray(remote.tombstones)) throw new Error('The other device sent an invalid vault. No changes were applied.')
          const plan = planPeerMerge(peer.baseline, local, remote)
          if (!plan.conflicts.length && remote.vaultId === local.vaultId) return plan.merged
          return new Promise<VaultSnapshot>((resolve, reject) => {
            const request: PendingChoice = { conflicts: plan.conflicts, choices: {}, resolve, reject, remote, baseline: peer.baseline, differentVaults: remote.vaultId !== local.vaultId }
            pendingRef.current = request; setPending(request); setProgress('Choose which version to keep for each conflict.')
          })
        },
      })
      const savedSnapshot = await loadVaultSnapshot()
      const next: PeerSyncState = { ...state, peers: state.peers.map((item) => item.token === peer.token ? { ...item, id: result.remoteDeviceId || item.id, name: result.remoteName || item.name, baseline: savedSnapshot } : item) }
      await savePeerSyncState(next); setState(next); await onRefresh(); setProgress('Sync complete. Both devices now share the merged vault.'); onMessage('Peer sync complete')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Peer sync failed. Your local data was left unchanged.'); setProgress('') }
    finally { setBusy(false) }
  }

  const confirmConflicts = () => {
    const current = pendingRef.current
    if (!current || current.conflicts.some((conflict) => !current.choices[conflict.id])) return
    const local = (async () => {
      const snapshot = await loadVaultSnapshot()
      const merged = planPeerMerge(current.baseline, snapshot, current.remote, current.choices).merged
      current.resolve(merged)
      pendingRef.current = null; setPending(null)
    })()
    void local.catch((cause) => current.reject(cause instanceof Error ? cause : new Error('Could not prepare the merge.')))
  }

  const removePeer = async (token: string) => {
    const next = { ...state, peers: state.peers.filter((peer) => peer.token !== token) }
    await savePeerSyncState(next); setState(next); setPairCode('')
  }

  return <section className="manage-section peer-sync-section"><div className="section-heading"><div><h2>Peer sync</h2><p>Pair two Cadence devices, then sync while both are open.</p></div><Link2 size={17} aria-hidden="true" /></div>
    <p className="vault-privacy">Your records travel directly between devices over an encrypted WebRTC data channel. The relay only forwards temporary connection details; it does not receive vault records. Both devices must be online. A restrictive network may block direct connections because this setup has no TURN relay.</p>
    {!DEFAULT_RELAY && state.peers.length === 0 && <p className="form-error">The relay URL is not configured in this app build.</p>}
    {state.peers.map((peer) => <div className="preference-row" key={peer.token}><div><strong>{peer.name}</strong><small>{peer.baseline ? 'Paired device · last sync saved' : 'Waiting for first sync'}</small></div><button className="btn btn-primary btn-sm" type="button" disabled={busy} onClick={() => void runSync(peer)}>{busy ? 'Syncing…' : 'Sync now'}</button><button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={() => void removePeer(peer.token)} aria-label={`Unpair ${peer.name}`} title="Unpair device"><Unplug size={14} /></button></div>)}
    {!pairCode ? <button className="btn btn-ghost btn-sm" type="button" disabled={busy || !DEFAULT_RELAY} onClick={() => void createPairing()}>Create pairing code</button> : <div className="pairing-code"><strong>Pair another device</strong><p>On the other device, paste this code in Settings → Peer sync. Keep it private; anyone with it can request a connection.</p><textarea className="textarea textarea-bordered" readOnly value={pairCode} rows={3} /><div className="form-actions"><button className="btn btn-ghost btn-sm" type="button" onClick={() => void navigator.clipboard?.writeText(pairCode)}>Copy code</button><button className="btn btn-ghost btn-sm" type="button" onClick={() => setPairCode('')}>Hide code</button></div></div>}
    <details className="join-pairing"><summary>Join with a pairing code</summary><label className="field"><span>Your device name</span><input className="input input-sm" value={deviceName} maxLength={40} onChange={(event) => setDeviceName(event.target.value)} /></label><label className="field"><span>Pairing code</span><textarea className="textarea textarea-bordered" value={joinCode} onChange={(event) => setJoinCode(event.target.value)} rows={3} placeholder="Paste code from the other device" /></label><button className="btn btn-ghost btn-sm" type="button" disabled={!joinCode.trim() || busy} onClick={() => void joinPairing()}>Join device</button></details>
    {state.peers.length > 0 && <small>Unpairing here only removes this device’s token. There is no remote revoke; remove the pairing from every device that should no longer sync.</small>}
    {progress && <p role="status">{progress}</p>}{error && <p className="form-error" role="alert">{error}</p>}
    {pending && <div className="sync-conflict-review">
      {pending.differentVaults && <><h3>These devices have different vault identities</h3><p>Sync will merge both sets of records into each device’s existing local vault. Appearance and reminder settings stay local. Pairing does not prove the vaults belong to the same person.</p></>}
      <h3>{pending.conflicts.length ? 'Choose which version to keep' : 'Confirm first sync'}</h3>
      {pending.conflicts.length > 0 && <p>Cadence found edits on both devices since the last successful sync. Review the changes on each side; your choice replaces this record on both devices.</p>}
      {pending.conflicts.map((conflict) => <article className="sync-conflict" key={conflict.id}><strong>{conflict.label}</strong><div className="sync-version"><span>This device</span><ul>{(conflict.localChanges.length ? conflict.localChanges : ['No change']).map((change) => <li key={change}>{change}</li>)}</ul></div><div className="sync-version"><span>Other device</span><ul>{(conflict.remoteChanges.length ? conflict.remoteChanges : ['No change']).map((change) => <li key={change}>{change}</li>)}</ul></div><div className="join" role="group" aria-label={`Version for ${conflict.label}`}><button className={`join-item btn btn-xs ${pending.choices[conflict.id] === 'local' ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={pending.choices[conflict.id] === 'local'} onClick={() => { const next = { ...pending, choices: { ...pending.choices, [conflict.id]: 'local' as const } }; pendingRef.current = next; setPending(next) }}>Keep this device</button><button className={`join-item btn btn-xs ${pending.choices[conflict.id] === 'remote' ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={pending.choices[conflict.id] === 'remote'} onClick={() => { const next = { ...pending, choices: { ...pending.choices, [conflict.id]: 'remote' as const } }; pendingRef.current = next; setPending(next) }}>Use other device</button></div></article>)}
      <div className="form-actions"><button className="btn btn-primary btn-sm" type="button" disabled={pending.conflicts.some((conflict) => !pending.choices[conflict.id])} onClick={confirmConflicts}>{pending.differentVaults ? pending.conflicts.length ? 'Merge vaults and apply choices' : 'Merge vaults and sync' : 'Apply choices and sync'}</button><button className="btn btn-ghost btn-sm" type="button" onClick={() => { pending.reject(new Error('Sync cancelled. No changes were applied.')); setPending(null); pendingRef.current = null }}>Cancel sync</button></div>
    </div>}
  </section>
}
