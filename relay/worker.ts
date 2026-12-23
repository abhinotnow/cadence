import { DurableObject } from 'cloudflare:workers'

export interface Env { PAIR_ROOMS: DurableObjectNamespace }

const MAX_SIGNAL_BYTES = 32 * 1024
const MAX_RELAY_BYTES = 128 * 1024
const ALLOWED_MESSAGES = new Set(['offer', 'answer', 'candidate', 'relay-fallback', 'relay-data'])

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname === '/health') return new Response('ok', { headers: { 'cache-control': 'no-store' } })
    const match = url.pathname.match(/^\/pair\/([A-Za-z0-9_-]{40,50})$/)
    if (!match || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Not found', { status: 404 })
    const room = env.PAIR_ROOMS.get(env.PAIR_ROOMS.idFromName(match[1]!))
    return room.fetch(request)
  },
} satisfies ExportedHandler<Env>

export class PairRoom extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('WebSocket required', { status: 426 })
    const active = this.ctx.getWebSockets().filter((socket) => socket.readyState === WebSocket.OPEN)
    if (active.length >= 2) return new Response('This pairing is already in use on two devices.', { status: 409 })
    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]
    this.ctx.acceptWebSocket(server)
    await this.ctx.storage.setAlarm(Date.now() + 15 * 60_000)
    const nowConnected = this.ctx.getWebSockets().filter((socket) => socket.readyState === WebSocket.OPEN)
    if (nowConnected.length === 2) {
      const queued = await this.ctx.storage.get<string[]>('queued-signals') ?? []
      for (const signal of queued) { try { server.send(signal) } catch { /* peer may have closed */ } }
      await this.ctx.storage.delete('queued-signals')
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(sender: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const raw = typeof message === 'string' ? message : new TextDecoder().decode(message)
    const byteLength = new TextEncoder().encode(raw).byteLength
    if (byteLength > MAX_RELAY_BYTES) { sender.close(1009, 'Signal too large'); return }
    let parsed: { type?: string }
    try { parsed = JSON.parse(raw) as { type?: string } } catch { sender.close(1003, 'Invalid signal'); return }
    if (!parsed.type || !ALLOWED_MESSAGES.has(parsed.type)) { sender.close(1003, 'Unsupported signal'); return }
    if (parsed.type !== 'relay-data' && byteLength > MAX_SIGNAL_BYTES) { sender.close(1009, 'Signal too large'); return }
    const peers = this.ctx.getWebSockets().filter((socket) => socket !== sender && socket.readyState === WebSocket.OPEN)
    if (peers.length === 0) {
      if (parsed.type === 'relay-data') return
      const queued = await this.ctx.storage.get<string[]>('queued-signals') ?? []
      if (queued.length >= 8) { sender.close(1013, 'Waiting for paired device'); return }
      queued.push(raw); await this.ctx.storage.put('queued-signals', queued)
      return
    }
    for (const peer of peers) { try { peer.send(raw) } catch { /* peer may have closed */ } }
  }

  async webSocketClose(socket: WebSocket): Promise<void> { try { socket.close() } catch { /* already closed */ } }
  async webSocketError(socket: WebSocket): Promise<void> { try { socket.close(1011, 'Relay error') } catch { /* already closed */ } }
  async alarm(): Promise<void> { await this.ctx.storage.delete('queued-signals') }
}
