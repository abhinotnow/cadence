export type AreaColor = 'sage' | 'blue' | 'sand' | 'rose' | 'violet' | 'teal'
export type AccentColor = 'orange' | 'blue' | 'lavender' | 'rose' | 'teal' | 'sand'
export type MotionPreference = 'off' | 'calm' | 'lively'
export type TodayView = 'list' | 'cards' | 'deck'
export type SplashPreference = 'off' | 'quick' | 'full'
export type StylePack = 'pixel-cream' | 'pixel-charcoal' | 'terminal-blue' | 'midnight-arcade' | 'blueprint' | 'sticker-pop' | 'handheld-green'

export type LocalReminder = {
  id: string
  title: string
  position?: number
  hour: number
  minute: number
  enabled: boolean
}

export type Area = {
  id: string
  name: string
  color: AreaColor
  position: number
  archivedAt?: string
  inactivePeriods?: HabitInactivePeriod[]
  updatedAt?: number
}

export type HabitSchedule =
  | { type: 'daily' }
  | { type: 'days'; days: number[] }
  | { type: 'weekly'; count: number }
  | { type: 'none' }

export type HabitTarget =
  | { kind: 'minimum'; min: number }
  | { kind: 'range'; min: number; max: number }

export type HabitConfiguration = Pick<Habit, 'tracking' | 'unit' | 'target' | 'schedule'>
export type HabitConfigurationVersion = HabitConfiguration & { effectiveFrom: string }
export type HabitInactivePeriod = { from: string; through?: string }

export type Habit = {
  id: string
  areaId: string
  name: string
  tracking: 'check' | 'number'
  unit: string
  target: HabitTarget | null
  schedule: HabitSchedule
  startsOn: string
  note: string
  position: number
  archivedAt?: string
  configurationHistory?: HabitConfigurationVersion[]
  inactivePeriods?: HabitInactivePeriod[]
  updatedAt?: number
}

export type HabitLog = {
  id: string
  habitId: string
  areaId: string
  date: string
  value: true | number
  note: string
  createdAt: number
  updatedAt: number
  taskTitle?: string
}

export type TrackingTask = {
  id: string
  areaId: string
  habitId?: string
  date: string
  title: string
  position?: number
  time?: string
  repeatRule?: { type: 'daily' } | { type: 'weekdays' } | { type: 'days'; days: number[] }
  seriesId?: string
  completedAt?: number
  value?: true | number
  note?: string
  createdAt: number
  updatedAt?: number
}

export type HabitSkip = {
  id: string
  habitId: string
  date: string
  updatedAt: number
}

export type AreaDayNote = {
  id: string
  areaId: string
  date: string
  content: string
  updatedAt?: number
}

export type SyncTombstone = {
  id: string
  collection: 'logs' | 'tasks' | 'skips'
  key: string
  deletedAt: number
}

export type AppSettings = {
  id: 'app'
  theme: 'system' | 'light' | 'dark'
  accent: AccentColor
  stylePack?: StylePack
  setupComplete: boolean
  motion: MotionPreference
  hapticsEnabled: boolean
  dayBoundaryHour: number
  notificationsEnabled: boolean
  reminders: LocalReminder[]
  todayView: TodayView
  celebrationsEnabled?: boolean
  splashScreen?: SplashPreference
  noteSoundsEnabled?: boolean
  restDayEnabled?: boolean
  restDayWeekday?: number
  weekStartsOn?: number
  tempoEnabled?: boolean
  demoMode?: boolean
  vaultId?: string
}

export type AppData = {
  areas: Area[]
  habits: Habit[]
  logs: HabitLog[]
  tasks: TrackingTask[]
  skips: HabitSkip[]
  areaNotes: AreaDayNote[]
  settings: AppSettings
}

export type VaultSnapshot = Pick<AppData, 'areas' | 'habits' | 'logs' | 'tasks' | 'skips' | 'areaNotes'> & {
  vaultId: string
  exportedAt: number
  settings: Pick<AppSettings, 'theme' | 'accent' | 'setupComplete'> & Partial<Pick<AppSettings, 'stylePack' | 'motion' | 'hapticsEnabled' | 'dayBoundaryHour' | 'notificationsEnabled' | 'reminders' | 'todayView' | 'demoMode' | 'celebrationsEnabled' | 'splashScreen' | 'noteSoundsEnabled' | 'restDayEnabled' | 'restDayWeekday' | 'weekStartsOn' | 'tempoEnabled'>>
  tombstones: SyncTombstone[]
  tempo?: unknown
}
