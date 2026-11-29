import { Capacitor } from '@capacitor/core'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { LocalNotifications } from '@capacitor/local-notifications'
import type { LocalReminder } from '../domain/types'

export function nativeNotificationsAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LocalNotifications')
}

export async function provideHapticFeedback(enabled: boolean): Promise<void> {
  if (!enabled) return
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Haptics')) {
    await Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined)
  } else if (typeof navigator !== 'undefined') {
    try { navigator.vibrate?.(8) } catch { /* Browser haptics are an optional best effort. */ }
  }
}

function notificationId(reminderId: string): number {
  const digits = reminderId.replace(/[^0-9a-f]/gi, '').slice(0, 8)
  return Math.max(1, Number.parseInt(digits || '1', 16) & 0x7fffffff)
}

export async function scheduleLocalReminder(reminder: LocalReminder): Promise<'granted' | 'denied' | 'unsupported'> {
  if (!nativeNotificationsAvailable()) return 'unsupported'
  const permissions = await LocalNotifications.checkPermissions()
  const permission = permissions.display === 'granted' ? permissions : await LocalNotifications.requestPermissions()
  if (permission.display !== 'granted') return 'denied'

  const id = notificationId(reminder.id)
  await LocalNotifications.cancel({ notifications: [{ id }] }).catch(() => undefined)
  await LocalNotifications.schedule({ notifications: [{
    id,
    title: 'Cadence',
    body: reminder.title,
    schedule: { on: { hour: reminder.hour, minute: reminder.minute }, repeats: true },
  }] })
  return 'granted'
}

export async function cancelLocalReminder(reminderId: string): Promise<void> {
  if (!nativeNotificationsAvailable()) return
  await LocalNotifications.cancel({ notifications: [{ id: notificationId(reminderId) }] })
}
