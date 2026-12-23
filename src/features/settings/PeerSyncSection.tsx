import { useEffect, useRef, useState } from 'react'
import { Link2, Plus, RefreshCw, Unplug, X } from 'lucide-react'
import { DEFAULT_SYNC_RELAY, type PeerSyncController } from '../../data/usePeerSync'

export function PeerSyncSection({ sync }: { sync: PeerSyncController }) {
  const [joinOpen, setJoinOpen] = useState(false)
  const [joinCode, setJoinCode] = useState('')
  const { state, pairCode, setPairCode, deviceName, setDeviceName, progress, error, busy, createPairing, joinPairing, runSync, removePeer } = sync

  return (
    <div className="settings-detail-stack">
      <section className="manage-section peer-sync-section">
        <div className="section-heading">
          <div>
            <h2>Paired devices</h2>
            <p>Both devices must be open and online to sync.</p>
          </div>
          <Link2 size={17} aria-hidden="true" />
        </div>
        {!DEFAULT_SYNC_RELAY && state.peers.length === 0 && (
          <p className="form-error">Relay URL is not configured in this build.</p>
        )}
        {state.peers.length === 0 ? (
          <p className="empty-inline">No paired devices yet.</p>
        ) : (
          <div className="peer-list">
            {state.peers.map((peer) => (
              <div className="preference-row" key={peer.token}>
                <div>
                  <strong>{peer.name}</strong>
                  <small>{peer.baseline ? 'Ready to sync' : 'Waiting for first sync'}</small>
                </div>
                <div className="form-actions">
                  <button className="btn btn-primary btn-sm" type="button" disabled={busy} onClick={() => void runSync(peer)}>
                    <RefreshCw size={13} />
                    {busy ? 'Syncing…' : 'Sync now'}
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    type="button"
                    disabled={busy}
                    onClick={() => void removePeer(peer.token)}
                    aria-label={`Unpair ${peer.name}`}
                    title="Unpair device"
                  >
                    <Unplug size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {progress && <p className="sync-status-line" role="status">{progress}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </section>

      <section className="manage-section peer-pair-section">
        <div className="section-heading">
          <div>
            <h2>Pair a device</h2>
            <p>Connect another browser or phone via a one-time code.</p>
          </div>
        </div>
        <div className="form-actions">
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            disabled={busy || !DEFAULT_SYNC_RELAY}
            onClick={() => { setJoinOpen(false); void createPairing() }}
          >
            <Plus size={14} />
            Create pairing code
          </button>
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            disabled={busy}
            onClick={() => { setPairCode(''); setJoinOpen((open) => !open) }}
          >
            {joinOpen ? 'Cancel' : 'Join with code'}
          </button>
        </div>

        {pairCode && (
          <div className="pairing-code">
            <strong>Share this code</strong>
            <p>Paste it on the other device under Settings → Sync.</p>
            <textarea className="textarea textarea-bordered" readOnly value={pairCode} rows={3} />
            <div className="form-actions">
              <button className="btn btn-primary btn-sm" type="button" onClick={() => void navigator.clipboard?.writeText(pairCode)}>
                Copy code
              </button>
              <button className="btn btn-ghost btn-sm" type="button" onClick={() => setPairCode('')}>
                Hide
              </button>
            </div>
          </div>
        )}

        {joinOpen && (
          <div className="pairing-code">
            <label className="field">
              <span>This device’s name</span>
              <input className="input input-sm" value={deviceName} maxLength={40} onChange={(event) => setDeviceName(event.target.value)} />
            </label>
            <label className="field">
              <span>Pairing code</span>
              <textarea
                className="textarea textarea-bordered"
                value={joinCode}
                onChange={(event) => setJoinCode(event.target.value)}
                rows={3}
                placeholder="Paste code from the other device"
              />
            </label>
            <div className="form-actions">
              <button
                className="btn btn-primary btn-sm"
                type="button"
                disabled={!joinCode.trim() || busy}
                onClick={async () => {
                  const ok = await joinPairing(joinCode)
                  if (ok) { setJoinCode(''); setJoinOpen(false) }
                }}
              >
                Add device
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}

export function SyncConflictModal({ sync }: { sync: PeerSyncController }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { pending, chooseConflict, confirmConflicts, cancelConflicts } = sync

  useEffect(() => {
    if (pending && !dialog.current?.open) dialog.current?.showModal()
    else if (!pending && dialog.current?.open) dialog.current?.close()
  }, [pending])

  if (!pending) return null

  return (
    <dialog
      ref={dialog}
      className="modal sync-conflict-dialog"
      aria-labelledby="sync-conflict-title"
      onCancel={(event) => { event.preventDefault(); cancelConflicts() }}
      onClick={(event) => { if (event.target === event.currentTarget) cancelConflicts() }}
    >
      <div className="modal-box">
        <div className="panel-heading">
          <h2 id="sync-conflict-title">{pending.conflicts.length ? 'Resolve sync conflicts' : 'Confirm first sync'}</h2>
          <button className="icon-button" type="button" aria-label="Cancel sync" onClick={cancelConflicts}>
            <X size={18} />
          </button>
        </div>
        {pending.differentVaults && (
          <p className="sync-conflict-note">
            These devices have different vault IDs. Merging combines both sets of records; appearance and reminder settings stay local.
          </p>
        )}
        {pending.conflicts.length > 0 && (
          <p className="sync-conflict-note">
            Choose which version to keep for each record changed on both devices.
          </p>
        )}
        <div className="sync-conflict-list">
          {pending.conflicts.map((conflict) => (
            <article className="sync-conflict" key={conflict.id}>
              <strong>{conflict.label}</strong>
              <div className="sync-version">
                <span>This device</span>
                <ul>{(conflict.localChanges.length ? conflict.localChanges : ['No change']).map((change) => <li key={change}>{change}</li>)}</ul>
              </div>
              <div className="sync-version">
                <span>Other device</span>
                <ul>{(conflict.remoteChanges.length ? conflict.remoteChanges : ['No change']).map((change) => <li key={change}>{change}</li>)}</ul>
              </div>
              <div className="join" role="group" aria-label={`Version for ${conflict.label}`}>
                <button
                  type="button"
                  className={`join-item btn btn-xs ${pending.choices[conflict.id] === 'local' ? 'btn-primary' : 'btn-ghost'}`}
                  aria-pressed={pending.choices[conflict.id] === 'local'}
                  onClick={() => chooseConflict(conflict.id, 'local')}
                >
                  Keep this device
                </button>
                <button
                  type="button"
                  className={`join-item btn btn-xs ${pending.choices[conflict.id] === 'remote' ? 'btn-primary' : 'btn-ghost'}`}
                  aria-pressed={pending.choices[conflict.id] === 'remote'}
                  onClick={() => chooseConflict(conflict.id, 'remote')}
                >
                  Use other device
                </button>
              </div>
            </article>
          ))}
        </div>
        <div className="modal-action">
          <button className="btn btn-ghost btn-sm" type="button" onClick={cancelConflicts}>Cancel</button>
          <button
            className="btn btn-primary btn-sm"
            type="button"
            disabled={pending.conflicts.some((conflict) => !pending.choices[conflict.id])}
            onClick={confirmConflicts}
          >
            {pending.differentVaults ? (pending.conflicts.length ? 'Merge & sync' : 'Merge vaults') : 'Apply & sync'}
          </button>
        </div>
      </div>
      <form method="dialog" className="modal-backdrop"><button aria-label="Close">close</button></form>
    </dialog>
  )
}
