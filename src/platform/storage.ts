export type BrowserStorageReport = {
  persistent: boolean | null
  usage?: number
  quota?: number
}

export async function getBrowserStorageReport(): Promise<BrowserStorageReport> {
  if (typeof navigator === 'undefined' || !navigator.storage) return { persistent: null }
  const [persistent, estimate] = await Promise.all([
    navigator.storage.persisted?.().catch(() => false) ?? Promise.resolve(null),
    navigator.storage.estimate?.().catch(() => undefined) ?? Promise.resolve(undefined),
  ])
  return { persistent, usage: estimate?.usage, quota: estimate?.quota }
}

export async function requestBrowserStoragePersistence(): Promise<BrowserStorageReport> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return getBrowserStorageReport()
  try { await navigator.storage.persist() } catch { /* The browser may decline the request. */ }
  return getBrowserStorageReport()
}

export function formatBytes(value?: number): string {
  if (value === undefined || !Number.isFinite(value)) return 'Unavailable'
  if (value < 1024) return `${Math.round(value)} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let size = value / 1024
  let unit = units[0]!
  for (let index = 1; index < units.length && size >= 1024; index += 1) { size /= 1024; unit = units[index]! }
  return `${size.toFixed(size >= 100 ? 0 : 1)} ${unit}`
}
