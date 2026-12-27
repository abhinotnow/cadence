import type { VaultSnapshot } from '../domain/types'

const FORMAT = 'cadence-vault'
const VERSION = 1
const ITERATIONS = 310_000

type VaultFile = {
  format: typeof FORMAT
  version: typeof VERSION
  kdf: 'PBKDF2-SHA-256'
  cipher: 'AES-256-GCM'
  iterations: number
  salt: string
  iv: string
  ciphertext: string
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value)
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function encryptVault(snapshot: VaultSnapshot, passphrase: string): Promise<Blob> {
  if (passphrase.length < 10) throw new Error('Use a passphrase with at least 10 characters.')
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(passphrase, salt, ITERATIONS)
  const plaintext = new TextEncoder().encode(JSON.stringify(snapshot))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext)
  const file: VaultFile = { format: FORMAT, version: VERSION, kdf: 'PBKDF2-SHA-256', cipher: 'AES-256-GCM', iterations: ITERATIONS, salt: toBase64(salt), iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)) }
  return new Blob([JSON.stringify(file)], { type: 'application/vnd.cadence.vault+json' })
}

export async function decryptVault(file: File, passphrase: string): Promise<VaultSnapshot> {
  let envelope: VaultFile
  try {
    const parsed = JSON.parse(await file.text()) as Partial<VaultFile>
    if (parsed.format !== FORMAT || parsed.version !== VERSION || parsed.kdf !== 'PBKDF2-SHA-256' || parsed.cipher !== 'AES-256-GCM'
      || !Number.isInteger(parsed.iterations) || parsed.iterations! < 100_000 || parsed.iterations! > 1_000_000 || !parsed.salt || !parsed.iv || !parsed.ciphertext) throw new Error()
    envelope = parsed as VaultFile
  } catch {
    throw new Error('This is not a supported Cadence vault file.')
  }
  try {
    const key = await deriveKey(passphrase, fromBase64(envelope.salt), envelope.iterations)
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(envelope.iv) }, key, fromBase64(envelope.ciphertext))
    const snapshot = JSON.parse(new TextDecoder().decode(plaintext)) as Partial<VaultSnapshot>
    if (!snapshot.vaultId || !Array.isArray(snapshot.areas) || !Array.isArray(snapshot.habits) || !Array.isArray(snapshot.logs)
      || !Array.isArray(snapshot.tasks) || !Array.isArray(snapshot.skips) || !Array.isArray(snapshot.areaNotes) || !Array.isArray(snapshot.tombstones)
      || !snapshot.settings || typeof snapshot.settings !== 'object') {
      throw new Error()
    }
    const allowedThemes = new Set(['system', 'light', 'dark'])
    const allowedAccents = new Set(['blue', 'lavender', 'rose', 'teal', 'sand', 'orange'])
    if (!allowedThemes.has(snapshot.settings.theme)) snapshot.settings.theme = 'light'
    if (!allowedAccents.has(snapshot.settings.accent)) snapshot.settings.accent = 'blue'
    return snapshot as VaultSnapshot
  } catch {
    throw new Error('The passphrase is incorrect or this vault file is damaged. Your local data is unchanged.')
  }
}

export function downloadVault(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
