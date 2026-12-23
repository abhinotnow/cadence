import type { VaultSnapshot } from '../domain/types'
import type { PeerSyncState } from './database'

export type Peer = PeerSyncState['peers'][number]
type Signal = { type: 'offer' | 'answer' | 'candidate' | 'relay-fallback' | 'relay-data'; value: unknown }
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const MAX_TRANSFER = 20 * 1024 * 1024
const CHUNK_SIZE = 24_000
const RELAY_CHUNK_SIZE = 48_000

async function deriveRelayKey(token: string): Promise<CryptoKey> {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(`cadence-peer-relay-v1:${token}`))
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
}

async function encryptChunk(key: CryptoKey, text: string): Promise<{ iv: string; data: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(text))
  return { iv: toBase64(iv), data: toBase64(new Uint8Array(ciphertext)) }
}

async function decryptChunk(key: CryptoKey, iv: string, data: string): Promise<string> {
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv) }, key, fromBase64(data))
  return decoder.decode(plaintext)
}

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

function waitForOpen(socket: WebSocket, timeoutMs = 12_000): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (fn: () => void) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      fn()
    }
    const timer = window.setTimeout(() => done(() => {
      try { socket.close() } catch { /* ignore */ }
      reject(new Error('Sync relay timed out. Check your connection and try again.'))
    }), timeoutMs)
    socket.addEventListener('open', () => done(resolve), { once: true })
    socket.addEventListener('error', () => done(() => reject(new Error('Could not reach the sync relay. Check the relay URL and try again.'))), { once: true })
    socket.addEventListener('close', () => done(() => reject(new Error('The sync relay closed the connection before starting.'))), { once: true })
  })
}

function waitForIce(pc: RTCPeerConnection, timeoutMs = 5_000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      pc.removeEventListener('icegatheringstatechange', onChange)
      resolve()
    }
    const onChange = () => { if (pc.iceGatheringState === 'complete') finish() }
    const timer = window.setTimeout(finish, timeoutMs)
    pc.addEventListener('icegatheringstatechange', onChange)
  })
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
  args.onProgress('Opening relay…')
  const socket = new WebSocket(socketUrl(args.relayUrl, args.peer.token))
  await waitForOpen(socket)
  const relayKey = await deriveRelayKey(args.peer.token)
  args.onProgress('Waiting for other device…')
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] })
  let channel: RTCDataChannel | null = null
  let remoteDeviceId = ''
  let remoteName = 'Paired device'
  let committedSnapshot: VaultSnapshot | null = null
  let transport: 'webrtc' | 'relay' | null = null
  const isRelay = () => transport === 'relay'
  let fallbackTimer = 0
  let finished = false
  const result = new Promise<{ remoteDeviceId: string; remoteName: string; committed: VaultSnapshot }>((resolve, reject) => {
    let timeout = 0
    const cleanupTimers = () => {
      window.clearTimeout(timeout)
      window.clearTimeout(fallbackTimer)
    }
    const fail = (message: string) => {
      if (finished) return
      finished = true
      cleanupTimers()
      reject(new Error(message))
      try { pc.close() } catch { /* ignore */ }
      try { socket.close() } catch { /* ignore */ }
    }
    timeout = window.setTimeout(() => fail('The other device did not finish connecting in time. Make sure both apps are open, then try again.'), 60_000)
    const complete = () => {
      if (finished) return
      finished = true
      cleanupTimers()
      if (committedSnapshot) resolve({ remoteDeviceId, remoteName, committed: committedSnapshot })
    }
    let incoming = ''
    let chunkCount = 0
    let nextChunkIndex = 0
    const sendObject = async (value: unknown) => {
      const serialized = JSON.stringify(value)
      if (encoder.encode(serialized).length > MAX_TRANSFER) throw new Error('The vault is too large for a peer sync session.')
      if (transport === 'relay') {
        const total = Math.ceil(serialized.length / RELAY_CHUNK_SIZE)
        for (let index = 0; index < total; index += 1) {
          const encrypted = await encryptChunk(relayKey, serialized.slice(index * RELAY_CHUNK_SIZE, (index + 1) * RELAY_CHUNK_SIZE))
          while (socket.bufferedAmount > 512_000) await new Promise((r) => setTimeout(r, 20))
          socket.send(JSON.stringify({ type: 'relay-data', value: { index, total, iv: encrypted.iv, data: encrypted.data } }))
        }
        return
      }
      const total = Math.ceil(serialized.length / CHUNK_SIZE)
      for (let index = 0; index < total; index += 1) {
        while (channel && channel.bufferedAmount > 512_000) await new Promise((r) => setTimeout(r, 20))
        channel?.send(JSON.stringify({ index, total, payload: serialized.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE) }))
      }
    }
    const waitForDrain = async () => {
      if (transport === 'relay') {
        while (socket.bufferedAmount > 0) await new Promise((r) => setTimeout(r, 15))
        return
      }
      if (!channel || channel.bufferedAmount === 0) return
      channel.bufferedAmountLowThreshold = 1
      await new Promise<void>((res) => channel!.addEventListener('bufferedamountlow', () => res(), { once: true }))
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
    const receiveChunk = (index: number, total: number, payload: string) => {
      if (!Number.isInteger(index) || !Number.isInteger(total) || total < 1 || total > 1000 || index < 0 || index >= total || typeof payload !== 'string') throw new Error()
      if (index === 0) { incoming = ''; chunkCount = total; nextChunkIndex = 0 }
      if (total !== chunkCount || index !== nextChunkIndex) throw new Error()
      incoming += payload
      if (incoming.length > MAX_TRANSFER) throw new Error()
      nextChunkIndex += 1
      if (index === total - 1) {
        const value = JSON.parse(incoming)
        incoming = ''
        void handle(value).catch((cause) => fail(cause instanceof Error ? cause.message : 'Could not merge the peer vault.'))
      }
    }
    const switchToRelay = (notifyPeer: boolean) => {
      if (finished || transport === 'webrtc' || transport === 'relay') return
      transport = 'relay'
      window.clearTimeout(fallbackTimer)
      try { pc.close() } catch { /* ignore */ }
      if (notifyPeer && socket.readyState === WebSocket.OPEN) {
        try { socket.send(JSON.stringify({ type: 'relay-fallback', value: true })) } catch { /* ignore */ }
      }
      args.onProgress('Connected via encrypted relay. Comparing both devices…')
      void (async () => {
        await sendObject({ type: 'hello', deviceId: args.localDeviceId, name: args.localName })
        if (!args.isInitiator) await sendObject({ type: 'snapshot', snapshot: args.local })
      })().catch((cause) => fail(cause instanceof Error ? cause.message : 'Could not send data over the encrypted relay.'))
    }
    fallbackTimer = window.setTimeout(() => switchToRelay(true), 8_000)
    const setupChannel = (dc: RTCDataChannel) => {
      channel = dc; dc.binaryType = 'arraybuffer'
      dc.onopen = () => {
        if (finished || transport === 'relay') return
        transport = 'webrtc'
        window.clearTimeout(fallbackTimer)
        void sendObject({ type: 'hello', deviceId: args.localDeviceId, name: args.localName })
        if (!args.isInitiator) void sendObject({ type: 'snapshot', snapshot: args.local })
        args.onProgress('Connected. Comparing both devices…')
      }
      dc.onmessage = (event) => {
        try {
          const part = JSON.parse(String(event.data)) as { index: number; total: number; payload: string }
          receiveChunk(part.index, part.total, part.payload)
        } catch { fail('The paired device sent invalid sync data. No changes were applied.') }
      }
      dc.onerror = () => { if (transport === 'webrtc') fail('The direct device connection was interrupted.') }
      dc.onclose = () => { if (transport === 'webrtc' && !finished && (!channel?.readyState || channel.readyState === 'closed')) fail('The direct device connection closed before sync finished.') }
    }
    pc.oniceconnectionstatechange = () => {
      if (transport === 'relay' || finished) return
      if (pc.iceConnectionState === 'checking') args.onProgress('Connecting directly…')
      if (pc.iceConnectionState === 'failed') switchToRelay(true)
    }
    pc.ondatachannel = (event) => setupChannel(event.channel)
    socket.onmessage = (event) => {
      void (async () => {
        const signal = JSON.parse(String(event.data)) as Signal
        if (signal.type === 'relay-fallback') {
          switchToRelay(false)
          return
        }
        if (signal.type === 'relay-data') {
          if (transport !== 'relay') switchToRelay(false)
          const part = signal.value as { index: number; total: number; iv: string; data: string }
          const payload = await decryptChunk(relayKey, part.iv, part.data)
          receiveChunk(part.index, part.total, payload)
          return
        }
        if (transport === 'relay') return
        if (signal.type === 'offer') {
          args.onProgress('Gathering network route…')
          await pc.setRemoteDescription(signal.value as RTCSessionDescriptionInit)
          const answer = await pc.createAnswer()
          await pc.setLocalDescription(answer)
          await waitForIce(pc)
          if (!isRelay() && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'answer', value: pc.localDescription }))
            args.onProgress('Connecting directly…')
          }
        }
        else if (signal.type === 'answer') {
          await pc.setRemoteDescription(signal.value as RTCSessionDescriptionInit)
          args.onProgress('Connecting directly…')
        }
        else if (signal.type === 'candidate') await pc.addIceCandidate(signal.value as RTCIceCandidateInit)
      })().catch((cause) => {
        if (transport === 'relay') fail(cause instanceof Error ? cause.message : 'The paired device sent invalid encrypted relay data.')
        else switchToRelay(true)
      })
    }
    socket.onerror = () => { if (!finished) fail('The sync relay connection was lost.') }
    socket.onclose = () => { if (!finished && transport !== 'webrtc') fail('The sync relay closed before sync finished.') }
    if (args.isInitiator) {
      setupChannel(pc.createDataChannel('cadence-vault', { ordered: true }))
      void (async () => {
        args.onProgress('Gathering network route…')
        const offer = await pc.createOffer()
        await pc.setLocalDescription(offer)
        await waitForIce(pc)
        if (!isRelay() && socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'offer', value: pc.localDescription }))
          args.onProgress('Waiting for other device…')
        }
      })().catch(() => switchToRelay(true))
    }
  })
  try { return await result } finally {
    window.clearTimeout(fallbackTimer)
    try { pc.close() } catch { /* ignore */ }
    try { socket.close() } catch { /* ignore */ }
  }
}
