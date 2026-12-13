import type { VaultSnapshot } from '../domain/types'
import type { PeerSyncState } from './database'

export type Peer = PeerSyncState['peers'][number]
type Signal = { type: 'offer' | 'answer' | 'candidate'; value: unknown }
const encoder = new TextEncoder()
const MAX_TRANSFER = 20 * 1024 * 1024
const CHUNK_SIZE = 24_000

function assertVaultSnapshot(value: unknown): asserts value is VaultSnapshot {
  if (!value || typeof value !== 'object') throw new Error('The paired device sent an invalid vault snapshot.')
  const snapshot = value as Partial<VaultSnapshot>
  if (typeof snapshot.vaultId !== 'string' || !snapshot.vaultId || !Array.isArray(snapshot.areas) || !Array.isArray(snapshot.habits) || !Array.isArray(snapshot.logs) || !Array.isArray(snapshot.tasks) || !Array.isArray(snapshot.skips) || !Array.isArray(snapshot.areaNotes) || !Array.isArray(snapshot.tombstones) || !snapshot.settings) throw new Error('The paired device sent an invalid vault snapshot.')
  const validRecords = (items: unknown[]) => items.every((item) => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
  if (![snapshot.areas, snapshot.habits, snapshot.logs, snapshot.tasks, snapshot.skips, snapshot.areaNotes, snapshot.tombstones].every(validRecords)) throw new Error('The paired device sent malformed records.')
  const keyed = (items: unknown[], fields: string[]) => items.every((item) => fields.every((field) => typeof (item as Record<string, unknown>)[field] === 'string'))
  if (!keyed(snapshot.areas, ['id', 'name']) || !keyed(snapshot.habits, ['id', 'areaId', 'name']) || !keyed(snapshot.logs, ['id', 'habitId', 'areaId', 'date']) || !keyed(snapshot.tasks, ['id', 'areaId', 'date', 'title']) || !keyed(snapshot.skips, ['id', 'habitId', 'date']) || !keyed(snapshot.areaNotes, ['id', 'areaId', 'date']) || !snapshot.tombstones.every((item) => typeof item.id === 'string' && typeof item.collection === 'string' && typeof item.key === 'string' && typeof item.deletedAt === 'number')) throw new Error('The paired device sent malformed records.')
  if (encoder.encode(JSON.stringify(snapshot)).byteLength > MAX_TRANSFER) throw new Error('The paired vault is too large to sync.')
}

export function newPairingToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

export function pairingCode(token: string, relayUrl: string): string {
  return JSON.stringify({ cadencePeer: 1, token, relayUrl })
}

export function parsePairingCode(value: string, fallbackRelayUrl: string): { token: string; relayUrl: string } {
  try {
    const parsed = JSON.parse(value) as { cadencePeer?: number; token?: string; relayUrl?: string }
    if (parsed.cadencePeer === 1 && parsed.token && /^[A-Za-z0-9_-]{40,50}$/.test(parsed.token)) {
      const relayUrl = parsed.relayUrl || fallbackRelayUrl
      if (relayUrl) { const url = new URL(relayUrl); if (url.username || url.password || (!['https:', 'wss:'].includes(url.protocol) && !(['http:', 'ws:'].includes(url.protocol) && ['localhost', '127.0.0.1'].includes(url.hostname)))) throw new Error() }
      return { token: parsed.token, relayUrl }
    }
  } catch { /* Accept a pasted bare token for convenience. */ }
  if (/^[A-Za-z0-9_-]{40,50}$/.test(value.trim())) return { token: value.trim(), relayUrl: fallbackRelayUrl }
  throw new Error('That pairing code is not valid.')
}

function waitForOpen(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true })
    socket.addEventListener('error', () => reject(new Error('Could not reach the sync relay. Check the relay URL and try again.')), { once: true })
  })
}

function waitForIce(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') resolve() }))
}

function socketUrl(base: string, token: string): string {
  const url = new URL(base)
  url.protocol = url.protocol === 'https:' ? 'wss:' : url.protocol === 'http:' ? 'ws:' : url.protocol
  url.pathname = `${url.pathname.replace(/\/$/, '')}/pair/${token}`
  return url.toString()
}

export async function synchronizePeer(args: {
  peer: Peer; isInitiator: boolean; relayUrl: string; local: VaultSnapshot; localDeviceId: string; localName: string
  resolveRemote: (remote: VaultSnapshot) => Promise<VaultSnapshot>
  persistCommitted: (snapshot: VaultSnapshot) => Promise<void>
  onProgress: (value: string) => void
}): Promise<{ remoteDeviceId: string; remoteName: string; committed: VaultSnapshot }> {
  const socket = new WebSocket(socketUrl(args.relayUrl, args.peer.token))
  await waitForOpen(socket)
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] })
  let channel: RTCDataChannel | null = null
  let remoteDeviceId = ''
  let remoteName = 'Paired device'
  let committedSnapshot: VaultSnapshot | null = null
  const result = new Promise<{ remoteDeviceId: string; remoteName: string; committed: VaultSnapshot }>((resolve, reject) => {
    let timeout = 0
    const fail = (message: string) => { window.clearTimeout(timeout); reject(new Error(message)); pc.close(); socket.close() }
    timeout = window.setTimeout(() => fail('The other device did not finish connecting in time. Make sure both apps are open, then try again.'), 60_000)
    const complete = () => { window.clearTimeout(timeout); if (committedSnapshot) resolve({ remoteDeviceId, remoteName, committed: committedSnapshot }) }
    let incoming = ''
    let chunkCount = 0
    let nextChunkIndex = 0
    const sendObject = async (value: unknown) => {
      const serialized = JSON.stringify(value)
      const total = Math.ceil(serialized.length / CHUNK_SIZE)
      if (encoder.encode(serialized).length > MAX_TRANSFER) throw new Error('The vault is too large for a peer sync session.')
      for (let index = 0; index < total; index += 1) {
        while (channel && channel.bufferedAmount > 512_000) await new Promise((r) => setTimeout(r, 20))
        channel?.send(JSON.stringify({ index, total, payload: serialized.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE) }))
      }
    }
    const waitForDrain = async () => {
      if (!channel || channel.bufferedAmount === 0) return
      channel.bufferedAmountLowThreshold = 1
      await new Promise<void>((resolve) => channel!.addEventListener('bufferedamountlow', () => resolve(), { once: true }))
    }
    const handle = async (message: any) => {
      if (message.type === 'hello') { remoteDeviceId = message.deviceId; remoteName = String(message.name || 'Paired device').slice(0, 40); if (args.isInitiator) await sendObject({ type: 'snapshot', snapshot: args.local }); return }
      if (message.type === 'snapshot' && args.isInitiator) {
        assertVaultSnapshot(message.snapshot)
        const committed = await args.resolveRemote(message.snapshot as VaultSnapshot)
        await args.persistCommitted(committed)
        committedSnapshot = committed
        await sendObject({ type: 'commit', snapshot: committed })
        args.onProgress('Saving the merged vault on the other device…')
        return
      }
      if (message.type === 'commit' && !args.isInitiator) {
        assertVaultSnapshot(message.snapshot)
        const committed = message.snapshot as VaultSnapshot
        await args.persistCommitted(committed)
        committedSnapshot = committed
        await sendObject({ type: 'ack' }); await waitForDrain(); complete(); return
      }
      if (message.type === 'ack' && args.isInitiator && committedSnapshot) {
        complete()
      }
    }
    const setupChannel = (dc: RTCDataChannel) => {
      channel = dc; dc.binaryType = 'arraybuffer'
      dc.onopen = () => { void sendObject({ type: 'hello', deviceId: args.localDeviceId, name: args.localName }); if (!args.isInitiator) void sendObject({ type: 'snapshot', snapshot: args.local }); args.onProgress('Connected. Comparing both devices…') }
      dc.onmessage = (event) => {
        try {
          const part = JSON.parse(String(event.data)) as { index: number; total: number; payload: string }
          if (!Number.isInteger(part.index) || !Number.isInteger(part.total) || part.total < 1 || part.total > 1000 || part.index < 0 || part.index >= part.total || typeof part.payload !== 'string') throw new Error()
          if (part.index === 0) { incoming = ''; chunkCount = part.total; nextChunkIndex = 0 }
          if (part.total !== chunkCount || part.index !== nextChunkIndex) throw new Error()
          incoming += part.payload
          if (incoming.length > MAX_TRANSFER) throw new Error()
          nextChunkIndex += 1
          if (part.index === part.total - 1) { const value = JSON.parse(incoming); incoming = ''; void handle(value).catch((cause) => fail(cause instanceof Error ? cause.message : 'Could not merge the peer vault.')) }
        } catch { fail('The paired device sent invalid sync data. No changes were applied.') }
      }
      dc.onerror = () => fail('The direct device connection was interrupted.')
      dc.onclose = () => { if (!channel?.readyState || channel.readyState === 'closed') fail('The direct device connection closed before sync finished.') }
    }
    pc.ondatachannel = (event) => setupChannel(event.channel)
    socket.onmessage = (event) => {
      void (async () => {
        const signal = JSON.parse(String(event.data)) as Signal
        if (signal.type === 'offer') { await pc.setRemoteDescription(signal.value as RTCSessionDescriptionInit); const answer = await pc.createAnswer(); await pc.setLocalDescription(answer); await waitForIce(pc); socket.send(JSON.stringify({ type: 'answer', value: pc.localDescription })) }
        else if (signal.type === 'answer') await pc.setRemoteDescription(signal.value as RTCSessionDescriptionInit)
        else if (signal.type === 'candidate') await pc.addIceCandidate(signal.value as RTCIceCandidateInit)
      })().catch(() => fail('Could not establish a direct connection between the devices.'))
    }
    socket.onerror = () => fail('The sync relay connection was lost.')
    if (args.isInitiator) {
      setupChannel(pc.createDataChannel('cadence-vault', { ordered: true }))
      void (async () => { const offer = await pc.createOffer(); await pc.setLocalDescription(offer); await waitForIce(pc); socket.send(JSON.stringify({ type: 'offer', value: pc.localDescription })) })().catch(() => fail('Could not start the device connection.'))
    }
  })
  try { return await result } finally { pc.close(); socket.close() }
}
