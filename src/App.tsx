import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type TouchEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  Archive, BarChart3, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp,
  Download, GripVertical, KeyRound, ListTodo, Moon, MoreHorizontal, NotebookPen, Pencil, Plus, Settings2, Smartphone, Sun, Upload, X,
} from 'lucide-react'
import type { User } from '@supabase/supabase-js'
import {
  completeSetup, deleteLog, deleteTask, exitDemoMode, loadAppData, newId, resetLocalVault, startDemoData,
  deleteHabitSkip, saveArea, saveAreaNote, saveHabit, saveHabitSkip, saveLog, saveSettings, saveTask,
  applyVaultSnapshot, loadVaultSnapshot,
} from './data/database'
import { decryptVault, downloadVault, encryptVault } from './data/vault'
import { cloudSyncConfigured, supabase } from './data/supabase'
import { migrateLegacyAccountData } from './data/sync'
import { formatDate, shiftDate, todayKey } from './domain/dates'
import { isHabitScheduledOn, isValidHabitValue, weekStart, formatTarget, habitTargetMet } from './domain/habits'
import { dateRange, summarizeHabit, valueLabel, type MetricPeriod } from './domain/metrics'
import type { AccentColor, AppData, AppSettings, Area, AreaColor, Habit, HabitLog, HabitSchedule, HabitSkip, HabitTarget, StylePack, TodayView, TrackingTask, VaultSnapshot } from './domain/types'

type Page = 'today' | 'metrics' | 'manage'
type ThemeChoice = AppSettings['theme']
type TaskOptions = Pick<TrackingTask, 'time' | 'repeatRule' | 'note'>
type UndoToastAction = { successMessage: string; run: () => Promise<void> }
const AREA_COLORS: AreaColor[] = ['blue', 'sage', 'sand', 'rose', 'violet', 'teal']
const ACCENTS: { id: AccentColor; label: string }[] = [
  { id: 'orange', label: 'Orange' }, { id: 'blue', label: 'Cobalt' }, { id: 'teal', label: 'Mint' }, { id: 'lavender', label: 'Violet' }, { id: 'rose', label: 'Pink' }, { id: 'sand', label: 'Yellow' },
]
const COMMON_UNITS = ['L', 'mL', 'cups', 'oz', 'hours', 'minutes', 'seconds', 'pages', 'sessions', 'reps', 'steps', 'km', 'miles', 'kg', 'lb', 'times']

function IconMark({ color }: { color: AreaColor }) {
  return <span className={`area-mark area-${color}`} aria-hidden="true" />
}

function CadenceMark() {
  return <svg className="cadence-mark" viewBox="0 0 23 15" aria-hidden="true" shapeRendering="crispEdges">
    <path d="M0 6h3v3H0zm4-3h3v9H4zm12 1h3v7h-3zm4 2h3v3h-3z" fill="currentColor" />
    <path d="M8 0h3v15H8zm4 2h3v11h-3z" className="mark-peak" />
  </svg>
}

const FIXED_PACK_ICONS: Partial<Record<StylePack, string>> = {
  'terminal-blue': 'terminal-blue', 'midnight-arcade': 'midnight-arcade', blueprint: 'blueprint',
  'sticker-pop': 'sticker-pop', 'handheld-green': 'handheld-green',
}
function appIconVariant(theme: ThemeChoice, accent: AccentColor, stylePack: StylePack, systemDark: boolean) {
  const fixed = FIXED_PACK_ICONS[stylePack]
  if (fixed) return fixed
  const dark = theme === 'dark' || (theme === 'system' && systemDark)
  return `pixel-${dark ? 'dark' : 'light'}-${accent}`
}
function appIconAsset(variant: string, format: 'svg' | 'png') {
  return `/icons/themes/${variant}.${format}`
}

function LaunchSplash({ mode, onSkip, onComplete }: { mode: 'static' | 'quick' | 'intro' | 'handoff'; onSkip: () => void; onComplete: () => void }) {
  const handoffTitle = useRef<HTMLSpanElement>(null)
  const handoffCurtain = useRef<HTMLSpanElement>(null)
  const completeRef = useRef(onComplete)
  completeRef.current = onComplete
  useLayoutEffect(() => {
    if (mode !== 'handoff' || !handoffTitle.current || !handoffCurtain.current) return
    const target = document.querySelector<HTMLElement>('.today-heading h1')
    if (!target) return
    let active = true
    const title = handoffTitle.current
    const curtain = handoffCurtain.current
    const startBounds = title.getBoundingClientRect()
    const targetRange = document.createRange()
    targetRange.selectNodeContents(target)
    const targetBounds = targetRange.getBoundingClientRect()
    const targetStyle = window.getComputedStyle(target)
    const startStyle = window.getComputedStyle(title)
    const deltaX = targetBounds.left + targetBounds.width / 2 - (startBounds.left + startBounds.width / 2)
    const deltaY = targetBounds.top + targetBounds.height / 2 - (startBounds.top + startBounds.height / 2)
    const scale = parseFloat(targetStyle.fontSize) / parseFloat(startStyle.fontSize)
    const startTransform = 'translate3d(0px, 0px, 0) translate3d(-50%, -50%, 0) scale(1)'
    const landingTransform = `translate3d(${deltaX}px, ${deltaY}px, 0) translate3d(-50%, -50%, 0) scale(${scale})`
    const animation = title.animate([
      { transform: startTransform, opacity: 1, offset: 0 },
      { transform: landingTransform, opacity: 1, offset: 0.92 },
      { transform: landingTransform, opacity: 0, offset: 1 },
    ], { duration: 540, easing: 'cubic-bezier(.22,.75,.25,1)', fill: 'forwards' })
    const curtainAnimation = curtain.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: .88 }, { opacity: 0, offset: 1 }], { duration: 540, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' })
    const headingAnimation = target.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 60, delay: 480, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'both' })
    void Promise.all([animation.finished, curtainAnimation.finished, headingAnimation.finished]).then(() => {
      if (active) completeRef.current()
    }).catch(() => undefined)
    return () => {
      active = false
      animation.cancel()
      curtainAnimation.cancel()
      headingAnimation.cancel()
    }
  }, [mode])
  const bars = [12, 36, 60, 44, 28, 12]
  return <button className={`splash-screen ${mode === 'static' ? '' : `is-${mode}`}`} onClick={onSkip} aria-label="Skip launch animation">
    {mode === 'handoff' ? <><span ref={handoffCurtain} className="splash-handoff-curtain" aria-hidden="true" /><span ref={handoffTitle} className="splash-handoff-title">Today</span><span className="splash-handoff-pips"><i className="is-on" /><i className="is-on" /><i /><i /><i /></span></> : <><span className="splash-wave" aria-hidden="true">{bars.map((height, index) => <i key={index} style={{ '--bar-height': `${height}px`, '--bar-mid': `${Math.round(height * 0.8)}px`, '--bar-short': `${Math.round(height * 0.4)}px`, '--bar-index': index } as CSSProperties} />)}</span><span className="splash-wordmark">CADENCE</span>{mode === 'intro' && <span className="splash-tagline">FIND YOUR RHYTHM</span>}</>}
  </button>
}

function SwipeReveal({ children, action, onAction, tone = 'neutral' }: { children: ReactNode; action: string; onAction: () => void; tone?: 'neutral' | 'danger' }) {
  const startX = useRef<number | null>(null)
  const [open, setOpen] = useState(false)
  return <div className={`swipe-reveal ${open ? 'is-open' : ''}`} onTouchStart={(event) => { startX.current = event.changedTouches[0]?.clientX ?? null }} onTouchEnd={(event) => {
    if (startX.current === null) return
    const delta = (event.changedTouches[0]?.clientX ?? startX.current) - startX.current
    if (delta < -42) setOpen(true)
    if (delta > 42) setOpen(false)
    startX.current = null
  }}>
    <button className={`swipe-action ${tone}`} tabIndex={open ? 0 : -1} aria-hidden={!open} onClick={() => { onAction(); setOpen(false) }}>{action}</button>
    <div className="swipe-content">{children}</div>
  </div>
}

function useAppearance(theme: ThemeChoice, accent: AccentColor, motion: AppSettings['motion'], stylePack: StylePack = 'pixel-cream', enabled = true) {
  useLayoutEffect(() => {
    if (!enabled) return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches)
      const iconVariant = appIconVariant(theme, accent, stylePack, media.matches)
      document.documentElement.dataset.theme = dark ? 'cadence-dark' : 'cadence-light'
      document.documentElement.dataset.accent = accent
      document.documentElement.dataset.pack = stylePack
      document.documentElement.dataset.motion = reducedMotion.matches && motion === 'calm' ? 'off' : motion
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1c1b19' : '#efe8d8')
      document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.setAttribute('href', appIconAsset(iconVariant, 'svg'))
      document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]')?.setAttribute('href', appIconAsset(iconVariant, 'png'))
      document.querySelector<HTMLImageElement>('[data-app-icon-preview]')?.setAttribute('src', appIconAsset(iconVariant, 'png'))
    }
    apply()
    media.addEventListener('change', apply)
    reducedMotion.addEventListener('change', apply)
    return () => { media.removeEventListener('change', apply); reducedMotion.removeEventListener('change', apply) }
  }, [theme, accent, motion, stylePack, enabled])
}

export default function App() {
  const [data, setData] = useState<AppData | null>(null)
  const [launchSplash, setLaunchSplash] = useState<'static' | 'quick' | 'intro' | 'handoff' | null>('static')
  const splashStarted = useRef(false)
  const splashSkipped = useRef(false)
  const splashTimers = useRef<number[]>([])
  const finishLaunchSplash = () => {
    splashTimers.current.forEach((timer) => window.clearTimeout(timer))
    splashTimers.current = []
    setLaunchSplash(null)
  }
  const skipLaunchSplash = () => {
    splashSkipped.current = true
    finishLaunchSplash()
  }
  const [page, setPage] = useState<Page>('today')
  const [selectedDate, setSelectedDate] = useState(todayKey())
  const [error, setError] = useState('')
  const [message, setMessageState] = useState('')
  const [undoAction, setUndoAction] = useState<UndoToastAction | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [authReady, setAuthReady] = useState(!cloudSyncConfigured)
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState('')
  const [phonePreviewOpen, setPhonePreviewOpen] = useState(false)
  const syncQueue = useRef<Promise<void>>(Promise.resolve())
  const undoTimer = useRef<number | null>(null)
  const undoActionRef = useRef<UndoToastAction | null>(null)
  const clearUndoAction = () => {
    if (undoTimer.current !== null) window.clearTimeout(undoTimer.current)
    undoTimer.current = null
    undoActionRef.current = null
    setUndoAction(null)
  }
  const setMessage = (nextMessage: string) => {
    clearUndoAction()
    setMessageState(nextMessage)
  }
  const offerUndo = (nextMessage: string, action: UndoToastAction) => {
    clearUndoAction()
    undoActionRef.current = action
    setUndoAction(action)
    setMessageState(nextMessage)
    undoTimer.current = window.setTimeout(() => {
      if (undoActionRef.current === action) {
        undoActionRef.current = null
        setUndoAction(null)
        setMessageState('')
      }
      undoTimer.current = null
    }, 5000)
  }
  const performUndo = async () => {
    const action = undoActionRef.current
    if (!action) return
    clearUndoAction()
    setMessageState('Undoing…')
    try {
      await action.run()
      setMessageState(action.successMessage)
    } catch {
      setMessageState('Undo failed. Please try again.')
    }
  }
  useEffect(() => () => { if (undoTimer.current !== null) window.clearTimeout(undoTimer.current) }, [])
  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.target instanceof HTMLElement && event.target.closest('input,textarea,select,[contenteditable="true"]')) return
      const destination: Record<string, Page> = { '1': 'today', '2': 'metrics', '3': 'manage' }
      const next = destination[event.key]
      if (!next) return
      event.preventDefault()
      if (next === page) window.scrollTo({ top: 0, behavior: 'smooth' })
      else setPage(next)
    }
    window.addEventListener('keydown', onShortcut)
    return () => window.removeEventListener('keydown', onShortcut)
  }, [page])

  const refresh = async () => {
    try { setData(await loadAppData()); setError('') }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not open your local tracker data.') }
  }

  const performSync = (userId: string) => {
    const run = async () => {
      if (!supabase) return
      setSyncing(true)
      setSyncError('')
      setMessage('')
      try {
        await migrateLegacyAccountData(supabase, userId)
        await refresh()
        setMessage('Legacy account records are now on this device')
      } catch (cause) {
        const text = cause instanceof Error ? cause.message : 'Legacy account data could not be loaded. Your local data is unchanged.'
        setSyncError(text)
        throw cause
      } finally {
        setSyncing(false)
      }
    }
    const queued = syncQueue.current.then(run)
    syncQueue.current = queued.catch(() => undefined)
    return queued
  }

  const migrateLegacyAccount = async (passphrase: string) => {
    if (!user || !supabase) throw new Error('Sign in to the existing account first.')
    await performSync(user.id)
    const encrypted = await encryptVault(await loadVaultSnapshot(), passphrase)
    downloadVault(encrypted, `cadence-account-migration-${todayKey(data?.settings.dayBoundaryHour)}.cadence`)
    setMessage('Legacy records are on this device and an encrypted backup was downloaded')
  }

  useEffect(() => { void refresh() }, [])
  useEffect(() => {
    if (!data?.settings.setupComplete || splashStarted.current) return
    splashStarted.current = true
    const firstLaunch = !localStorage.getItem('cadence:launch-seen')
    localStorage.setItem('cadence:launch-seen', 'true')
    const alreadyWarm = sessionStorage.getItem('cadence:session-open') === 'true'
    sessionStorage.setItem('cadence:session-open', 'true')
    const preference = data.settings.splashScreen ?? 'quick'
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (splashSkipped.current || data.settings.motion === 'off' || reducedMotion || preference === 'off' || alreadyWarm) { setLaunchSplash(null); return }
    const full = preference === 'full' && firstLaunch
    setLaunchSplash(full ? 'intro' : 'quick')
    const fullDuration = full ? 1500 : 0
    const quickDuration = 560
    const quick = full ? window.setTimeout(() => setLaunchSplash('quick'), fullDuration) : null
    const handoff = window.setTimeout(() => setLaunchSplash('handoff'), fullDuration + quickDuration)
    splashTimers.current = [quick, handoff].filter((timer): timer is number => timer !== null)
    return () => { splashTimers.current.forEach((timer) => window.clearTimeout(timer)); splashTimers.current = [] }
  }, [data?.settings.setupComplete, data?.settings.splashScreen, data?.settings.motion])
  useEffect(() => { if (data) setSelectedDate(todayKey(data.settings.dayBoundaryHour)) }, [data?.settings.dayBoundaryHour])
  useEffect(() => {
    if (!supabase) return
    let active = true
    void supabase.auth.getSession().then(({ data: authData }) => {
      if (active) { setUser(authData.session?.user ?? null); setAuthReady(true) }
    }).catch(() => { if (active) setAuthReady(true) })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null)
      setAuthReady(true)
    })
    return () => { active = false; subscription.unsubscribe() }
  }, [])
  useAppearance(data?.settings.theme ?? 'system', data?.settings.accent ?? 'blue', data?.settings.motion ?? 'calm', data?.settings.stylePack ?? 'pixel-cream', data !== null)

  const persistLog = async (habit: Habit, value: true | number, note: string, date = selectedDate) => {
    if (!isValidHabitValue(habit, value)) {
      setMessage(habit.tracking === 'number' ? `${habit.name} needs a numeric value` : `${habit.name} needs a completed check-in`)
      return
    }
    const previous = data?.logs.find((log) => log.habitId === habit.id && log.date === date)
    const now = Date.now()
    const log: HabitLog = { id: previous?.id ?? newId(), habitId: habit.id, areaId: habit.areaId, date, value, note, createdAt: previous?.createdAt ?? now, updatedAt: now }
    const skip = data?.skips.find((item) => item.habitId === habit.id && item.date === date)
    if (skip) await deleteHabitSkip(skip.id)
    await saveLog(log)
    await refresh()
    offerUndo(`${habit.name} logged`, { successMessage: `${habit.name} log undone`, run: async () => {
      if (previous) await saveLog(previous)
      else await deleteLog(log.id)
      if (skip) await saveHabitSkip(skip)
      await refresh()
    } })
  }

  const toggleCheck = async (habit: Habit, date = selectedDate) => {
    const existing = data?.logs.find((log) => log.habitId === habit.id && log.date === date)
    if (existing) {
      await deleteLog(existing.id)
      await refresh()
      offerUndo(`${habit.name} log removed`, { successMessage: `${habit.name} log restored`, run: async () => { await saveLog(existing); await refresh() } })
    }
    else await persistLog(habit, true, '', date)
  }

  const createHabit = async (habit: Habit) => { await saveHabit(habit); await refresh(); return habit }
  const restoreSkippedHabit = async (skip: HabitSkip) => {
    await deleteHabitSkip(skip.id)
    await refresh()
    offerUndo('Added back to today', { successMessage: 'Change undone', run: async () => { await saveHabitSkip(skip); await refresh() } })
  }
  const createTask = async (areaId: string, title: string, date = selectedDate, habit?: Habit, options: TaskOptions = {}) => {
    const taskTitle = title.trim() || habit?.name || 'Task'
    const dates = [date]
    if (options.repeatRule) for (let offset = 1; offset < 14; offset += 1) {
      const next = shiftDate(date, offset)
      const weekday = new Date(`${next}T12:00:00`).getDay()
      const matches = options.repeatRule.type === 'daily' || options.repeatRule.type === 'weekdays' && weekday > 0 && weekday < 6 || options.repeatRule.type === 'days' && options.repeatRule.days.includes(weekday)
      if (matches) dates.push(next)
    }
    const createdAt = Date.now()
    const createdTasks = dates.map((taskDate) => ({ id: newId(), areaId, ...(habit ? { habitId: habit.id } : {}), date: taskDate, title: taskTitle, ...(options.time ? { time: options.time } : {}), ...(options.repeatRule ? { repeatRule: options.repeatRule } : {}), ...(options.note ? { note: options.note } : {}), createdAt }))
    await Promise.all(createdTasks.map((task) => saveTask(task)))
    await refresh()
    offerUndo(dates.length > 1 ? `${taskTitle} planned for ${dates.length} days` : `${taskTitle} added`, { successMessage: `${taskTitle} removed`, run: async () => { await Promise.all(createdTasks.map((task) => deleteTask(task.id))); await refresh() } })
  }
  const completeTask = async (task: TrackingTask, value: true | number, note = '') => {
    const habit = task.habitId ? data?.habits.find((item) => item.id === task.habitId) : undefined
    const hasValidValue = habit ? isValidHabitValue(habit, value) : value === true
    if (!hasValidValue) {
      setMessage(habit?.tracking === 'number' ? `${habit.name} needs a numeric value` : 'Complete this task with a valid value')
      return
    }
    await saveTask({ ...task, completedAt: Date.now(), value, note, updatedAt: Date.now() })
    await refresh()
    offerUndo(`${task.title} completed`, { successMessage: `${task.title} completion undone`, run: async () => { await saveTask(task); await refresh() } })
  }
  const uncompleteTask = async (task: TrackingTask) => {
    const { completedAt: _completedAt, value: _value, note: _note, ...pending } = task
    await saveTask({ ...pending, updatedAt: Date.now() })
    await refresh()
    offerUndo(`${task.title} marked incomplete`, { successMessage: `${task.title} completion restored`, run: async () => { await saveTask(task); await refresh() } })
  }
  const moveTask = async (task: TrackingTask, areaId: string, position: number) => {
    if (!data) return
    const ordered = (sourceAreaId: string) => data.tasks.filter((item) => item.date === task.date && item.areaId === sourceAreaId && item.id !== task.id)
      .sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) || a.createdAt - b.createdAt)
    if (task.areaId !== areaId) for (const [index, item] of ordered(task.areaId).entries()) await saveTask({ ...item, position: index })
    const moving = ordered(areaId)
    moving.splice(Math.max(0, Math.min(position, moving.length)), 0, { ...task, areaId, updatedAt: Date.now() })
    for (const [index, item] of moving.entries()) await saveTask({ ...item, position: index })
    await refresh()
  }
  const addArea = async (name: string) => {
    const areas = data?.areas ?? []
    await saveArea({ id: newId(), name: name.trim(), color: AREA_COLORS[areas.length % AREA_COLORS.length], position: areas.length })
    await refresh()
  }
  const updateSettings = async (patch: Partial<AppSettings>) => {
    if (!data) return
    await saveSettings({ ...data.settings, ...patch })
    if (patch.dayBoundaryHour !== undefined) setSelectedDate(todayKey(patch.dayBoundaryHour))
    await refresh()
  }
  const wipeLocalData = async () => {
    await resetLocalVault()
    clearUndoAction()
    setPage('today')
    setSelectedDate(todayKey())
    setMessage('')
    await refresh()
  }

  if (!data) return <main className="launch-loading" aria-label="Loading Cadence" />
  if (error) return <main className="system-screen"><h1>Cadence could not open</h1><p>{error}</p><button className="btn" onClick={() => void refresh()}>Try again</button></main>
  if (!data.settings.setupComplete) return <SetupScreen onComplete={async (areas, habits) => {
    await completeSetup(areas, habits)
    await refresh()
  }} onRestore={async (snapshot) => {
    const restored = { ...snapshot, settings: { ...snapshot.settings, setupComplete: snapshot.settings.setupComplete || snapshot.areas.length > 0 || snapshot.habits.length > 0 } }
    await applyVaultSnapshot(restored, {}, true)
    await refresh()
  }} onDemo={async () => { await startDemoData(); await refresh() }} />

  const activeAreas = data.areas.filter((area) => !area.archivedAt || data.logs.some((log) => log.areaId === area.id) || data.tasks.some((task) => task.areaId === area.id && task.completedAt))
  const navigateToPage = (next: Page) => { if (next === page) window.scrollTo({ top: 0, behavior: 'smooth' }); else setPage(next) }
  const nav = [
    { id: 'today' as const, label: 'Today', icon: CalendarDays },
    { id: 'metrics' as const, label: 'Metrics', icon: BarChart3 },
    { id: 'manage' as const, label: 'Settings', icon: Settings2 },
  ]

  return <div className={`app-shell ${launchSplash === 'handoff' ? 'is-launch-handoff' : ''}`}>
    <aside className="desktop-sidebar">
      <div className="brand-lockup"><CadenceMark /><span>Cadence</span></div>
      <nav className="side-nav" aria-label="Main navigation">{nav.map(({ id, label, icon: Icon }) => <button key={id} className={`side-nav-item ${page === id ? 'is-active' : ''}`} onClick={() => navigateToPage(id)} aria-current={page === id ? 'page' : undefined}><Icon size={18} /><span>{label}</span></button>)}</nav>
    </aside>
    <div className="main-column">
      <header className="topbar"><div className="mobile-brand"><CadenceMark />Cadence</div><div className="topbar-actions">{import.meta.env.DEV && !new URLSearchParams(window.location.search).has('cadencePhonePreview') && <button className="btn btn-ghost btn-sm phone-preview-trigger" onClick={() => setPhonePreviewOpen(true)}><Smartphone size={16} />PHONE PREVIEW</button>}<button className="icon-button" aria-label="Open settings" onClick={() => navigateToPage('manage')}><Settings2 size={18} /></button></div></header>
      <main className="page-content">
        {data.settings.demoMode && <div className="demo-banner" role="status"><div><strong>Sample workspace</strong><span>These are example records. Starting your own vault clears this sample workspace.</span></div><button className="btn btn-ghost btn-sm" onClick={() => { if (window.confirm('Discard the sample workspace and start a blank personal vault?')) void exitDemoMode().then(refresh) }}>Start my vault</button></div>}
        {page === 'today' && <TodayPage data={data} selectedDate={selectedDate} setSelectedDate={setSelectedDate} view={data.settings.todayView} onViewChange={(todayView) => void updateSettings({ todayView })} onOpenSettings={() => setPage('manage')} onLog={persistLog} onToggle={toggleCheck} onCreateHabit={createHabit} onCreateTask={createTask} onCompleteTask={completeTask} onUncompleteTask={uncompleteTask} onUpdateTask={async (task, patch) => { await saveTask({ ...task, ...patch, updatedAt: Date.now() }); await refresh(); offerUndo(`${task.title} updated`, { successMessage: `${task.title} change undone`, run: async () => { await saveTask(task); await refresh() } }) }} onMoveTask={moveTask} onRestoreSkip={restoreSkippedHabit} onDeleteTask={async (task) => { await deleteTask(task.id); await refresh(); offerUndo('Task deleted', { successMessage: 'Task restored', run: async () => { await saveTask(task); await refresh() } }) }} onSaveAreaNote={async (areaId, content) => { await saveAreaNote({ id: `${areaId}:${selectedDate}`, areaId, date: selectedDate, content }); await refresh() }} />}
        {page === 'metrics' && <MetricsPage areas={activeAreas} habits={data.habits} logs={data.logs} tasks={data.tasks} dayBoundaryHour={data.settings.dayBoundaryHour} onViewDate={(date) => { setSelectedDate(date); setPage('today') }} />}
        {page === 'manage' && <ManagePage data={data} onRefresh={refresh} onAddArea={addArea} onSettings={updateSettings} onMessage={setMessage} onWipeData={wipeLocalData} user={user} authReady={authReady} syncing={syncing} syncError={syncError} onMigrate={migrateLegacyAccount} />}
      </main>
      {message && <div className="status-message" role="status"><span>{message}</span>{undoAction && <button type="button" className="undo-button" onClick={() => void performUndo()}>UNDO</button>}<button type="button" aria-label="Dismiss" onClick={() => setMessage('')}><X size={14} /></button></div>}
    </div>
    <nav className="mobile-dock dock dock-md" aria-label="Main navigation">{nav.map(({ id, label, icon: Icon }) => <button key={id} className={page === id ? 'dock-active' : ''} onClick={() => navigateToPage(id)} aria-current={page === id ? 'page' : undefined}><Icon size={19} /><span className="dock-label">{label}</span></button>)}</nav>
    {launchSplash && <LaunchSplash mode={launchSplash} onSkip={skipLaunchSplash} onComplete={finishLaunchSplash} />}
    {phonePreviewOpen && <div className="phone-preview-overlay" role="dialog" aria-modal="true" aria-label="Phone layout preview" onMouseDown={(event) => { if (event.target === event.currentTarget) setPhonePreviewOpen(false) }}><div className="phone-preview-head"><span>LOCAL PHONE PREVIEW</span><button className="btn btn-ghost btn-sm" onClick={() => setPhonePreviewOpen(false)}><X size={16} />CLOSE</button></div><div className="mockup-phone phone-preview-device"><div className="mockup-phone-camera" /><div className="mockup-phone-display"><iframe title="Cadence phone preview" src="/?cadencePhonePreview=1" /></div></div></div>}
  </div>
}

function SetupScreen({ onComplete, onRestore, onDemo }: { onComplete: (areas: Area[], habits: Habit[]) => Promise<void>; onRestore: (snapshot: VaultSnapshot) => Promise<void>; onDemo: () => Promise<void> }) {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [selected, setSelected] = useState<string[]>([])
  const [customName, setCustomName] = useState('')
  const [areas, setAreas] = useState<Area[]>([])
  const [habits, setHabits] = useState<Habit[]>([])
  const [activeArea, setActiveArea] = useState('')
  const [addingHabit, setAddingHabit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [restoreOpen, setRestoreOpen] = useState(false)

  const toggle = (name: string) => setSelected((items) => items.includes(name) ? items.filter((item) => item !== name) : [...items, name])
  const continueSetup = () => {
    const created = selected.map((name, position) => ({ id: newId(), name, color: AREA_COLORS[position % AREA_COLORS.length], position }))
    setAreas(created)
    setActiveArea(created[0]?.id ?? '')
    setStep(2)
  }
  const finish = async () => { setBusy(true); setError(''); try { await onComplete(areas, habits) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not finish setup.') } finally { setBusy(false) } }
  const exploreDemo = async () => { setBusy(true); setError(''); try { await onDemo() } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load the sample workspace.') } finally { setBusy(false) } }
  return <main className="setup-screen">
    <div className="setup-progress" aria-label={`Step ${step} of 3`}><span className={step === 1 ? 'current' : 'complete'}>01 <small>AREAS</small></span><i /><span className={step === 2 ? 'current' : step > 2 ? 'complete' : ''}>02 <small>HABITS</small></span><i /><span className={step === 3 ? 'current' : ''}>03 <small>FUTURE WORK</small></span></div>
    <div className="setup-copy"><CadenceMark /><h1>{step === 1 ? 'Choose your areas.' : step === 2 ? 'Add a first habit.' : 'Native features, later.'}</h1><p className="setup-description">{step === 1 ? 'Start with a blank slate. Add only the areas you want to use.' : step === 2 ? 'Add a habit if you want one. You can also start without habits.' : 'Reminders, haptics, and sounds need native app support. They are not active in this web version.'}</p></div>
    {step === 1 ? <>
      <section className="setup-list" aria-label="Your areas">{selected.map((name, index) => <label className="setup-option" key={name}><input className="checkbox" type="checkbox" checked onChange={() => toggle(name)} /><IconMark color={AREA_COLORS[index % AREA_COLORS.length]} /><span><strong>{name}</strong></span></label>)}
        <form className="setup-custom" onSubmit={(event) => { event.preventDefault(); const name = customName.trim(); if (name && !selected.some((item) => item.toLowerCase() === name.toLowerCase())) setSelected((items) => [...items, name]); setCustomName('') }}><Plus size={16} /><input className="input input-sm" value={customName} onChange={(event) => setCustomName(event.target.value)} placeholder="Name an area" aria-label="Name an area" /><button type="submit" className="btn btn-ghost btn-sm" disabled={!customName.trim()}>Add</button></form>
      </section>
      <div className="setup-actions"><button className="btn btn-primary" onClick={continueSetup}>Continue<ChevronRight size={16} /></button><button className="btn btn-ghost btn-sm" onClick={() => { setAreas([]); setStep(2) }}>Start with no areas</button><button className="btn btn-ghost btn-sm" onClick={() => void exploreDemo()} disabled={busy}>Explore sample data</button><button className="btn btn-ghost btn-sm setup-restore-action" onClick={() => setRestoreOpen(true)}>Use an existing vault</button></div>
    </> : step === 2 ? <>
      <section className="setup-habits"><div className="setup-area-tabs">{areas.map((area) => <button key={area.id} className={`setup-area-tab ${activeArea === area.id ? 'selected' : ''}`} onClick={() => setActiveArea(area.id)}><IconMark color={area.color} />{area.name}</button>)}</div>
        {areas.length > 0 && <div className="setup-first-habit">{habits.filter((habit) => habit.areaId === activeArea).map((habit) => <SwipeReveal key={habit.id} action="Remove" tone="danger" onAction={() => setHabits((items) => items.filter((item) => item.id !== habit.id))}><div className="simple-list-row"><Check size={15} /><span>{habit.name}</span><small>{habit.tracking === 'check' ? 'Done / not done' : habit.unit}</small><button className="icon-button setup-remove" aria-label={`Remove ${habit.name}`} onClick={() => setHabits((items) => items.filter((item) => item.id !== habit.id))}><X size={15} /></button></div></SwipeReveal>)}{addingHabit ? <HabitEditor areaId={activeArea} position={habits.filter((habit) => habit.areaId === activeArea).length} onSave={(habit) => { setHabits((items) => [...items, habit]); setAddingHabit(false) }} onCancel={() => setAddingHabit(false)} submitLabel="Add habit" /> : <button className="btn btn-ghost btn-sm" onClick={() => setAddingHabit(true)}><Plus size={15} />Add a habit</button>}</div>}
        {areas.length === 0 && <p className="empty-inline">No areas or habits yet. You can start with tasks later.</p>}
      </section>
      <div className="setup-actions"><button className="btn btn-primary" onClick={() => setStep(3)}>Continue<ChevronRight size={16} /></button><button className="btn btn-ghost btn-sm" onClick={() => setStep(1)}>Back</button><button className="btn btn-ghost btn-sm" onClick={() => void exploreDemo()} disabled={busy}>Explore sample data</button></div>
    </> : <>
      <section className="setup-reminder future-work-panel"><span className="future-work-badge">FUTURE WORK</span><p>Daily reminders</p><small>Available with a future native app build.</small></section>
      <div className="setup-actions"><button className="btn btn-primary" onClick={() => void finish()} disabled={busy}>{busy ? 'Saving…' : 'Start using Cadence'}<Check size={15} /></button><button className="btn btn-ghost btn-sm" onClick={() => setStep(2)}>Back</button><button className="btn btn-ghost btn-sm" onClick={() => void exploreDemo()} disabled={busy}>Explore sample data</button></div>
    </>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {restoreOpen && <RestoreVaultDialog onClose={() => setRestoreOpen(false)} onRestore={onRestore} />}
    <p className="setup-private">Your records stay on this device.</p>
  </main>
}

function RestoreVaultDialog({ onClose, onRestore }: { onClose: () => void; onRestore: (snapshot: VaultSnapshot) => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [incoming, setIncoming] = useState<VaultSnapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { dialog.current?.showModal() }, [])
  const review = async () => {
    if (!file || !passphrase) return
    setBusy(true)
    setError('')
    try { setIncoming(await decryptVault(file, passphrase)) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not read this vault file.') }
    finally { setBusy(false) }
  }
  const restore = async () => {
    if (!incoming) return
    setBusy(true)
    setError('')
    try { await onRestore(incoming); dialog.current?.close(); onClose() }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not restore this vault.') }
    finally { setBusy(false) }
  }
  return <dialog ref={dialog} className="modal wipe-data-dialog restore-vault-dialog" aria-labelledby="restore-vault-title" onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget && !busy) { dialog.current?.close(); onClose() } }}>
    <div className="modal-box"><h2 id="restore-vault-title">Use an existing vault</h2><p>Choose an encrypted <code>.cadence</code> backup and enter its passphrase. Restoring replaces this device’s current vault and preferences.</p>
      <label className="field"><span>Vault backup</span><input className="file-input file-input-sm" type="file" accept=".cadence,application/vnd.cadence.vault+json" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setIncoming(null); setError('') }} /></label>
      <label className="field"><span>Backup passphrase</span><input className="input input-sm" type="password" autoComplete="current-password" value={passphrase} onChange={(event) => { setPassphrase(event.target.value); setIncoming(null) }} /></label>
      {incoming && <div className="restore-vault-review" role="status"><strong>Backup ready</strong><span>{incoming.areas.length} areas · {incoming.habits.length} habits · {incoming.logs.length} logs · {incoming.tasks.length} tasks</span><small>This backup will replace the current local vault.</small></div>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="restore-vault-footnote">This restores a backup on this device; it does not enable live sync. Legacy account import remains available after setup in Settings.</p>
      <div className="modal-action">{incoming ? <button className="btn btn-error" type="button" disabled={busy} onClick={() => void restore()}>{busy ? 'Restoring…' : 'Replace with this vault'}</button> : <button className="btn btn-primary" type="button" disabled={busy || !file || !passphrase} onClick={() => void review()}>{busy ? 'Checking backup…' : 'Review backup'}</button>}<button className="btn btn-ghost" type="button" disabled={busy} onClick={() => { dialog.current?.close(); onClose() }}>Cancel</button></div>
    </div>
    <form method="dialog" className="modal-backdrop"><button aria-label="Close restore dialog" disabled={busy}>close</button></form>
  </dialog>
}

function HabitEditor({ areaId, position, initial, startsOn, lockTracking = false, onSave, onCancel, submitLabel = 'Save habit' }: { areaId: string; position: number; initial?: Habit; startsOn?: string; lockTracking?: boolean; onSave: (habit: Habit) => void; onCancel: () => void; submitLabel?: string }) {
  const [name, setName] = useState(initial?.name ?? '')
  const [tracking, setTracking] = useState<Habit['tracking']>(initial?.tracking ?? 'check')
  const [unitChoice, setUnitChoice] = useState(initial?.unit && COMMON_UNITS.includes(initial.unit) ? initial.unit : initial?.unit ? 'custom' : 'L')
  const [customUnit, setCustomUnit] = useState(initial?.unit && !COMMON_UNITS.includes(initial.unit) ? initial.unit : '')
  const [scheduleType, setScheduleType] = useState<HabitSchedule['type']>(initial?.schedule.type ?? 'none')
  const [days, setDays] = useState<number[]>(initial?.schedule.type === 'days' ? initial.schedule.days : [])
  const [weeklyCount, setWeeklyCount] = useState(initial?.schedule.type === 'weekly' ? String(initial.schedule.count) : '3')
  const [targetKind, setTargetKind] = useState<'none' | HabitTarget['kind']>(initial?.target?.kind ?? 'none')
  const [targetMin, setTargetMin] = useState(initial?.target ? String(initial.target.min) : '')
  const [targetMax, setTargetMax] = useState(initial?.target?.kind === 'range' ? String(initial.target.max) : '')
  const [note, setNote] = useState(initial?.note ?? '')

  const save = (event: FormEvent) => {
    event.preventDefault()
    const schedule: HabitSchedule = scheduleType === 'days' ? { type: 'days', days } : scheduleType === 'weekly' ? { type: 'weekly', count: Math.min(7, Math.max(1, Number(weeklyCount) || 1)) } : { type: scheduleType }
    let target: HabitTarget | null = null
    if (tracking === 'number' && targetKind === 'minimum' && targetMin !== '') target = { kind: 'minimum', min: Number(targetMin) }
    if (tracking === 'number' && targetKind === 'range' && targetMin !== '' && targetMax !== '') target = { kind: 'range', min: Number(targetMin), max: Number(targetMax) }
    onSave({ id: initial?.id ?? newId(), areaId, name: name.trim(), tracking, unit: tracking === 'number' ? (unitChoice === 'custom' ? customUnit.trim() : unitChoice) : '', target, schedule, startsOn: initial?.startsOn ?? startsOn ?? todayKey(), note: note.trim(), position, archivedAt: initial?.archivedAt })
  }

  const dayNames = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
  return <form className="habit-editor" onSubmit={save}>
    <label className="field"><span>Habit name</span><input className="input input-sm" value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Mobility" required /></label>
    <div className="field-grid"><label className="field"><span>Track as</span><select className="select select-sm" value={tracking} disabled={lockTracking} onChange={(event) => setTracking(event.target.value as Habit['tracking'])}><option value="check">Done / not done</option><option value="number">Number with a unit</option></select></label>{tracking === 'number' && <label className="field"><span>Unit</span><select className="select select-sm" value={unitChoice} onChange={(event) => setUnitChoice(event.target.value)} disabled={lockTracking}><optgroup label="Volume">{['L', 'mL', 'cups', 'oz'].map((unit) => <option key={unit} value={unit}>{unit}</option>)}</optgroup><optgroup label="Time">{['hours', 'minutes', 'seconds'].map((unit) => <option key={unit} value={unit}>{unit}</option>)}</optgroup><optgroup label="Count">{['pages', 'sessions', 'reps', 'steps', 'times'].map((unit) => <option key={unit} value={unit}>{unit}</option>)}</optgroup><optgroup label="Distance">{['km', 'miles'].map((unit) => <option key={unit} value={unit}>{unit}</option>)}</optgroup><optgroup label="Weight">{['kg', 'lb'].map((unit) => <option key={unit} value={unit}>{unit}</option>)}</optgroup><option value="custom">Custom unit…</option></select></label>}</div>
    {tracking === 'number' && unitChoice === 'custom' && <label className="field"><span>Custom unit</span><input className="input input-sm" value={customUnit} onChange={(event) => setCustomUnit(event.target.value)} placeholder="e.g. bottles" required disabled={lockTracking} /></label>}
    {lockTracking && <small className="field-hint">Measurement is fixed once a habit has history. Create a new habit to track a different measure.</small>}
    <label className="field"><span>Schedule</span><select className="select select-sm" value={scheduleType} onChange={(event) => setScheduleType(event.target.value as HabitSchedule['type'])}><option value="none">No schedule</option><option value="daily">Every day</option><option value="days">Selected days</option><option value="weekly">Times per week</option></select></label>
    {scheduleType === 'days' && <div className="weekday-picker" role="group" aria-label="Choose weekdays">{dayNames.map((day, index) => <button type="button" key={`${day}-${index}`} className={days.includes(index) ? 'selected' : ''} aria-pressed={days.includes(index)} onClick={() => setDays((items) => items.includes(index) ? items.filter((item) => item !== index) : [...items, index])}>{day}</button>)}</div>}
    {scheduleType === 'days' && days.length === 0 && <small className="field-hint">Choose at least one day.</small>}
    {scheduleType === 'weekly' && <label className="field"><span>Times per week</span><input className="input input-sm short-number" type="number" min="1" max="7" value={weeklyCount} onChange={(event) => setWeeklyCount(event.target.value)} /></label>}
    {tracking === 'number' && <>
      <label className="field"><span>Target <small>optional</small></span><select className="select select-sm" value={targetKind} onChange={(event) => setTargetKind(event.target.value as typeof targetKind)}><option value="none">No target</option><option value="minimum">At least</option><option value="range">Within a range</option></select></label>
      {targetKind !== 'none' && <div className="target-fields"><label className="field"><span>{targetKind === 'minimum' ? 'Minimum' : 'From'}</span><input className="input input-sm" type="number" min="0" step="any" value={targetMin} onChange={(event) => setTargetMin(event.target.value)} required /></label>{targetKind === 'range' && <label className="field"><span>To</span><input className="input input-sm" type="number" min="0" step="any" value={targetMax} onChange={(event) => setTargetMax(event.target.value)} required /></label>}</div>}
    </>}
    <label className="field"><span>Note <small>optional</small></span><textarea className="textarea textarea-sm" rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder="A reminder about this habit" /></label>
    <div className="form-actions"><button className="btn btn-primary btn-sm" type="submit" disabled={!name.trim() || (tracking === 'number' && unitChoice === 'custom' && !customUnit.trim()) || (scheduleType === 'days' && days.length === 0) || (targetKind === 'range' && targetMax !== '' && targetMin !== '' && Number(targetMax) < Number(targetMin))}>{submitLabel}</button><button className="btn btn-ghost btn-sm" type="button" onClick={onCancel}>Cancel</button></div>
  </form>
}

function TodayPage({ data, selectedDate, setSelectedDate, view, onViewChange, onOpenSettings, onLog, onToggle, onCreateHabit, onCreateTask, onCompleteTask, onUncompleteTask, onUpdateTask, onMoveTask, onRestoreSkip, onDeleteTask, onSaveAreaNote }: {
  data: AppData; selectedDate: string; setSelectedDate: (date: string) => void; view: TodayView; onViewChange: (view: TodayView) => void; onOpenSettings: () => void
  onLog: (habit: Habit, value: true | number, note: string, date?: string) => Promise<void>
  onToggle: (habit: Habit, date?: string) => Promise<void>; onCreateHabit: (habit: Habit) => Promise<Habit>
  onCreateTask: (areaId: string, title: string, date?: string, habit?: Habit, options?: TaskOptions) => Promise<void>; onCompleteTask: (task: TrackingTask, value: true | number, note?: string) => Promise<void>; onUncompleteTask: (task: TrackingTask) => Promise<void>; onUpdateTask: (task: TrackingTask, patch: Partial<TrackingTask>) => Promise<void>; onMoveTask: (task: TrackingTask, areaId: string, position: number) => Promise<void>; onDeleteTask: (task: TrackingTask) => void
  onRestoreSkip: (skip: HabitSkip) => Promise<void>
  onSaveAreaNote: (areaId: string, content: string) => void
}) {
  const [deckCurrentId, setDeckCurrentId] = useState<string | null>(null)
  const [deckSwipe, setDeckSwipe] = useState<'left' | 'right' | null>(null)
  const [deckExitAreaId, setDeckExitAreaId] = useState<string | null>(null)
  const [deckReordering, setDeckReordering] = useState(false)
  const deckClearTimer = useRef<number | null>(null)
  const deckTransitioning = useRef(false)
  const deckGesture = useRef<{ x: number; y: number; pointerId: number; dragging: boolean } | null>(null)
  const suppressDeckClick = useRef(false)
  const [showDone, setShowDone] = useState(false)
  const [monthOpen, setMonthOpen] = useState(false)
  const [planOpen, setPlanOpen] = useState(false)
  const [monthCursor, setMonthCursor] = useState(selectedDate.slice(0, 7))
  const carouselRef = useRef<HTMLDivElement>(null)
  const carouselFrame = useRef<number | null>(null)
  const carouselRevealTimer = useRef<number | null>(null)
  const pendingCarouselArea = useRef<string | null>(null)
  const activeCardRef = useRef(0)
  const [activeCard, setActiveCard] = useState(0)
  const [finishingAreas, setFinishingAreas] = useState<Set<string>>(new Set())
  const [showFinale, setShowFinale] = useState(false)
  const finaleTimer = useRef<number | null>(null)
  const previousAreaStatus = useRef<{ date: string; status: Map<string, boolean> }>({ date: '', status: new Map() })
  const touchStart = useRef<number | null>(null)
  const today = todayKey(data.settings.dayBoundaryHour)
  const isToday = selectedDate === today
  const isFuture = selectedDate > today
  const dayLogs = data.logs.filter((log) => {
    if (log.date !== selectedDate) return false
    const habit = data.habits.find((item) => item.id === log.habitId)
    return !habit || isValidHabitValue(habit, log.value)
  })
  const dayTasks: TrackingTask[] = data.tasks.filter((task) => task.date === selectedDate).map((task): TrackingTask => {
    const habit = task.habitId ? data.habits.find((item) => item.id === task.habitId) : undefined
    if (!task.completedAt || !habit || isValidHabitValue(habit, task.value)) return task
    const { completedAt: _completedAt, ...pendingTask } = task
    return pendingTask
  }).sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) || a.createdAt - b.createdAt)
  const localNow = new Date()
  const localTime = `${String(localNow.getHours()).padStart(2, '0')}:${String(localNow.getMinutes()).padStart(2, '0')}`
  const nowTaskId = isToday ? [...dayTasks].filter((task) => task.time && !task.completedAt && task.time >= localTime).sort((a, b) => a.time!.localeCompare(b.time!))[0]?.id : undefined
  const daySkips = data.skips.filter((skip) => skip.date === selectedDate)
  const loggedHabits = new Set([...dayLogs.map((log) => log.habitId), ...dayTasks.filter((task) => task.completedAt && task.habitId).map((task) => task.habitId!)])
  const scheduledForDay = (habit: Habit, date: string) => {
    if (date < habit.startsOn || habit.archivedAt && date > habit.archivedAt.slice(0, 10)) return false
    if (habit.schedule.type !== 'weekly') return isHabitScheduledOn(habit, date)
    const startOfWeek = weekStart(date, 1)
    const loggedDates = new Set([...data.logs.filter((log) => log.habitId === habit.id && log.date >= startOfWeek && log.date <= shiftDate(startOfWeek, 6) && isValidHabitValue(habit, log.value)).map((log) => log.date), ...data.tasks.filter((task) => task.habitId === habit.id && task.completedAt && task.date >= startOfWeek && task.date <= shiftDate(startOfWeek, 6) && isValidHabitValue(habit, task.value)).map((task) => task.date)])
    return loggedDates.size < habit.schedule.count
  }
  const dayHabits = data.habits.filter((habit) => !habit.archivedAt && scheduledForDay(habit, selectedDate) && !daySkips.some((skip) => skip.habitId === habit.id))
  const visibleAreas = data.areas.filter((area) => !area.archivedAt || dayLogs.some((log) => log.areaId === area.id) || dayTasks.some((task) => task.areaId === area.id) || daySkips.some((skip) => data.habits.find((habit) => habit.id === skip.habitId)?.areaId === area.id))
  const entries = visibleAreas.map((area) => {
    const habits = data.habits.filter((habit) => habit.areaId === area.id && !habit.archivedAt)
    const tasks = dayTasks.filter((task) => task.areaId === area.id)
    const standaloneHabits = dayHabits.filter((habit) => habit.areaId === area.id && !tasks.some((task) => task.habitId === habit.id))
    const ghosts = standaloneHabits.filter((habit) => !loggedHabits.has(habit.id))
    const doneStandalone = standaloneHabits.filter((habit) => loggedHabits.has(habit.id))
    const count = tasks.length + standaloneHabits.length
    const done = tasks.filter((task) => task.completedAt).length + doneStandalone.length
    const finished = count > 0 && done === count
    return { area, habits, tasks, ghosts, doneStandalone, finished, note: data.areaNotes.find((item) => item.areaId === area.id && item.date === selectedDate)?.content ?? '' }
  }).filter(({ tasks, ghosts, doneStandalone }) => tasks.length > 0 || ghosts.length > 0 || doneStandalone.length > 0)
  const incomplete = entries.filter((item) => !item.finished)
  const complete = entries.filter((item) => item.finished)
  const shownEntries = view === 'list' ? entries : showDone ? complete : entries.filter((item) => !item.finished || finishingAreas.has(item.area.id))
  const selectedDeckIndex = shownEntries.findIndex((entry) => entry.area.id === deckCurrentId)
  const deckAreaIndex = selectedDeckIndex >= 0 ? selectedDeckIndex : 0
  const shownEntryIds = shownEntries.map((entry) => entry.area.id).join('|')
  const deckSelection = useRef<{ ids: string[]; currentId: string | null }>({ ids: [], currentId: null })
  useLayoutEffect(() => {
    const ids = shownEntryIds ? shownEntryIds.split('|') : []
    const previous = deckSelection.current
    if (deckCurrentId && ids.includes(deckCurrentId)) {
      deckSelection.current = { ids, currentId: deckCurrentId }
      return
    }
    let selectedId = null
    if (previous.currentId) {
      const oldIndex = previous.ids.indexOf(previous.currentId)
      selectedId = previous.ids.slice(oldIndex + 1).find((id) => ids.includes(id)) ?? previous.ids.slice(0, Math.max(oldIndex, 0)).reverse().find((id) => ids.includes(id)) ?? null
    }
    selectedId ??= ids[0] ?? null
    if (selectedId !== deckCurrentId) setDeckCurrentId(selectedId)
    deckSelection.current = { ids, currentId: selectedId }
  }, [shownEntryIds, deckCurrentId])
  const deckEntries = shownEntries.length ? [...shownEntries.slice(deckAreaIndex), ...shownEntries.slice(0, deckAreaIndex)] : []
  const displayedEntries = view === 'deck' ? deckEntries.slice(0, 3) : shownEntries
  const totalTasks = entries.reduce((sum, item) => sum + item.tasks.length + item.ghosts.length + item.doneStandalone.length, 0)
  const doneTasks = entries.reduce((sum, item) => sum + item.tasks.filter((task) => task.completedAt).length + item.doneStandalone.length, 0)
  const heading = isToday ? 'Today' : formatDate(selectedDate, { weekday: 'long' })
  const dates = Array.from({ length: 7 }, (_, index) => shiftDate(selectedDate, index - 3))
  const moveDay = (delta: number) => setSelectedDate(shiftDate(selectedDate, delta))
  const moveDeck = (delta: number) => {
    if (!shownEntries.length) return
    const ids = shownEntries.map((entry) => entry.area.id)
    const next = (deckAreaIndex + delta + ids.length) % ids.length
    const nextId = ids[next] ?? null
    deckSelection.current = { ids, currentId: nextId }
    setDeckCurrentId(nextId)
  }
  const dragDeckCard = (x: number, y: number) => {
    const start = deckGesture.current
    const root = document.querySelector<HTMLElement>('.area-list-deck')
    const card = root?.querySelector<HTMLElement>('.area-section')
    if (!start || !root || !card || deckSwipe) return
    const dx = x - start.x
    const dy = y - start.y
    if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.15) return
    root.classList.add('is-dragging')
    card.style.transform = `translate3d(${dx}px, 0, 0) rotate(${Math.max(-5, Math.min(5, dx / 24))}deg)`
  }
  const finishDeckGesture = (x: number, y: number) => {
    const start = deckGesture.current
    const root = document.querySelector<HTMLElement>('.area-list-deck')
    const card = root?.querySelector<HTMLElement>('.area-section')
    if (!start || !root || !card) return
    const dx = x - start.x
    const dy = y - start.y
    const committed = start.dragging && Math.abs(dx) >= Math.max(56, root.clientWidth * .22) && Math.abs(dx) > Math.abs(dy) * 1.15
    root.classList.remove('is-dragging')
    card.style.transform = ''
    deckGesture.current = null
    if (start.dragging) {
      suppressDeckClick.current = true
      window.setTimeout(() => { suppressDeckClick.current = false }, 0)
    }
    if (committed) swipeDeck(dx < 0 ? 1 : -1)
  }
  useEffect(() => () => {
    if (carouselFrame.current !== null) window.cancelAnimationFrame(carouselFrame.current)
    if (carouselRevealTimer.current !== null) window.clearTimeout(carouselRevealTimer.current)
    if (deckClearTimer.current !== null) window.clearTimeout(deckClearTimer.current)
    if (finaleTimer.current !== null) window.clearTimeout(finaleTimer.current)
  }, [])
  const swipeDeck = (delta: number) => {
    if (deckTransitioning.current || shownEntries.length < 2) return
    if (deckClearTimer.current !== null) window.clearTimeout(deckClearTimer.current)
    deckTransitioning.current = true
    setDeckExitAreaId(shownEntries[deckAreaIndex]?.area.id ?? null)
    setDeckSwipe(delta < 0 ? 'left' : 'right')
    deckClearTimer.current = window.setTimeout(() => {
      moveDeck(delta)
      setDeckSwipe(null)
      setDeckExitAreaId(null)
      setDeckReordering(true)
      window.requestAnimationFrame(() => setDeckReordering(false))
      deckTransitioning.current = false
      deckClearTimer.current = null
    }, 300)
  }
  const onCarouselScroll = () => {
    const root = carouselRef.current
    if (!root) return
    if (carouselFrame.current !== null) return
    carouselFrame.current = window.requestAnimationFrame(() => {
    carouselFrame.current = null
    const currentRoot = carouselRef.current
    if (!currentRoot) return
    const center = currentRoot.getBoundingClientRect().left + currentRoot.clientWidth / 2
    let nearest = 0
    let distance = Number.POSITIVE_INFINITY
    Array.from(currentRoot.children).forEach((child, index) => {
      const rect = child.getBoundingClientRect()
      const next = Math.abs(rect.left + rect.width / 2 - center)
      if (next < distance) { nearest = index; distance = next }
    })
    if (activeCardRef.current !== nearest) { activeCardRef.current = nearest; setActiveCard(nearest) }
    })
  }
  const jumpToCard = (index: number) => {
    const root = carouselRef.current
    const card = root?.children[index] as HTMLElement | undefined
    if (!root || !card) return
    root.scrollTo({ left: card.offsetLeft - (root.clientWidth - card.clientWidth) / 2, behavior: data.settings.motion === 'off' ? 'instant' : 'smooth' })
    setActiveCard(index)
    activeCardRef.current = index
  }
  const monthStart = new Date(`${monthCursor}-01T12:00:00`)
  const monthDays = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0).getDate()
  const weekStartsOn = 1
  const monthOffset = (monthStart.getDay() - weekStartsOn + 7) % 7
  const weekdayLabels = Array.from({ length: 7 }, (_, index) => ['S', 'M', 'T', 'W', 'T', 'F', 'S'][(index + weekStartsOn) % 7]!)
  const monthCells = [...Array.from({ length: monthOffset }, () => null), ...Array.from({ length: monthDays }, (_, index) => `${monthCursor}-${String(index + 1).padStart(2, '0')}`)]
  const openMonth = () => { setMonthCursor(selectedDate.slice(0, 7)); setMonthOpen(true) }
  const onHeaderTouchEnd = (event: TouchEvent) => {
    if (touchStart.current === null) return
    const delta = (event.changedTouches[0]?.clientX ?? touchStart.current) - touchStart.current
    if (Math.abs(delta) > 55) moveDay(delta < 0 ? 1 : -1)
    touchStart.current = null
  }
  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.target instanceof HTMLElement && event.target.closest('input,textarea,select,[contenteditable="true"]')) return
      if (event.key === '[') { event.preventDefault(); moveDay(-1) }
      else if (event.key === ']') { event.preventDefault(); if (selectedDate < today) moveDay(1) }
    }
    window.addEventListener('keydown', onShortcut)
    return () => window.removeEventListener('keydown', onShortcut)
  }, [selectedDate, today])

  useLayoutEffect(() => {
    const firstAreaId = shownEntries[0]?.area.id ?? null
    setDeckCurrentId(firstAreaId)
    setShowDone(false)
    setActiveCard(0)
    activeCardRef.current = 0
    setShowFinale(false)
    setFinishingAreas(new Set())
    setDeckSwipe(null)
    setDeckExitAreaId(null)
    deckTransitioning.current = false
    deckGesture.current = null
    if (finaleTimer.current !== null) window.clearTimeout(finaleTimer.current)
    finaleTimer.current = null
    if (carouselRevealTimer.current !== null) window.clearTimeout(carouselRevealTimer.current)
    if (deckClearTimer.current !== null) window.clearTimeout(deckClearTimer.current)
    pendingCarouselArea.current = null
    const ids = shownEntries.map((entry) => entry.area.id)
    deckSelection.current = { ids, currentId: firstAreaId }
    document.querySelectorAll<HTMLElement>('.area-list .area-section').forEach((card) => {
      card.style.removeProperty('transform')
      card.style.removeProperty('opacity')
      card.style.removeProperty('transition')
    })
  }, [selectedDate, view])
  useLayoutEffect(() => {
    const previous = previousAreaStatus.current
    const next = new Map(entries.map((item) => [item.area.id, item.finished]))
    const canAnimate = data.settings.motion !== 'off' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches && (view !== 'list' || data.settings.motion === 'lively' && (data.settings.celebrationsEnabled ?? true))
    if (previous.date === selectedDate && selectedDate === today && canAnimate) {
      const justFinished = [...next].filter(([id, done]) => done && previous.status.get(id) === false).map(([id]) => id)
      if (justFinished.length) setFinishingAreas((current) => new Set([...current, ...justFinished]))
    }
    previousAreaStatus.current = { date: selectedDate, status: next }
  }, [entries, selectedDate, today, data.settings.motion, data.settings.celebrationsEnabled, view])
  const finishAreaAnimation = (areaId: string) => {
    if (view === 'cards') {
      const root = carouselRef.current
      const cards = Array.from(root?.querySelectorAll<HTMLElement>('.area-section') ?? [])
      const index = cards.findIndex((card) => card.dataset.areaId === areaId)
      pendingCarouselArea.current = pendingCarouselArea.current ?? (index >= 0 && cards.length > 1 ? cards[(index + 1) % cards.length]?.dataset.areaId ?? null : null)
    }
    setFinishingAreas((current) => { const next = new Set(current); next.delete(areaId); return next })
    const allDone = entries.length > 0 && entries.every((item) => item.finished)
    if (allDone && selectedDate === today && data.settings.motion === 'lively' && (data.settings.celebrationsEnabled ?? true)) {
      if (finaleTimer.current !== null) window.clearTimeout(finaleTimer.current)
      setShowFinale(true)
      finaleTimer.current = window.setTimeout(() => { setShowFinale(false); finaleTimer.current = null }, 3400)
    }
  }
  const beginAreaFinishAnimation = (areaId: string) => {
    if (!isToday || data.settings.motion === 'off' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    if (view === 'list' && (data.settings.motion !== 'lively' || !(data.settings.celebrationsEnabled ?? true))) return
    if (view === 'cards') {
      const root = carouselRef.current
      const cards = Array.from(root?.querySelectorAll<HTMLElement>('.area-section') ?? [])
      const index = cards.findIndex((card) => card.dataset.areaId === areaId)
      const nextAreaId = index >= 0 && cards.length > 1 ? cards[(index + 1) % cards.length]?.dataset.areaId ?? null : null
      pendingCarouselArea.current = nextAreaId
      if (carouselRevealTimer.current !== null) window.clearTimeout(carouselRevealTimer.current)
      if (root && nextAreaId) {
        const revealDelay = data.settings.motion === 'lively' && (data.settings.celebrationsEnabled ?? true) ? 360 : 0
        carouselRevealTimer.current = window.setTimeout(() => {
          carouselRevealTimer.current = null
          const nextCard = Array.from(root.querySelectorAll<HTMLElement>('.area-section')).find((card) => card.dataset.areaId === nextAreaId)
          if (nextCard) root.scrollTo({ left: nextCard.offsetLeft - (root.clientWidth - nextCard.clientWidth) / 2, behavior: 'smooth' })
        }, revealDelay)
      }
    }
    setFinishingAreas((current) => new Set([...current, areaId]))
  }
  useEffect(() => { const root = carouselRef.current; if (root && view === 'cards') onCarouselScroll() }, [view, shownEntries.length])
  useLayoutEffect(() => {
    const areaId = pendingCarouselArea.current
    const root = carouselRef.current
    if (view !== 'cards' || !areaId || !root) return
    const cards = Array.from(root.querySelectorAll<HTMLElement>('.area-section'))
    const card = cards.find((item) => item.dataset.areaId === areaId)
    if (!card) return
    pendingCarouselArea.current = null
    root.scrollTo({ left: card.offsetLeft - (root.clientWidth - card.clientWidth) / 2, behavior: 'instant' })
    const index = cards.indexOf(card)
    activeCardRef.current = index
    setActiveCard(index)
  }, [view, shownEntries.length])

  return <>
    <section className="today-heading" onTouchStart={(event) => { touchStart.current = event.touches[0]?.clientX ?? null }} onTouchEnd={onHeaderTouchEnd}>
      <div className="heading-line"><div><h1>{heading}</h1><button className="date-line date-open" type="button" onClick={openMonth}>{formatDate(selectedDate)} <CalendarDays size={16} /></button>{!isToday && <span className={`date-state ${isFuture ? 'is-planning' : 'is-backfill'}`}>{isFuture ? 'PLANNING' : 'BACKFILLING'}</span>}</div><div className="date-actions"><button className="icon-button" aria-label="Previous day" onClick={() => moveDay(-1)}><ChevronLeft size={20} /></button><button className="icon-button" aria-label="Choose date" onClick={openMonth}><CalendarDays size={18} /></button><button className="icon-button" aria-label="Next day" disabled={selectedDate >= today} onClick={() => moveDay(1)}><ChevronRight size={20} /></button></div></div>
      <div className="week-strip" role="group" aria-label="Choose day">{dates.map((date) => {
        const logs = data.logs.filter((log) => log.date === date)
        const tasks = data.tasks.filter((task) => task.date === date)
        const scheduled = data.habits.filter((habit) => scheduledForDay(habit, date) && !data.skips.some((skip) => skip.habitId === habit.id && skip.date === date))
        const count = new Set([...logs.map((log) => log.habitId), ...tasks.filter((task) => task.completedAt && task.habitId).map((task) => task.habitId!)]).size
        const level = scheduled.length ? count / scheduled.length : tasks.length ? tasks.filter((task) => task.completedAt).length / tasks.length : -1
        return <button key={date} className={`${date === selectedDate ? 'is-selected' : ''} ${date === today ? 'is-today' : ''}`} aria-pressed={date === selectedDate} aria-label={`${formatDate(date, { weekday: 'long', month: 'long', day: 'numeric' })}${level >= 0 ? `, ${Math.round(level * 100)} percent complete` : ', nothing scheduled'}`} onClick={() => setSelectedDate(date)}><span>{formatDate(date, { weekday: 'short' }).slice(0, 2).toUpperCase()}</span><strong>{date.slice(-2)}</strong><i className={level < 0 ? 'pip hollow' : level >= 1 ? 'pip full' : level > 0 ? 'pip partial' : 'pip'} /></button>
      })}</div>
      <div className="day-summary"><span>{doneTasks} / {totalTasks} done</span><span className="summary-divider" /><span>{loggedHabits.size} HABIT {loggedHabits.size === 1 ? 'LOG' : 'LOGS'}</span>{totalTasks > 0 && doneTasks === totalTasks && <strong className="all-in-rhythm"><span>ALL IN RHYTHM</span>{isToday && data.settings.motion !== 'off' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches && <span className="all-done-wave" aria-label="Completion soundwave">{[8, 14, 19, 19, 14, 8].map((height, index) => <i key={index} style={{ '--bar-height': `${height}px`, '--bar-index': index } as CSSProperties} />)}</span>}</strong>}</div>
      <div className="day-view-switch" role="group" aria-label="Today layout">{(['list', 'cards', 'deck'] as const).map((option) => <button key={option} className={`btn btn-xs ${view === option ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={view === option} onClick={() => onViewChange(option)}>{option.toUpperCase()}</button>)}</div>
    </section>
    {view !== 'list' && <div className="area-filter-switch" role="group" aria-label="Filter areas"><button className={`btn btn-xs ${!showDone ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={!showDone} onClick={() => setShowDone(false)}>TO DO · {incomplete.length}</button><button className={`btn btn-xs ${showDone ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={showDone} onClick={() => setShowDone(true)}>DONE · {complete.length}</button></div>}
    <div
      ref={view === 'cards' ? carouselRef : undefined}
      onScroll={view === 'cards' ? onCarouselScroll : undefined}
      className={`area-list ${view === 'cards' ? 'area-list-cards' : ''} ${view === 'deck' ? `area-list-deck ${deckSwipe ? `is-swiping-${deckSwipe}` : ''} ${deckReordering ? 'is-reordering' : ''}` : ''}`}
      onPointerDown={view === 'deck' ? (event) => {
        if (!event.isPrimary || event.button !== 0 || deckSwipe) return
        deckGesture.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId, dragging: false }
      } : undefined}
      onPointerMove={view === 'deck' ? (event) => {
        const start = deckGesture.current
        if (!start || start.pointerId !== event.pointerId) return
        const dx = event.clientX - start.x
        const dy = event.clientY - start.y
        if (!start.dragging) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return
          if (Math.abs(dx) <= Math.abs(dy) * 1.15) { deckGesture.current = null; return }
          start.dragging = true
          try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Pointer ended before capture. */ }
        }
        event.preventDefault()
        dragDeckCard(event.clientX, event.clientY)
      } : undefined}
      onPointerUp={view === 'deck' ? (event) => { if (deckGesture.current?.pointerId === event.pointerId) finishDeckGesture(event.clientX, event.clientY) } : undefined}
      onPointerCancel={view === 'deck' ? () => {
        const card = document.querySelector<HTMLElement>('.area-list-deck .area-section')
        document.querySelector('.area-list-deck')?.classList.remove('is-dragging')
        if (card) card.style.transform = ''
        deckGesture.current = null
      } : undefined}
      onClickCapture={view === 'deck' ? (event) => {
        if (!suppressDeckClick.current) return
        event.preventDefault()
        event.stopPropagation()
        suppressDeckClick.current = false
      } : undefined}
      onKeyDown={(event) => { if (view === 'deck' && event.key === 'ArrowLeft') swipeDeck(-1); if (view === 'deck' && event.key === 'ArrowRight') swipeDeck(1) }}
      tabIndex={view === 'deck' ? 0 : undefined}
      aria-label={view === 'deck' ? 'Area deck. Use left and right arrow keys to navigate.' : undefined}
    >
      {displayedEntries.map(({ area, habits, tasks, ghosts, note, finished }, index) => <AreaSection key={area.id} area={area} areas={data.areas.filter((item) => !item.archivedAt)} allHabits={data.habits.filter((item) => !item.archivedAt)} habits={habits} dayLogs={dayLogs.filter((log) => !tasks.some((task) => task.habitId === log.habitId))} selectedDate={selectedDate} tasks={dayTasks} nowTaskId={nowTaskId} skips={daySkips} note={note} ghostHabits={ghosts} isFuture={isFuture} isToday={isToday} isFinished={finished} isFinishing={finishingAreas.has(area.id)} celebrations={data.settings.celebrationsEnabled ?? true} motion={data.settings.motion} isCurrentCard={view === 'cards' && index === activeCard} isDeck={view === 'deck'} deckExitDirection={view === 'deck' && deckExitAreaId === area.id ? deckSwipe : null} isListView={view === 'list'} areaIndex={index} onAreaWillFinish={beginAreaFinishAnimation} onAreaFinishEnd={finishAreaAnimation} swipeTasks={view === 'list'} reorderTasks={view === 'list'} onLog={onLog} onToggle={onToggle} onCreateHabit={onCreateHabit} onCreateTask={onCreateTask} onCompleteTask={onCompleteTask} onUncompleteTask={onUncompleteTask} onUpdateTask={onUpdateTask} onMoveTask={onMoveTask} onRestoreSkip={onRestoreSkip} onDeleteTask={onDeleteTask} onSaveAreaNote={onSaveAreaNote} />)}
      {shownEntries.length === 0 && <div className="empty-state"><CadenceMark /><h2>{showDone ? 'Nothing finished yet' : totalTasks === 0 ? 'Nothing planned' : 'All in rhythm'}</h2><p>{showDone ? 'Finished areas will collect here.' : 'Add a task or log a scheduled habit to start the day.'}</p>{!showDone && totalTasks === 0 && <button className="btn btn-primary" onClick={() => data.areas.some((area) => !area.archivedAt) ? setPlanOpen(true) : onOpenSettings()}>{data.areas.some((area) => !area.archivedAt) ? 'PLAN TODAY' : 'ADD AN AREA'}</button>}</div>}
    </div>
    {view === 'deck' && shownEntries.length > 0 && <div className="deck-controls"><button className="icon-button" aria-label="Previous area" onClick={() => swipeDeck(-1)}><ChevronLeft size={17} /></button><span>{shownEntries[deckAreaIndex]?.area.name} · {deckAreaIndex + 1} OF {shownEntries.length}<small>Swipe the card left or right</small></span><button className="icon-button" aria-label="Next area" onClick={() => swipeDeck(1)}><ChevronRight size={17} /></button></div>}
    {view === 'cards' && shownEntries.length > 1 && <div className="carousel-dots" role="group" aria-label="Choose area card">{shownEntries.map(({ area }, index) => <button key={area.id} className={activeCard === index ? 'selected' : ''} aria-label={`${area.name}, card ${index + 1} of ${shownEntries.length}`} aria-pressed={activeCard === index} onClick={() => jumpToCard(index)} />)}</div>}
    {view !== 'list' && !showDone && <div className="tray"><span className="k">DONE</span>{complete.length ? complete.map(({ area }) => <button key={area.id} onClick={async () => { const doneTask = dayTasks.filter((task) => task.areaId === area.id && task.completedAt).sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))[0]; if (doneTask) await onUncompleteTask(doneTask); else { const habit = dayHabits.find((item) => item.areaId === area.id && dayLogs.some((log) => log.habitId === item.id)); if (habit) await onToggle(habit, selectedDate) } }}>{area.name} ✓</button>) : <span className="label-caps">Nothing yet</span>}</div>}
    {monthOpen && <div className="month-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setMonthOpen(false) }}><section className="month-sheet" role="dialog" aria-modal="true" aria-label="Choose date"><header><button className="icon-button" aria-label="Previous month" onClick={() => { const date = new Date(`${monthCursor}-01T12:00:00`); date.setMonth(date.getMonth() - 1); setMonthCursor(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`) }}><ChevronLeft size={19} /></button><h2>{new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(monthStart)}</h2><button className="icon-button" aria-label="Next month" onClick={() => { const date = new Date(`${monthCursor}-01T12:00:00`); date.setMonth(date.getMonth() + 1); setMonthCursor(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`) }}><ChevronRight size={19} /></button><button className="icon-button" aria-label="Close calendar" onClick={() => setMonthOpen(false)}><X size={18} /></button></header><div className="month-grid">{weekdayLabels.map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}{monthCells.map((date, index) => {
      if (!date) return <i key={`blank-${index}`} />
      const scheduled = data.habits.filter((habit) => scheduledForDay(habit, date) && !data.skips.some((skip) => skip.habitId === habit.id && skip.date === date))
      const done = new Set([...data.logs.filter((log) => log.date === date).map((log) => log.habitId), ...data.tasks.filter((task) => task.date === date && task.completedAt && task.habitId).map((task) => task.habitId!)])
      const count = scheduled.filter((habit) => done.has(habit.id)).length
      const planned = data.tasks.filter((task) => task.date === date)
      const level = scheduled.length ? count / scheduled.length : planned.length ? planned.filter((task) => task.completedAt).length / planned.length : -1
      const pip = level < 0 ? 'pip hollow' : level >= 1 ? 'pip full' : level > 0 ? 'pip partial' : 'pip'
      return <button key={date} disabled={date > today} className={date === selectedDate ? 'is-selected' : ''} onClick={() => { setSelectedDate(date); setMonthOpen(false) }}>{Number(date.slice(-2))}<i className={pip} /></button>
    })}</div><button className="btn btn-primary btn-block" onClick={() => { setSelectedDate(today); setMonthOpen(false) }}>GO TO TODAY</button></section></div>}
    {planOpen && <TaskPanel areaId={data.areas.find((area) => !area.archivedAt)!.id} areas={data.areas.filter((area) => !area.archivedAt)} allHabits={data.habits.filter((habit) => !habit.archivedAt)} habits={data.habits.filter((habit) => !habit.archivedAt)} selectedDate={selectedDate} onClose={() => setPlanOpen(false)} onCreateTask={onCreateTask} onCreateHabit={onCreateHabit} />}
    {showFinale && <button className="completion-finale" aria-label="Close celebration" onClick={() => { if (finaleTimer.current !== null) window.clearTimeout(finaleTimer.current); finaleTimer.current = null; setShowFinale(false) }}><span className="wave-bars">{[16, 36, 64, 92, 116, 128, 116, 92, 64, 36, 16, 10].map((height, index) => <i key={index} style={{ '--bar-height': `${height}px`, '--bar-index': index } as CSSProperties} />)}</span><strong>ALL IN RHYTHM</strong><span className="label-caps">TAP TO CLOSE</span></button>}
  </>
}

function AreaSection({ area, areas, allHabits, habits, dayLogs, selectedDate, tasks, nowTaskId, skips, note, ghostHabits = [], isFuture = false, isToday = false, isFinished = false, isFinishing = false, celebrations = true, motion = 'calm', isCurrentCard = false, isDeck = false, deckExitDirection = null, isListView = false, areaIndex = 0, onAreaWillFinish, onAreaFinishEnd, swipeTasks = false, reorderTasks = false, onLog, onToggle, onCreateHabit, onCreateTask, onCompleteTask, onUncompleteTask, onUpdateTask, onMoveTask, onRestoreSkip, onDeleteTask, onSaveAreaNote }: {
  area: Area; areas: Area[]; allHabits: Habit[]; habits: Habit[]; dayLogs: HabitLog[]; selectedDate: string; tasks: TrackingTask[]; skips: HabitSkip[]; note: string
  nowTaskId?: string
  ghostHabits?: Habit[]; isFuture?: boolean; isToday?: boolean; isFinished?: boolean; isFinishing?: boolean; celebrations?: boolean; motion?: AppSettings['motion']; isCurrentCard?: boolean; isDeck?: boolean; deckExitDirection?: 'left' | 'right' | null; isListView?: boolean; areaIndex?: number; onAreaWillFinish?: (areaId: string) => void; onAreaFinishEnd?: (areaId: string) => void; swipeTasks?: boolean; reorderTasks?: boolean
  onLog: (habit: Habit, value: true | number, note: string, date?: string) => Promise<void>; onToggle: (habit: Habit, date?: string) => Promise<void>
  onCreateHabit: (habit: Habit) => Promise<Habit>; onCreateTask: (areaId: string, title: string, date?: string, habit?: Habit, options?: TaskOptions) => Promise<void>; onCompleteTask: (task: TrackingTask, value: true | number, note?: string) => Promise<void>; onUncompleteTask: (task: TrackingTask) => Promise<void>; onUpdateTask: (task: TrackingTask, patch: Partial<TrackingTask>) => Promise<void>; onMoveTask: (task: TrackingTask, areaId: string, position: number) => Promise<void>; onDeleteTask: (task: TrackingTask) => void; onSaveAreaNote: (areaId: string, content: string) => void
  onRestoreSkip: (skip: HabitSkip) => Promise<void>
}) {
  const [panel, setPanel] = useState<'task' | 'log' | 'edit' | null>(null)
  const [editingTask, setEditingTask] = useState<TrackingTask | null>(null)
  const [numericGhost, setNumericGhost] = useState<Habit | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const areaTasks = tasks.filter((task) => task.areaId === area.id)
  const areaSkips = skips.filter((skip) => habits.some((habit) => habit.id === skip.habitId))
  const areaLogs = dayLogs.filter((log) => log.areaId === area.id)
  const skippedHabits = areaSkips.map((skip) => ({ skip, habit: habits.find((habit) => habit.id === skip.habitId) })).filter((item): item is { skip: HabitSkip; habit: Habit } => Boolean(item.habit))
  const areaDoneCount = areaTasks.filter((task) => task.completedAt).length + areaLogs.length
  const areaEntryCount = areaTasks.length + ghostHabits.length + areaLogs.length
  const completeAreaTask = async (task: TrackingTask, value: true | number, taskNote?: string) => {
    if (!task.completedAt && areaEntryCount > 0 && areaDoneCount === areaEntryCount - 1) onAreaWillFinish?.(area.id)
    await onCompleteTask(task, value, taskNote)
  }
  const logAreaHabit = async (habit: Habit, value: true | number, logNote = '') => {
    if (areaEntryCount > 0 && areaDoneCount === areaEntryCount - 1) onAreaWillFinish?.(area.id)
    await onLog(habit, value, logNote, selectedDate)
  }
  return <section data-area-id={area.id} className={`area-section area-${area.color} ${isCurrentCard ? 'is-current' : ''} ${deckExitDirection ? `is-deck-exiting-${deckExitDirection}` : ''} ${isFinishing ? 'is-finishing' : ''} ${isFinishing && celebrations && motion === 'lively' && isToday ? 'has-finish-wave' : ''} ${isFinished ? 'is-finished' : ''}`} onAnimationEnd={(event) => { if (event.animationName === 'area-pull-away' || event.animationName === 'carousel-card-exit' || isListView && event.animationName === 'area-finish-wave') onAreaFinishEnd?.(area.id) }} style={isDeck ? { zIndex: deckExitDirection ? 10 : 5 - areaIndex } : undefined}
    onDragOver={(event) => event.preventDefault()}
    onDrop={(event) => { event.preventDefault(); try { const task = JSON.parse(event.dataTransfer.getData('application/cadence-task')) as TrackingTask; if (task.date === selectedDate) void onMoveTask(task, area.id, areaTasks.length) } catch { return } }}>
    <div className="area-heading"><button className="area-disclosure" aria-expanded={!collapsed} onClick={() => { setCollapsed((value) => !value); setPanel(null) }}><IconMark color={area.color} /><h2>{area.name}</h2>{isFinishing && celebrations && motion === 'lively' && isToday && <span className="area-finish-wave" aria-hidden="true">{[8, 14, 18, 18, 14, 8].map((height, index) => <i key={index} style={{ '--bar-height': `${height}px`, '--bar-index': index } as CSSProperties} />)}</span>}<span className="area-count">{areaDoneCount}/{areaEntryCount}</span>{isFinished && <span className="area-done-mark">DONE</span>}<ChevronDown className={collapsed ? 'is-collapsed' : ''} size={16} /></button><div className="area-actions"><button className="btn btn-ghost btn-sm" onClick={() => setPanel(panel === 'log' ? null : 'log')}><Plus size={14} />Log</button><button className="btn btn-ghost btn-sm" onClick={() => setPanel(panel === 'task' ? null : 'task')}><ListTodo size={14} />Task</button></div></div>
    {!collapsed && <div className="area-content">
    {panel === 'log' && <DirectLogPanel areaId={area.id} habits={habits} selectedDate={selectedDate} logs={dayLogs} onClose={() => setPanel(null)} onLog={onLog} onCreateHabit={onCreateHabit} />}
    {panel === 'task' && <TaskPanel areaId={area.id} areaName={area.name} areas={areas} allHabits={allHabits} habits={habits} selectedDate={selectedDate} onClose={() => setPanel(null)} onCreateTask={onCreateTask} onCreateHabit={onCreateHabit} />}
    {panel === 'edit' && editingTask && <TaskPanel areaId={area.id} areaName={area.name} areas={areas} allHabits={allHabits} habits={habits} selectedDate={selectedDate} existingTask={editingTask} onClose={() => { setPanel(null); setEditingTask(null) }} onCreateTask={onCreateTask} onUpdateTask={onUpdateTask} onDeleteTask={(task) => { onDeleteTask(task); setPanel(null); setEditingTask(null) }} onCreateHabit={onCreateHabit} />}
    {(areaTasks.length > 0 || areaLogs.length > 0 || ghostHabits.length > 0) && <div className="daily-entry-list">{areaTasks.map((task, index) => <TrackingTaskRow key={task.id} task={task} habit={habits.find((habit) => habit.id === task.habitId)} areaId={area.id} index={index} isNow={task.id === nowTaskId} canComplete={!isFuture} swipeEnabled={swipeTasks} reorderEnabled={reorderTasks} onComplete={completeAreaTask} onUncomplete={onUncompleteTask} onMove={onMoveTask} onOpenEdit={() => { setEditingTask(task); setPanel('edit') }} onDelete={onDeleteTask} />)}{areaLogs.map((log) => <DirectLogRow key={log.id} log={log} habit={habits.find((habit) => habit.id === log.habitId)} date={selectedDate} canEdit={!isFuture} onLog={onLog} onToggle={onToggle} />)}{ghostHabits.map((habit) => <div className="habit-row ghost-row" key={habit.id}><button className="habit-check" type="button" disabled={isFuture} aria-label={`${habit.tracking === 'number' ? 'Enter value for' : 'Log'} ${habit.name}`} onClick={() => habit.tracking === 'number' ? setNumericGhost(habit) : void logAreaHabit(habit, true)}><Check size={14} /></button><div className="habit-row-main"><div className="habit-row-title">{habit.name}<span className="tag">HABIT</span></div><p className="habit-row-description">Not planned today</p>{numericGhost?.id === habit.id && <NumericLogSheet habit={habit} onSave={async (value, logNote) => { await logAreaHabit(habit, value, logNote); setNumericGhost(null) }} onCancel={() => setNumericGhost(null)} />}</div><button className="icon-button ghost-add" type="button" aria-label={`Plan ${habit.name}`} onClick={() => void onCreateTask(area.id, habit.name, selectedDate, habit)}><Plus size={18} /></button></div>)}</div>}
    {skippedHabits.length > 0 && <div className="skipped-block"><div className="subsection-heading"><span>Skipped today</span><span>{skippedHabits.length}</span></div><div className="habit-list">{skippedHabits.map(({ skip, habit }) => <div className="skipped-row" key={skip.id}><span>{habit.name}</span><button className="btn btn-ghost btn-sm" type="button" onClick={() => void onRestoreSkip(skip)}>Add back</button></div>)}</div></div>}
    <AreaNote areaId={area.id} initialValue={note} onSave={onSaveAreaNote} />
    </div>}
    {isFinishing && !isListView && celebrations && motion === 'lively' && isToday && <span className="spark-burst" aria-hidden="true">{Array.from({ length: 8 }, (_, index) => <i key={index} style={{ '--spark-index': index } as CSSProperties} />)}</span>}
  </section>
}

function TrackingTaskRow({ task, habit, areaId, index, isNow = false, canComplete = true, swipeEnabled = false, reorderEnabled = false, onComplete, onUncomplete, onMove, onOpenEdit, onDelete }: {
  task: TrackingTask; habit?: Habit; areaId: string; index: number; onComplete: (task: TrackingTask, value: true | number, note?: string) => Promise<void>
  isNow?: boolean
  canComplete?: boolean
  swipeEnabled?: boolean; reorderEnabled?: boolean
  onUncomplete: (task: TrackingTask) => Promise<void>; onMove: (task: TrackingTask, areaId: string, position: number) => Promise<void>; onOpenEdit: () => void; onDelete: (task: TrackingTask) => void
}) {
  const [editing, setEditing] = useState(false)
  const [actionsOpen, setActionsOpen] = useState(false)
  const [pointerDragging, setPointerDragging] = useState(false)
  const [justCompleted, setJustCompleted] = useState(false)
  const rowRef = useRef<HTMLElement>(null)
  const wasCompleted = useRef(Boolean(task.completedAt))
  const touchX = useRef<number | null>(null)
  const holdTimer = useRef<number | null>(null)
  const didPointerReorder = useRef(false)
  const pointerStartY = useRef<number | null>(null)
  const suppressClickTimer = useRef<number | null>(null)
  useEffect(() => () => {
    if (holdTimer.current !== null) window.clearTimeout(holdTimer.current)
    if (suppressClickTimer.current !== null) window.clearTimeout(suppressClickTimer.current)
  }, [])
  useEffect(() => {
    if (!pointerDragging) return
    const preventScroll = (event: globalThis.TouchEvent) => event.preventDefault()
    document.addEventListener('touchmove', preventScroll, { passive: false })
    return () => document.removeEventListener('touchmove', preventScroll)
  }, [pointerDragging])
  useEffect(() => {
    if (!wasCompleted.current && task.completedAt) {
      setJustCompleted(true)
      const timer = window.setTimeout(() => setJustCompleted(false), 340)
      wasCompleted.current = true
      return () => window.clearTimeout(timer)
    }
    wasCompleted.current = Boolean(task.completedAt)
  }, [task.completedAt])
  const toggle = () => {
    if (!canComplete) return
    if (task.completedAt) void onUncomplete(task)
    else if (habit?.tracking === 'number') setEditing(true)
    else void onComplete(task, true)
  }
  const taskLog = habit && task.completedAt && typeof task.value === 'number' ? {
    id: task.id, habitId: habit.id, areaId: task.areaId, date: task.date, value: task.value,
    note: task.note ?? '', createdAt: task.createdAt, updatedAt: task.updatedAt ?? task.completedAt,
  } satisfies HabitLog : undefined
  const taskHasCustomName = habit && task.title.toLocaleLowerCase() !== habit.name.toLocaleLowerCase()
  const startPointerReorder = (event: ReactPointerEvent<HTMLElement>) => {
    if (!reorderEnabled || event.pointerType !== 'touch' || event.button !== 0) return
    event.preventDefault()
    pointerStartY.current = event.clientY
    const row = event.currentTarget.closest<HTMLElement>('.daily-task-row')
    if (!row) return
    const handle = event.currentTarget
    const pointerId = event.pointerId
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null
      didPointerReorder.current = true
      setPointerDragging(true)
      if (handle.isConnected && !handle.hasPointerCapture(pointerId)) {
        try { handle.setPointerCapture(pointerId) } catch { /* The touch ended while the hold was arming. */ }
      }
    }, 420)
  }
  const movePointerReorder = (event: ReactPointerEvent<HTMLElement>) => {
    if (holdTimer.current && pointerStartY.current !== null && Math.abs(event.clientY - pointerStartY.current) > 9) {
      window.clearTimeout(holdTimer.current)
      holdTimer.current = null
    }
    if (pointerDragging && pointerStartY.current !== null) {
      if (rowRef.current) rowRef.current.style.transform = `translate3d(0, ${event.clientY - pointerStartY.current}px, 0)`
    }
  }
  const finishPointerReorder = (event: ReactPointerEvent<HTMLElement>) => {
    if (holdTimer.current) { window.clearTimeout(holdTimer.current); holdTimer.current = null }
    if (!didPointerReorder.current) { pointerStartY.current = null; return }
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-task-id], .area-section')
    const targetArea = target?.dataset.areaId ?? target?.closest<HTMLElement>('.area-section')?.dataset.areaId
    const targetIndex = target?.dataset.taskId ? Array.from(target.parentElement?.querySelectorAll<HTMLElement>('[data-task-id]') ?? []).findIndex((row) => row.dataset.taskId === target.dataset.taskId) : undefined
    rowRef.current?.style.removeProperty('transform')
    pointerStartY.current = null
    setPointerDragging(false)
    if (targetArea) void onMove(task, targetArea, targetIndex ?? Number.MAX_SAFE_INTEGER)
    if (suppressClickTimer.current) window.clearTimeout(suppressClickTimer.current)
    suppressClickTimer.current = window.setTimeout(() => { didPointerReorder.current = false; suppressClickTimer.current = null }, 0)
  }
  return <article ref={rowRef} data-task-id={task.id} data-area-id={areaId} className={`daily-task-row ${task.completedAt ? 'is-complete' : ''} ${justCompleted ? 'just-completed' : ''} ${isNow ? 'is-now' : ''} ${actionsOpen ? 'actions-open' : ''} ${pointerDragging ? 'is-pointer-dragging' : ''} ${reorderEnabled ? 'is-draggable' : ''}`} draggable={reorderEnabled && !('ontouchstart' in window)} onClickCapture={(event) => { if (didPointerReorder.current) { didPointerReorder.current = false; if (suppressClickTimer.current) window.clearTimeout(suppressClickTimer.current); event.preventDefault(); event.stopPropagation() } }} onDragStart={(event) => { if (!reorderEnabled) { event.preventDefault(); return }; event.dataTransfer.setData('application/cadence-task', JSON.stringify(task)); event.dataTransfer.effectAllowed = 'move' }} onDragOver={(event) => { if (reorderEnabled) event.preventDefault() }} onDrop={(event) => { if (!reorderEnabled) return; event.preventDefault(); event.stopPropagation(); try { const moving = JSON.parse(event.dataTransfer.getData('application/cadence-task')) as TrackingTask; if (moving.date === task.date) void onMove(moving, areaId, index) } catch { return } }} onTouchStart={(event) => { if (swipeEnabled) touchX.current = event.changedTouches[0]?.clientX ?? null }} onTouchMove={(event) => { if (pointerDragging) event.stopPropagation() }} onTouchEnd={(event) => {
    if (didPointerReorder.current) { event.stopPropagation(); touchX.current = null; return }
    if (!swipeEnabled) return
    if (touchX.current === null) return
    const delta = (event.changedTouches[0]?.clientX ?? touchX.current) - touchX.current
    if (delta < -55) setActionsOpen(true)
    else if (delta > 55) { if (actionsOpen) setActionsOpen(false); else toggle() }
    touchX.current = null
  }}>
    {reorderEnabled && <button type="button" className="task-drag-handle" aria-label={`Move ${task.title}`} title="Hold to move" onPointerDown={startPointerReorder} onPointerMove={movePointerReorder} onPointerUp={finishPointerReorder} onPointerCancel={() => { if (holdTimer.current) window.clearTimeout(holdTimer.current); holdTimer.current = null; didPointerReorder.current = false; pointerStartY.current = null; rowRef.current?.style.removeProperty('transform'); setPointerDragging(false) }}><GripVertical size={15} /></button>}
    <button type="button" className={`habit-check ${task.completedAt ? 'checked' : ''}`} aria-disabled={!canComplete} disabled={!canComplete} aria-label={`${!canComplete ? 'Planned' : task.completedAt ? 'Undo' : habit?.tracking === 'number' ? 'Log' : 'Complete'} ${task.title}`} onClick={toggle}>{task.completedAt && <Check size={13} />}</button>
    {!canComplete && <span className="planned-tag">PLANNED</span>}
    <button type="button" className="daily-task-copy" aria-label={`Edit ${task.title}`} onClick={onOpenEdit}><strong>{task.title}</strong>{isNow && task.time && <small>NOW · {task.time}</small>}{!isNow && task.time && <small>{task.time}</small>}{habit && taskHasCustomName && <small>{habit.name}</small>}{task.note && <small className="daily-task-note">{task.note}</small>}{habit?.tracking === 'number' && task.completedAt && typeof task.value === 'number' && habit.target && <small className={`daily-task-target-status ${habitTargetMet(habit, task.value) ? 'is-on-target' : 'is-off-target'}`}>{habitTargetMet(habit, task.value) ? 'On target' : habit.target.kind === 'range' && task.value > habit.target.max ? 'Above target' : 'Below target'}</small>}</button>
    {habit?.tracking === 'number' && task.completedAt && typeof task.value === 'number' && <button type="button" className="daily-task-value" aria-label={`Edit ${task.title} value`} onClick={() => setEditing(true)}>{valueLabel(habit, task.value)}</button>}
    <div className="daily-task-actions">{actionsOpen ? <>{reorderEnabled && <><button type="button" className="icon-button daily-task-remove reorder-button" aria-label={`Move ${task.title} up`} title="Move up" disabled={index === 0} onClick={() => void onMove(task, areaId, index - 1)}><ChevronUp size={14} /></button><button type="button" className="icon-button daily-task-remove reorder-button" aria-label={`Move ${task.title} down`} title="Move down" onClick={() => void onMove(task, areaId, index + 1)}><ChevronDown size={14} /></button></>}<button type="button" className="icon-button daily-task-remove" aria-label={`Edit task ${task.title}`} title="Edit task" onClick={() => { onOpenEdit(); setActionsOpen(false) }}><Pencil size={14} /></button><button className="icon-button note-action daily-task-remove" title={`Remove ${task.title}`} aria-label={`Remove ${task.title}`} onClick={() => onDelete(task)}><X size={15} /></button></> : <button type="button" className="icon-button daily-task-overflow" aria-label={`More actions for ${task.title}`} onClick={() => setActionsOpen(true)}><MoreHorizontal size={16} /></button>}</div>
    {editing && habit?.tracking === 'number' && <NumericLogSheet habit={habit} log={taskLog} onSave={async (value, note) => { await onComplete(task, value, note); setEditing(false) }} onCancel={() => setEditing(false)} />}
  </article>
}

function DirectLogRow({ log, habit, date, canEdit = true, onLog, onToggle }: {
  log: HabitLog; habit?: Habit; date: string; onLog: (habit: Habit, value: true | number, note: string, date?: string) => Promise<void>
  canEdit?: boolean
  onToggle: (habit: Habit, date?: string) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  if (!habit) return null
  return <article className="daily-task-row is-complete direct-log-row">
    <button type="button" className="habit-check checked" disabled={!canEdit} aria-label={`Remove ${habit.name} log`} onClick={() => void onToggle(habit, date)}><Check size={13} /></button>
    <div className="daily-task-copy"><strong>{habit.name}</strong>{log.note && <small className="daily-task-note">{log.note}</small>}</div>
    {habit.tracking === 'number' && <button type="button" className="daily-task-value" disabled={!canEdit} aria-label={`Edit ${habit.name} value`} onClick={() => setEditing((open) => !open)}>{valueLabel(habit, log.value)}</button>}
    {editing && habit.tracking === 'number' && <NumericLogSheet habit={habit} log={log} onSave={async (value, note) => { await onLog(habit, value, note, date); setEditing(false) }} onCancel={() => setEditing(false)} />}
  </article>
}

function LogEditor({ habit, log, onSave, onCancel }: { habit: Habit; log?: HabitLog; onSave: (value: true | number, note: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(log && typeof log.value === 'number' ? String(log.value) : '')
  const [note, setNote] = useState(log?.note ?? '')
  return <form className="log-editor" onSubmit={(event) => { event.preventDefault(); if (value !== '') onSave(Number(value), note.trim()) }}>
    <label className="field"><span>Value <small>{habit.unit}</small></span><input className="input input-sm" type="number" min="0" step="any" inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} required /></label>
    <label className="field"><span>Note <small>optional</small></span><textarea className="textarea textarea-sm" rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Anything you want to remember" /></label>
    <div className="form-actions"><button className="btn btn-primary btn-sm" type="submit" disabled={value === ''}>Save log</button><button className="btn btn-ghost btn-sm" type="button" onClick={onCancel}>Cancel</button></div>
  </form>
}

function NumericLogSheet({ habit, log, onSave, onCancel }: { habit: Habit; log?: HabitLog; onSave: (value: true | number, note: string) => void; onCancel: () => void }) {
  return createPortal(<div className="task-sheet-backdrop numeric-log-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel() }}><section className="task-sheet numeric-log-sheet" role="dialog" aria-modal="true" aria-label={`Log ${habit.name}`}><div className="sheet-handle" /><div className="panel-heading"><div><h2>Log {habit.name}</h2><p>{habit.unit || 'Enter a value'}</p></div><button className="icon-button" type="button" onClick={onCancel} aria-label="Close"><X size={19} /></button></div><LogEditor habit={habit} log={log} onSave={onSave} onCancel={onCancel} /></section></div>, document.body)
}

function DirectLogPanel({ areaId, habits, selectedDate, logs, onClose, onLog, onCreateHabit }: {
  areaId: string; habits: Habit[]; selectedDate: string; logs: HabitLog[]; onClose: () => void
  onLog: (habit: Habit, value: true | number, note: string, date?: string) => Promise<void>; onCreateHabit: (habit: Habit) => Promise<Habit>
}) {
  const [creating, setCreating] = useState(false)
  const [numericHabit, setNumericHabit] = useState<Habit | null>(null)
  const [selectedHabitId, setSelectedHabitId] = useState('')
  const existing = logs.map((log) => log.habitId)
  const selectedHabit = habits.find((habit) => habit.id === selectedHabitId)
  const logSelected = async () => {
    if (!selectedHabit || existing.includes(selectedHabit.id)) return
    if (selectedHabit.tracking === 'check') { await onLog(selectedHabit, true, '', selectedDate); onClose() }
    else setNumericHabit(selectedHabit)
  }
  return <div className="action-panel"><div className="panel-heading"><strong>Log a habit</strong><button className="icon-button" onClick={onClose} aria-label="Close"><X size={15} /></button></div>
    {numericHabit && <NumericLogSheet habit={numericHabit} log={logs.find((log) => log.habitId === numericHabit.id)} onSave={async (value, note) => { await onLog(numericHabit, value, note, selectedDate); setNumericHabit(null); onClose() }} onCancel={() => setNumericHabit(null)} />}
    {!numericHabit && !creating && <><label className="field"><span>Choose a habit</span><select className="select select-sm" value={selectedHabitId} onChange={(event) => setSelectedHabitId(event.target.value)}><option value="">Select a habit</option>{habits.map((habit) => <option key={habit.id} value={habit.id} disabled={existing.includes(habit.id)}>{habit.name}{existing.includes(habit.id) ? ' · logged' : ''}</option>)}</select></label>{selectedHabit && <p className="selection-hint">{selectedHabit.tracking === 'check' ? 'Done / not done' : `Enter a value in ${selectedHabit.unit}`}</p>}<div className="form-actions"><button className="btn btn-primary btn-sm" disabled={!selectedHabit || existing.includes(selectedHabit.id)} onClick={() => void logSelected()}>{selectedHabit?.tracking === 'number' ? 'Enter value' : 'Log now'}</button><button className="btn btn-ghost btn-sm" onClick={() => setCreating(true)}><Plus size={14} />Create a habit</button></div></>}
    {creating && <HabitEditor areaId={areaId} position={habits.length} startsOn={selectedDate} onCancel={() => setCreating(false)} submitLabel="Create & log" onSave={async (habit) => { const saved = await onCreateHabit(habit); if (saved.tracking === 'check') { await onLog(saved, true, '', selectedDate); onClose() } else setNumericHabit(saved); setCreating(false) }} />}
  </div>
}

function TaskPanel({ areaId, areaName = 'This area', areas, allHabits, habits, selectedDate, existingTask, onClose, onCreateTask, onUpdateTask, onDeleteTask, onCreateHabit }: {
  areaId: string; areaName?: string; areas: Area[]; allHabits: Habit[]; habits: Habit[]; selectedDate: string; existingTask?: TrackingTask; onClose: () => void
  onCreateTask: (areaId: string, title: string, date?: string, habit?: Habit, options?: TaskOptions) => Promise<void>; onUpdateTask?: (task: TrackingTask, patch: Partial<TrackingTask>) => Promise<void>; onDeleteTask?: (task: TrackingTask) => void; onCreateHabit: (habit: Habit) => Promise<Habit>
}) {
  const [selected, setSelected] = useState(existingTask?.habitId ?? '')
  const [selectedArea, setSelectedArea] = useState(existingTask?.areaId ?? areaId)
  const [taskDate, setTaskDate] = useState(existingTask?.date ?? selectedDate)
  const [title, setTitle] = useState(existingTask?.title ?? '')
  const [note, setNote] = useState(existingTask?.note ?? '')
  const [time, setTime] = useState(existingTask?.time ?? '')
  const [repeat, setRepeat] = useState<'none' | 'daily' | 'weekdays' | 'custom'>(existingTask?.repeatRule?.type === 'daily' ? 'daily' : existingTask?.repeatRule?.type === 'weekdays' ? 'weekdays' : existingTask?.repeatRule?.type === 'days' ? 'custom' : 'none')
  const [repeatDays, setRepeatDays] = useState<number[]>(existingTask?.repeatRule?.type === 'days' ? existingTask.repeatRule.days : [1, 3, 5])
  const [creating, setCreating] = useState(false)
  const areaHabits = (allHabits.length ? allHabits : habits).filter((habit) => habit.areaId === selectedArea)
  const selectedHabit = areaHabits.find((habit) => habit.id === selected)
  const dismiss = () => {
    const originalRepeat = existingTask?.repeatRule?.type === 'daily' ? 'daily' : existingTask?.repeatRule?.type === 'weekdays' ? 'weekdays' : existingTask?.repeatRule?.type === 'days' ? 'custom' : 'none'
    const oldRepeatDays = existingTask?.repeatRule?.type === 'days' ? existingTask.repeatRule.days : []
    const changed = existingTask ? title !== existingTask.title || note.trim() !== (existingTask.note ?? '') || time !== (existingTask.time ?? '') || selected !== (existingTask.habitId ?? '') || repeat !== originalRepeat || repeat === 'custom' && JSON.stringify(repeatDays) !== JSON.stringify(oldRepeatDays) || selectedArea !== existingTask.areaId || taskDate !== existingTask.date : Boolean(title.trim() || note.trim() || selected || time || repeat !== 'none' || taskDate !== selectedDate || selectedArea !== areaId)
    if (changed && !window.confirm('Discard your unsaved task changes?')) return
    onClose()
  }
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!title.trim()) return
    const repeatRule = repeat === 'daily' ? { type: 'daily' as const } : repeat === 'weekdays' ? { type: 'weekdays' as const } : repeat === 'custom' ? { type: 'days' as const, days: repeatDays } : undefined
    if (existingTask && onUpdateTask) {
      await onUpdateTask(existingTask, { title: title.trim(), note: note.trim() || undefined, time: time || undefined, repeatRule, habitId: selected || undefined, areaId: selectedArea, date: taskDate })
      onClose()
      return
    }
    await onCreateTask(selectedArea, title.trim(), taskDate, selectedHabit, { ...(time ? { time } : {}), ...(repeatRule ? { repeatRule } : {}), ...(note.trim() ? { note: note.trim() } : {}) })
    onClose()
  }
  return createPortal(<div className="task-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) dismiss() }}><section className="task-sheet" role="dialog" aria-modal="true" aria-label={existingTask ? 'Edit task' : 'New task'}><div className="sheet-handle" /><div className="panel-heading"><div><h2>{existingTask ? 'Edit task' : 'New task'}</h2><p>{formatDate(selectedDate, { weekday: 'short', month: 'short', day: 'numeric' })}</p></div><button className="icon-button" onClick={dismiss} aria-label="Close"><X size={19} /></button></div>
    {!creating && <form className="task-editor" onSubmit={(event) => void save(event)}>
      <label className="field"><span>Task name</span><input className="input" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="What do you want to do?" required /></label>
      <label className="field"><span>Area</span><select className="select" value={selectedArea} onChange={(event) => { setSelectedArea(event.target.value); setSelected('') }} aria-label="Task area">{areas.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}{areas.length === 0 && <option value={areaId}>{areaName}</option>}</select></label>
      <div className="field"><span>Day</span><div className="task-date-choices"><button className={`btn btn-xs ${taskDate === todayKey() ? 'btn-primary' : 'btn-ghost'}`} type="button" onClick={() => setTaskDate(todayKey())}>TODAY</button><button className={`btn btn-xs ${taskDate === shiftDate(todayKey(), 1) ? 'btn-primary' : 'btn-ghost'}`} type="button" onClick={() => setTaskDate(shiftDate(todayKey(), 1))}>TOMORROW</button><label className="task-date-pick">PICK<input type="date" value={taskDate} onChange={(event) => setTaskDate(event.target.value)} aria-label="Choose task date" /></label></div></div>
      <label className="field"><span>Counts toward</span><select className="select" value={selected} onChange={(event) => setSelected(event.target.value)}><option value="">No habit · stays out of Metrics</option>{areaHabits.map((habit) => <option key={habit.id} value={habit.id}>{habit.name}</option>)}</select><small>{selectedHabit ? 'This task will be included in this habit’s history.' : 'Plain tasks stay in Today only.'}</small></label>
      <div className="field-grid"><label className="field"><span>Time · optional</span><input className="input" type="time" value={time} onChange={(event) => setTime(event.target.value)} /><span className="task-time-choices"><button type="button" onClick={() => setTime('18:00')}>18:00</button><button type="button" onClick={() => { const soon = new Date(Date.now() + 60 * 60 * 1000); setTime(`${String(soon.getHours()).padStart(2, '0')}:${String(soon.getMinutes()).padStart(2, '0')}`) }}>+1H</button><button type="button" onClick={() => setTime('20:00')}>TONIGHT</button>{time && <button type="button" className="btn btn-ghost btn-xs" aria-label="Clear task time" onClick={() => setTime('')}>CLEAR</button>}</span></label><label className="field"><span>Repeat</span><select className="select" value={repeat} onChange={(event) => setRepeat(event.target.value as typeof repeat)}><option value="none">Does not repeat</option><option value="daily">Daily</option><option value="weekdays">Weekdays</option><option value="custom">Choose days</option></select></label></div>
      <label className="field"><span>Note <small>optional</small></span><textarea className="textarea" rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Details to keep with this task" /></label>
      {repeat === 'custom' && <div className="repeat-days" role="group" aria-label="Repeat on days">{['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((day, index) => <button key={`${day}-${index}`} type="button" aria-pressed={repeatDays.includes(index)} onClick={() => setRepeatDays((days) => days.includes(index) ? days.filter((value) => value !== index) : [...days, index])}>{day}</button>)}</div>}
      <div className="task-sheet-actions"><button className="btn btn-primary btn-block" type="submit" disabled={!title.trim() || repeat === 'custom' && repeatDays.length === 0}>{existingTask ? 'SAVE CHANGES' : 'SAVE TASK'}</button>{!existingTask && <button className="btn btn-ghost" type="button" onClick={() => setCreating(true)}><Plus size={15} />CREATE A HABIT</button>}{existingTask && onDeleteTask && <button className="btn btn-ghost task-delete-action" type="button" onClick={() => onDeleteTask(existingTask)}>DELETE TASK</button>}</div>
    </form>}
    {creating && <HabitEditor areaId={selectedArea} position={areaHabits.length} startsOn={taskDate} onCancel={() => setCreating(false)} submitLabel="Create habit & task" onSave={async (habit) => { const saved = await onCreateHabit(habit); await onCreateTask(selectedArea, title.trim() || saved.name, taskDate, saved); onClose() }} />}
  </section></div>, document.body)
}

function AreaNote({ areaId, initialValue, onSave }: { areaId: string; initialValue: string; onSave: (areaId: string, content: string) => void }) {
  const [value, setValue] = useState(initialValue)
  const [open, setOpen] = useState(Boolean(initialValue))
  useEffect(() => setValue(initialValue), [initialValue])
  return <div className="area-note"><div className="area-note-head"><NotebookPen size={14} /><span>Area note</span><button onClick={() => { onSave(areaId, value); setOpen((state) => !state) }}>{open ? 'Save' : 'Add note'}</button></div>{open && <textarea className="textarea textarea-ghost" rows={2} value={value} onChange={(event) => setValue(event.target.value)} onBlur={() => onSave(areaId, value)} placeholder="Anything to remember about this area today?" />}</div>
}

function MetricsPage({ areas, habits, logs, tasks, dayBoundaryHour, onViewDate }: { areas: Area[]; habits: Habit[]; logs: HabitLog[]; tasks: TrackingTask[]; dayBoundaryHour: number; onViewDate: (date: string) => void }) {
  const [areaId, setAreaId] = useState(areas[0]?.id ?? '')
  const [habitId, setHabitId] = useState<string | null>(null)
  const [period, setPeriod] = useState<MetricPeriod>('month')
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const weekStartsOn = 1
  const today = todayKey(dayBoundaryHour)
  const orderedAreas = [...areas].filter((area) => !area.archivedAt).sort((a, b) => a.position - b.position)
  const activeArea = orderedAreas.find((area) => area.id === areaId) ?? orderedAreas[0]
  const areaHabits = activeArea ? habits
    .filter((habit) => habit.areaId === activeArea.id && (!habit.archivedAt || logs.some((log) => log.habitId === habit.id) || tasks.some((task) => task.habitId === habit.id)))
    .sort((a, b) => a.position - b.position) : []
  const activeHabit = areaHabits.find((habit) => habit.id === habitId)
  const summaryTasks = tasks.filter((task) => !logs.some((log) => log.habitId === task.habitId && log.date === task.date))
  const summaries = new Map(areaHabits.map((habit) => [habit.id, summarizeHabit(habit, logs, period, new Date(), summaryTasks, dayBoundaryHour, { weekStartsOn: 1 })]))
  const selectedSummary = activeHabit ? summaries.get(activeHabit.id) : undefined
  const selectedRecords = selectedSummary ? [...selectedSummary.logs].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt) : []
  const selectedDayRecords = selectedDate ? selectedRecords.filter((record) => record.date === selectedDate) : []
  const selectedWasScheduled = activeHabit && selectedDate && activeHabit.schedule.type !== 'weekly' && activeHabit.schedule.type !== 'none'
    ? selectedDate >= activeHabit.startsOn && (!activeHabit.archivedAt || selectedDate <= activeHabit.archivedAt.slice(0, 10)) && isHabitScheduledOn(activeHabit, selectedDate)
    : false
  const availableActivity = areaHabits.flatMap((habit) => [habit.startsOn, ...logs.filter((log) => log.habitId === habit.id).map((log) => log.date), ...tasks.filter((task) => task.habitId === habit.id).map((task) => task.date)]).filter((date) => date <= today).sort()[0]
  const historyDays = availableActivity ? Math.min(7, Math.max(1, Math.floor((new Date(`${today}T12:00:00`).getTime() - new Date(`${availableActivity}T12:00:00`).getTime()) / 86400000) + 1)) : 0
  const calendarDates = selectedSummary ? dateRange(selectedSummary.start, selectedSummary.end) : []
  const calendarLead = calendarDates.length ? (new Date(`${calendarDates[0]}T12:00:00`).getDay() - weekStartsOn + 7) % 7 : 0
  const calendarSlots: (string | null)[] = [...Array.from({ length: calendarLead }, () => null), ...calendarDates]
  const calendarWeeks = Array.from({ length: Math.ceil(calendarSlots.length / 7) }, (_, weekIndex) => Array.from({ length: 7 }, (_, dayIndex) => calendarSlots[weekIndex * 7 + dayIndex] ?? null))
  const calendarWeekdayLabels = Array.from({ length: 7 }, (_, index) => ['M', 'T', 'W', 'T', 'F', 'S', 'S'][(index + weekStartsOn + 6) % 7]!)
  const recordsByDate = new Map(selectedRecords.map((record) => [record.date, record]))
  const numericRecords = selectedRecords.filter((record): record is HabitLog & { value: number } => typeof record.value === 'number').sort((a, b) => a.date.localeCompare(b.date))
  const valueDomain = (() => {
    const targetValues = activeHabit?.target ? activeHabit.target.kind === 'range' ? [activeHabit.target.min, activeHabit.target.max] : [activeHabit.target.min] : []
    const values = [...numericRecords.map((record) => record.value), ...targetValues]
    const low = values.length ? Math.min(...values) : 0
    const high = values.length ? Math.max(...values) : 1
    const pad = Math.max((high - low) * .12, Math.abs(high) * .05, 1)
    return { min: low - pad, max: high + pad }
  })()
  const chartStartMs = selectedSummary ? Date.parse(`${selectedSummary.start}T00:00:00Z`) : 0
  const chartEndMs = selectedSummary ? Date.parse(`${selectedSummary.end}T00:00:00Z`) : chartStartMs
  const chartDurationMs = Math.max(0, chartEndMs - chartStartMs)
  const chartX = (date: string) => chartDurationMs === 0 ? 300 : 24 + ((Date.parse(`${date}T00:00:00Z`) - chartStartMs) / chartDurationMs) * 552
  const chartY = (value: number) => 174 - (value - valueDomain.min) / (valueDomain.max - valueDomain.min) * 148
  const chartBarWidth = Math.max(3, Math.min(12, 552 / Math.max(1, chartDurationMs / 86400000 + 1) * 0.56))
  const weeklyQuotaRows = (() => {
    if (!selectedSummary || !activeHabit || activeHabit.schedule.type !== 'weekly') return []
    const first = weekStart(selectedSummary.start, weekStartsOn)
    const rows: { start: string; count: number }[] = []
    for (let cursor = first; cursor <= selectedSummary.end; cursor = shiftDate(cursor, 7)) {
      const end = shiftDate(cursor, 6)
      rows.push({ start: cursor, count: selectedRecords.filter((record) => record.date >= cursor && record.date <= end).length })
    }
    return rows
  })()
  const weeklyQuotaCount = activeHabit?.schedule.type === 'weekly' ? activeHabit.schedule.count : 1
  const changeArea = (nextAreaId: string) => { setAreaId(nextAreaId); setHabitId(null); setSelectedDate(null) }
  const showHabit = (nextHabitId: string) => { setHabitId(nextHabitId); setSelectedDate(null) }
  const periodLabels: Record<MetricPeriod, string> = { week: 'Week', month: 'Month', year: 'Year', all: 'All history' }

  return <>
    <header className="metrics-heading"><h1>Metrics</h1></header>
    {orderedAreas.length === 0 ? <div className="empty-state"><CadenceMark /><h2>No areas to review</h2><p>Add an area and a habit to start a personal history.</p></div> : <div className="metrics-layout">
      <nav className="metrics-area-nav" aria-label="Choose metrics area"><span className="label-caps">AREA</span>{orderedAreas.map((area) => <button key={area.id} className={area.id === activeArea?.id ? 'selected' : ''} aria-pressed={area.id === activeArea?.id} onClick={() => changeArea(area.id)}><IconMark color={area.color} /><span>{area.name}</span><ChevronRight size={15} /></button>)}</nav>
      <section className="metrics-workspace">
        <div className="metrics-workspace-heading"><div><h2>{activeArea?.name}</h2><p>{habitId && activeHabit ? 'One habit, one clear history.' : 'Each habit keeps its own measure and history.'}</p></div><div className="period-switch" role="group" aria-label="Metrics period">{(['week', 'month', 'year', 'all'] as const).map((value) => <button key={value} className={period === value ? 'selected' : ''} aria-pressed={period === value} onClick={() => { setPeriod(value); setSelectedDate(null) }}>{value === 'all' ? 'ALL' : value.toUpperCase()}</button>)}</div></div>
        {!activeHabit ? <>
          {historyDays > 0 && historyDays < 7 && <p className="metrics-progress">Day {historyDays} of 7, your first picture arrives soon. Early metrics are shown below.</p>}
          {areaHabits.length ? <div className="metric-habit-overview"><div className="metric-list-heading"><span>Habit</span><span>Recent measure</span><span>Period</span></div><div className="metric-habit-list">{areaHabits.map((habit) => {
            const summary = summaries.get(habit.id)!
            const record = [...summary.logs].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)[0]
            const latest = record ? valueLabel(habit, record.value) : 'No logs yet'
            const periodResult = habit.schedule.type === 'none' ? `${summary.loggedCount} days logged` : summary.consistency === null ? 'No scheduled days' : `${summary.loggedCount} / ${summary.expected} days`
            const periodNote = habit.schedule.type === 'none' ? (record ? formatDate(record.date, { month: 'short', day: 'numeric' }) : 'Unscheduled') : summary.consistency === null ? 'No denominator' : `${Math.round(summary.consistency * 100)}% of quota`
            return <button key={habit.id} className={`metric-habit-row ${habit.tracking === 'check' ? 'is-check' : ''}`} onClick={() => showHabit(habit.id)}><span className="metric-habit-name">{habit.name}<small>{habit.tracking === 'number' ? habit.unit || 'Numeric habit' : habit.schedule.type === 'weekly' ? `${habit.schedule.count}× each week` : habit.schedule.type === 'none' ? 'No schedule' : 'Check-in'}</small></span><span className="metric-habit-stat">{latest}<small>{record ? formatDate(record.date, { month: 'short', day: 'numeric' }) : 'No entry in this period'}</small></span><span className="metric-habit-stat">{periodResult}<small>{periodNote}</small></span><ChevronRight size={16} /></button>
          })}</div></div> : <div className="empty-state"><CadenceMark /><h2>No habits in {activeArea?.name}</h2><p>Add a habit in Settings to create a history for this area.</p></div>}
        </> : <>
          <button className="metrics-back-button" onClick={() => { setHabitId(null); setSelectedDate(null) }}><ChevronLeft size={16} />All {activeArea?.name} habits</button>
          {selectedSummary && <div className="habit-metric-detail">
            <section className="metric-detail-summary"><div className="metric-detail-title"><div><h2>{activeHabit.name}</h2><p>{activeHabit.tracking === 'number' ? activeHabit.unit || 'Numeric log' : activeHabit.schedule.type === 'weekly' ? `${activeHabit.schedule.count} logs per week` : activeHabit.schedule.type === 'none' ? 'Recorded log history' : 'Done / not done'}</p></div><span>{periodLabels[period]} · {formatDate(selectedSummary.start, { month: 'short', day: 'numeric' })}–{formatDate(selectedSummary.end, { month: 'short', day: 'numeric' })}</span></div><div className="metric-detail-facts">
              <div><strong>{selectedSummary.loggedCount}</strong><span>days logged</span></div>
              {selectedSummary.expected !== null && <div><strong>{selectedSummary.consistency === null ? '—' : `${Math.round(selectedSummary.consistency * 100)}%`}</strong><span>{activeHabit.schedule.type === 'weekly' ? 'quota met' : 'scheduled days'}</span></div>}
              {activeHabit.tracking === 'number' && activeHabit.target && selectedSummary.targetCount !== null && <div><strong>{selectedSummary.targetMetCount ?? 0} / {selectedSummary.targetCount}</strong><span>logs met target</span></div>}
            </div></section>
            {activeHabit.tracking === 'number' ? <section className="metric-visual-section"><div className="metric-detail-section-heading"><div><h3>Values</h3><p>{activeHabit.unit || 'Recorded value'}{activeHabit.target ? ` · target ${formatTarget(activeHabit)}` : ''}</p></div></div>{numericRecords.length ? <><div className="metric-chart-wrap"><svg className="habit-value-chart" viewBox="0 0 600 220" role="group" aria-label={`${activeHabit.name} values in ${activeHabit.unit || 'recorded units'}`}>
              {[0, 1, 2].map((line) => { const y = 24 + line * 72; const value = valueDomain.max - (valueDomain.max - valueDomain.min) * line / 2; return <g key={line}><line className="metric-chart-gridline" x1="24" x2="576" y1={y} y2={y} /><text className="metric-chart-label" x="2" y={y - 4}>{Number(value.toFixed(1))}</text></g> })}
              {activeHabit.target?.kind === 'range' && <rect className="habit-chart-target-band" x="24" width="552" y={chartY(activeHabit.target.max)} height={Math.max(2, chartY(activeHabit.target.min) - chartY(activeHabit.target.max))} />}
              {activeHabit.target?.kind === 'minimum' && <line className="habit-chart-target-line" x1="24" x2="576" y1={chartY(activeHabit.target.min)} y2={chartY(activeHabit.target.min)} />}
              {numericRecords.map((record) => { const x = chartX(record.date); const top = chartY(record.value); const selected = selectedDate === record.date; return <g key={record.id} className={`habit-chart-point ${selected ? 'is-selected' : ''}`} role="button" tabIndex={0} aria-label={`${formatDate(record.date)}, ${valueLabel(activeHabit, record.value)}`} onClick={() => setSelectedDate(record.date)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedDate(record.date) } }}><title>{formatDate(record.date)} · {valueLabel(activeHabit, record.value)}</title><rect className="habit-chart-hit" x={x - Math.max(8, chartBarWidth) / 2} y="22" width={Math.max(16, chartBarWidth)} height="156" /><rect className="habit-chart-bar" x={x - chartBarWidth / 2} y={top} width={chartBarWidth} height={Math.max(3, 174 - top)} /></g> })}
              <text className="metric-chart-date" x="24" y="210">{formatDate(selectedSummary.start, { month: 'short', day: 'numeric' })}</text><text className="metric-chart-date" x="576" y="210" textAnchor="end">{formatDate(selectedSummary.end, { month: 'short', day: 'numeric' })}</text>
            </svg></div><p className="metric-chart-hint">Select a point to inspect that day’s value.</p></> : <p className="metric-empty-chart">No numeric logs in this period.</p>}</section> : activeHabit.schedule.type === 'weekly' ? <section className="metric-visual-section"><div className="metric-detail-section-heading"><div><h3>Weekly quota</h3><p>Logs count toward the weekly target; weekdays are not scored.</p></div></div><div className="weekly-quota-list">{weeklyQuotaRows.map((row) => <div className="weekly-quota-row" key={row.start}><span>Week of {formatDate(row.start, { month: 'short', day: 'numeric' })}</span><div className="quota-dots" aria-label={`${row.count} of ${weeklyQuotaCount} logs`}><i style={{ width: `${Math.min(100, row.count / weeklyQuotaCount * 100)}%` }} /></div><strong>{row.count} / {weeklyQuotaCount}</strong></div>)}</div></section> : <section className="metric-visual-section"><div className="metric-detail-section-heading"><div><h3>Calendar</h3><p>Logged dates stand out; scheduled dates without a log stay outlined.</p></div></div><div className="calendar-heatmap"><div className="calendar-scroll"><div className="calendar-day-labels"><span className="calendar-month-label" />{calendarWeekdayLabels.map((label, index) => <span key={`${label}-${index}`}>{label}</span>)}</div><div className="calendar-weeks">{calendarWeeks.map((week, weekIndex) => {
              const firstDate = week.find((date): date is string => Boolean(date))
              const showMonth = firstDate && new Date(`${firstDate}T12:00:00`).getDate() <= 7
              return <div className="calendar-week" key={weekIndex}><span className="calendar-month-label">{showMonth && firstDate ? formatDate(firstDate, { month: 'short' }) : ''}</span>{week.map((date, dayIndex) => {
                if (!date) return <span key={`blank-${weekIndex}-${dayIndex}`} className="calendar-cell-spacer" aria-hidden="true" />
                const logged = recordsByDate.has(date)
                const scheduled = activeHabit.schedule.type !== 'none' && date >= activeHabit.startsOn && (!activeHabit.archivedAt || date <= activeHabit.archivedAt.slice(0, 10)) && isHabitScheduledOn(activeHabit, date)
                return <button key={date} className={`calendar-cell ${logged ? 'is-logged' : scheduled ? 'is-scheduled' : ''} ${selectedDate === date ? 'is-selected' : ''}`} aria-label={`${formatDate(date)} · ${logged ? 'logged' : scheduled ? 'scheduled, not logged' : 'not scheduled'}`} title={`${formatDate(date)} · ${logged ? 'Logged' : scheduled ? 'Scheduled · no log' : 'Not scheduled'}`} onClick={() => setSelectedDate(date)} />
              })}</div>
            })}</div></div></div><div className="calendar-legend"><span><i />Logged</span><span><i className="legend-scheduled" />Scheduled, not logged</span></div></section>}
            {selectedDate && <section className="metric-selected-day"><div><strong>{formatDate(selectedDate)}</strong><p>{selectedDayRecords.length ? selectedDayRecords.map((record) => `${valueLabel(activeHabit, record.value)}${record.note ? ` · ${record.note}` : ''}`).join(' · ') : selectedWasScheduled ? 'Scheduled, not logged' : 'No log on this date'}</p></div><button className="btn btn-ghost btn-sm" onClick={() => onViewDate(selectedDate)}>OPEN IN TODAY</button></section>}
            <section className="metric-history"><div className="metric-detail-section-heading"><div><h3>Recent history</h3><p>{selectedSummary.logs.length} log days in this period</p></div></div>{selectedRecords.length ? <div className="history-list">{selectedRecords.slice(0, 12).map((record) => <button key={record.id} className="history-row" onClick={() => setSelectedDate(record.date)}><time>{formatDate(record.date, { weekday: 'short', month: 'short', day: 'numeric' })}</time><strong>{valueLabel(activeHabit, record.value)}</strong><span>{record.note || record.taskTitle || ''}</span></button>)}</div> : <p className="empty-inline">No logs for this period yet.</p>}</section>
          </div>}
        </>}
      </section>
    </div>}
  </>
}

function EmailCodeForm({ compact = false }: { compact?: boolean }) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [formError, setFormError] = useState('')
  const sendCode = async (event: FormEvent) => {
    event.preventDefault()
    if (!supabase) return
    setBusy(true); setFormError(''); setFeedback('')
    try {
      const { error: authError } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } })
      if (authError) throw authError
      setSent(true)
      setFeedback('Check your email for a six-digit sign-in code.')
    } catch (cause) { setFormError(cause instanceof Error ? cause.message : 'Could not send a sign-in code.') }
    finally { setBusy(false) }
  }
  const verifyCode = async (event: FormEvent) => {
    event.preventDefault()
    if (!supabase) return
    setBusy(true); setFormError('')
    try {
      const { error: authError } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' })
      if (authError) throw authError
      setFeedback('Signed in. Return to Manage to run the one-time account migration.')
    } catch (cause) { setFormError(cause instanceof Error ? cause.message : 'That code could not be verified.') }
    finally { setBusy(false) }
  }
  const resendCode = async () => {
    if (!supabase) return
    setBusy(true); setFormError(''); setFeedback('')
    try {
      const { error: authError } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } })
      if (authError) throw authError
      setFeedback('A new sign-in code is on its way.')
    } catch (cause) { setFormError(cause instanceof Error ? cause.message : 'Could not resend the sign-in code.') }
    finally { setBusy(false) }
  }
  return <div className={`account-auth ${compact ? 'is-compact' : ''}`}>
    {!sent ? <form className="account-auth-form" onSubmit={(event) => void sendCode(event)}><label className="field"><span>Email address</span><input className="input input-sm" type="email" autoComplete="email" inputMode="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" /></label><button className="btn btn-primary btn-sm" disabled={busy || !email.trim()}>{busy ? 'Sending…' : 'Send sign-in code'}</button></form> : <form className="account-auth-form" onSubmit={(event) => void verifyCode(event)}><p className="account-auth-email">Code sent to <strong>{email}</strong></p><label className="field"><span>Verification code</span><input className="input input-sm" type="text" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6,10}" maxLength={10} required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 10))} placeholder="Enter the code from your email" /></label><div className="form-actions"><button className="btn btn-primary btn-sm" disabled={busy || code.length < 6}>{busy ? 'Checking…' : 'Verify and sign in'}</button><button className="btn btn-ghost btn-sm" type="button" onClick={() => void resendCode()} disabled={busy}>{busy ? 'Sending…' : 'Resend code'}</button><button className="btn btn-ghost btn-sm" type="button" onClick={() => { setSent(false); setCode(''); setFeedback(''); setFormError('') }}>Change email</button></div></form>}
    {feedback && <p className="account-feedback" role="status">{feedback}</p>}{formError && <p className="form-error" role="alert">{formError}</p>}
  </div>
}

function AccountSection({ user, authReady, syncing, syncError, onMigrate }: { user: User | null; authReady: boolean; syncing: boolean; syncError: string; onMigrate: (passphrase: string) => Promise<void> }) {
  const [passphrase, setPassphrase] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState('')
  const [complete, setComplete] = useState(false)
  const [busy, setBusy] = useState(false)
  const migrate = async () => {
    setBusy(true); setError(''); setComplete(false)
    try { await onMigrate(passphrase); setPassphrase(''); setConfirmation(''); setComplete(true) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not migrate the account snapshot.') }
    finally { setBusy(false) }
  }
  return <section className="manage-section account-section"><div className="section-heading"><div><h2>Existing account data</h2><p>Use this one-time path to bring an older Supabase snapshot onto this device.</p></div></div>
    {!cloudSyncConfigured ? <p className="account-unavailable">This build has no legacy account connection. Existing data on this device is preserved; use the encrypted backup controls above.</p> : !authReady ? <div className="storage-status"><span className="loading loading-spinner loading-xs" />Checking for an existing account…</div> : user ? <>
      <p className="account-auth-email">Signed in as <strong>{user.email}</strong>. Cadence no longer syncs automatically. This action merges the legacy snapshot here, then downloads an encrypted backup.</p>
      <div className="vault-fields"><label className="field"><span>Backup passphrase</span><input className="input input-sm" type="password" autoComplete="new-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} /></label><label className="field"><span>Confirm passphrase</span><input className="input input-sm" type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label></div>
      <button className="btn btn-primary btn-sm" type="button" disabled={busy || syncing || passphrase.length < 10 || passphrase !== confirmation} onClick={() => void migrate()}>{busy || syncing ? 'Preparing backup…' : 'Load account data and download backup'}</button>
      {complete && <p className="account-feedback" role="status">The encrypted migration backup is ready. Save it somewhere safe.</p>}
      {error && <p className="form-error" role="alert">{error}</p>}{syncError && <p className="form-error" role="alert">{syncError}</p>}
      <button className="account-sign-out" onClick={() => { void supabase?.auth.signOut() }}>Sign out on this device</button>
    </> : <><p className="account-auth-email">Sign in only if you used account sync in an older Cadence build and need to fetch its latest snapshot.</p><EmailCodeForm /></>}
  </section>
}

function ManagePage({ data, onRefresh, onAddArea, onSettings, onMessage, onWipeData, user, authReady, syncing, syncError, onMigrate }: { data: AppData; onRefresh: () => Promise<void>; onAddArea: (name: string) => Promise<void>; onSettings: (patch: Partial<AppSettings>) => void; onMessage: (message: string) => void; onWipeData: () => Promise<void>; user: User | null; authReady: boolean; syncing: boolean; syncError: string; onMigrate: (passphrase: string) => Promise<void> }) {
  const [areaName, setAreaName] = useState('')
  const [editingArea, setEditingArea] = useState<string | null>(null)
  const [addingHabitTo, setAddingHabitTo] = useState<string | null>(null)
  const pixelPack = (data.settings.stylePack ?? 'pixel-cream') === 'pixel-cream' || data.settings.stylePack === 'pixel-charcoal'
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  const appIcon = appIconVariant(data.settings.theme, data.settings.accent, data.settings.stylePack ?? 'pixel-cream', systemDark)
  const selectedTheme = data.settings.theme === 'system' ? (systemDark ? 'dark' : 'light') : data.settings.theme
  const [editingHabit, setEditingHabit] = useState<string | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [draggedArea, setDraggedArea] = useState<string | null>(null)
  const [dropTargetArea, setDropTargetArea] = useState<string | null>(null)
  const [touchAreaDragging, setTouchAreaDragging] = useState(false)
  const [collapsedAreas, setCollapsedAreas] = useState<Record<string, boolean>>({})
  const areaHoldTimer = useRef<number | null>(null)
  const areaPointerStart = useRef<{ id: string; x: number; y: number; card: HTMLElement; handle: HTMLElement } | null>(null)
  const areaTouchDrag = useRef(false)
  useEffect(() => () => { if (areaHoldTimer.current !== null) window.clearTimeout(areaHoldTimer.current) }, [])
  useEffect(() => {
    if (!touchAreaDragging) return
    const preventScroll = (event: globalThis.TouchEvent) => event.preventDefault()
    document.addEventListener('touchmove', preventScroll, { passive: false })
    return () => document.removeEventListener('touchmove', preventScroll)
  }, [touchAreaDragging])
  const areas = data.areas.filter((area) => showArchived || !area.archivedAt)
  const manageWeekStart = weekStart(todayKey(data.settings.dayBoundaryHour), 1)
  const habitSummary = (habit: Habit) => {
    const dates = dateRange(manageWeekStart, shiftDate(manageWeekStart, 6)).filter((date) => date >= habit.startsOn && (!habit.archivedAt || date <= habit.archivedAt.slice(0, 10)))
    const scheduled = habit.schedule.type === 'weekly' ? habit.schedule.count : dates.filter((date) => isHabitScheduledOn(habit, date)).length
    const doneDates = new Set([...data.logs.filter((log) => log.habitId === habit.id && dates.includes(log.date)).map((log) => log.date), ...data.tasks.filter((task) => task.habitId === habit.id && task.completedAt && dates.includes(task.date)).map((task) => task.date)])
    const done = habit.schedule.type === 'weekly' ? Math.min(scheduled, doneDates.size) : [...doneDates].filter((date) => isHabitScheduledOn(habit, date)).length
    const linkedTasks = data.tasks.filter((task) => task.habitId === habit.id && dates.includes(task.date)).length
    return `${scheduled ? `${Math.round(done / scheduled * 100)}% rhythm` : 'No scheduled days'} · ${linkedTasks} linked ${linkedTasks === 1 ? 'task' : 'tasks'} this week`
  }
  const updateArea = async (area: Area) => { await saveArea(area); await onRefresh(); setEditingArea(null); onMessage('Area saved') }
  const updateHabit = async (habit: Habit) => { await saveHabit(habit); await onRefresh(); setEditingHabit(null); setAddingHabitTo(null); onMessage('Habit saved') }
  const dropArea = async (targetId: string, sourceId: string) => {
    if (!sourceId || sourceId === targetId) return
    const ordered = [...areas]
    const from = ordered.findIndex((area) => area.id === sourceId)
    const to = ordered.findIndex((area) => area.id === targetId)
    if (from < 0 || to < 0) return
    const [moved] = ordered.splice(from, 1)
    ordered.splice(to, 0, moved!)
    await Promise.all(ordered.map((area, position) => saveArea({ ...area, position })))
    setDraggedArea(null)
    await onRefresh()
  }
  const startTouchAreaDrag = (event: ReactPointerEvent<HTMLButtonElement>, areaId: string) => {
    if (event.pointerType !== 'touch' || event.button !== 0) return
    event.preventDefault()
    const handle = event.currentTarget
    const card = handle.closest<HTMLElement>('.manage-area')
    if (!card) return
    areaPointerStart.current = { id: areaId, x: event.clientX, y: event.clientY, card, handle }
    const pointerId = event.pointerId
    areaHoldTimer.current = window.setTimeout(() => {
      areaHoldTimer.current = null
      areaTouchDrag.current = true
      setDraggedArea(areaId)
      setTouchAreaDragging(true)
      try { handle.setPointerCapture(pointerId) } catch { /* The touch ended while the hold was arming. */ }
    }, 320)
  }
  const moveTouchAreaDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = areaPointerStart.current
    if (!start) return
    if (areaHoldTimer.current !== null && Math.abs(event.clientX - start.x) + Math.abs(event.clientY - start.y) > 10) {
      window.clearTimeout(areaHoldTimer.current)
      areaHoldTimer.current = null
    }
    if (!areaTouchDrag.current) return
    event.preventDefault()
    start.card.style.transform = `translate3d(0, ${event.clientY - start.y}px, 0)`
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.manage-area')
    setDropTargetArea(target?.dataset.areaId ?? null)
  }
  const finishTouchAreaDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (areaHoldTimer.current !== null) window.clearTimeout(areaHoldTimer.current)
    areaHoldTimer.current = null
    const start = areaPointerStart.current
    if (!start || !areaTouchDrag.current) { areaPointerStart.current = null; return }
    event.preventDefault()
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.manage-area')
    start.card.style.transform = ''
    areaPointerStart.current = null
    areaTouchDrag.current = false
    setTouchAreaDragging(false)
    setDraggedArea(null)
    setDropTargetArea(null)
    if (target?.dataset.areaId) void dropArea(target.dataset.areaId, start.id)
  }
  return <>
    <section className="manage-heading"><h1>Settings</h1><p className="page-subtitle">Areas, habits and how Cadence feels</p></section>
    <section className="manage-section"><div className="section-heading"><div><h2>Areas and habits</h2><p>Hold the grip to reorder. Use the chevron to collapse an area.</p></div><label className="archive-toggle"><input className="checkbox checkbox-sm" type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />Show archived</label></div>
      <div className="manage-area-list">{areas.map((area) => <section data-area-id={area.id} className={`manage-area ${area.archivedAt ? 'is-archived' : ''} ${draggedArea === area.id ? 'is-dragged' : ''} ${dropTargetArea === area.id && draggedArea !== area.id ? 'is-drop-target' : ''} ${collapsedAreas[area.id] ? 'is-collapsed' : ''}`} key={area.id} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const id = event.dataTransfer.getData('application/cadence-area'); if (id) void dropArea(area.id, id) }}>
        <div className="manage-area-heading"><button type="button" className="icon-button area-drag-handle" draggable={! ('ontouchstart' in window)} aria-label={`Drag ${area.name} to reorder`} title="Hold and drag to reorder" onPointerDown={(event) => startTouchAreaDrag(event, area.id)} onPointerMove={moveTouchAreaDrag} onPointerUp={finishTouchAreaDrag} onPointerCancel={() => { if (areaHoldTimer.current !== null) window.clearTimeout(areaHoldTimer.current); areaHoldTimer.current = null; const start = areaPointerStart.current; if (start) start.card.style.transform = ''; areaPointerStart.current = null; areaTouchDrag.current = false; setTouchAreaDragging(false); setDraggedArea(null); setDropTargetArea(null) }} onDragStart={(event) => { event.dataTransfer.setData('application/cadence-area', area.id); event.dataTransfer.effectAllowed = 'move'; setDraggedArea(area.id) }} onDragEnd={() => setDraggedArea(null)}><GripVertical size={16} /></button><button type="button" className="icon-button area-collapse-toggle" aria-label={`${collapsedAreas[area.id] ? 'Expand' : 'Collapse'} ${area.name}`} aria-expanded={!collapsedAreas[area.id]} aria-controls={`manage-area-content-${area.id}`} onClick={() => setCollapsedAreas((value) => ({ ...value, [area.id]: !value[area.id] }))}><ChevronDown size={16} /></button><IconMark color={area.color} />{editingArea === area.id ? <input className="input input-sm area-rename" defaultValue={area.name} onBlur={(event) => { const name = event.target.value.trim(); if (name && name !== area.name) void updateArea({ ...area, name }); else setEditingArea(null) }} onKeyDown={(event) => { if (event.key === 'Enter') { event.currentTarget.blur() } if (event.key === 'Escape') setEditingArea(null) }} /> : <button className="manage-area-name" onClick={() => setEditingArea(area.id)}>{area.name}</button>}
          <select className="select select-xs area-color-select" aria-label={`Color for ${area.name}`} value={area.color} onChange={(event) => void updateArea({ ...area, color: event.target.value as AreaColor })}>{AREA_COLORS.map((color) => <option key={color} value={color}>{color}</option>)}</select>
          <button className="btn btn-ghost btn-xs" onClick={() => setAddingHabitTo(addingHabitTo === area.id ? null : area.id)}><Plus size={13} />Habit</button>
          <button className="btn btn-ghost btn-xs" onClick={() => { if (area.archivedAt || window.confirm(`Archive ${area.name}? Its history will be kept, and you can restore it later.`)) void updateArea({ ...area, archivedAt: area.archivedAt ? undefined : todayKey(data.settings.dayBoundaryHour) }) }}>{area.archivedAt ? 'Restore' : <><Archive size={13} />Archive</>}</button>
        </div>
        <div className="manage-area-content" id={`manage-area-content-${area.id}`} hidden={collapsedAreas[area.id]}><div className="manage-habit-list">{data.habits.filter((habit) => habit.areaId === area.id && (showArchived || !habit.archivedAt)).map((habit) => <SwipeReveal key={habit.id} action={habit.archivedAt ? 'Restore' : 'Remove'} onAction={() => void updateHabit({ ...habit, archivedAt: habit.archivedAt ? undefined : todayKey(data.settings.dayBoundaryHour) })}><div className={`manage-habit-item ${habit.archivedAt ? 'is-archived' : ''}`}>
          {editingHabit === habit.id ? <HabitEditor areaId={area.id} position={habit.position} initial={habit} lockTracking={data.logs.some((log) => log.habitId === habit.id)} onSave={updateHabit} onCancel={() => setEditingHabit(null)} /> : <><div className="manage-habit-copy"><strong>{habit.name}</strong><span>{habit.tracking === 'check' ? 'Done / not done' : `${habit.unit}${formatTarget(habit) ? ` · ${formatTarget(habit)}` : ''}`}<small>{scheduleLabel(habit.schedule)}</small><small>{habitSummary(habit)}</small></span>{habit.note && <small>{habit.note}</small>}</div><button className="btn btn-ghost btn-xs" onClick={() => setEditingHabit(habit.id)}>Edit</button><button className="btn btn-ghost btn-sm manage-habit-action" aria-label={habit.archivedAt ? `Restore ${habit.name}` : `Remove ${habit.name} from daily tracking; keep its history`} title={habit.archivedAt ? 'Restore habit' : 'Remove from daily tracking; past logs stay in your history'} onClick={() => void updateHabit({ ...habit, archivedAt: habit.archivedAt ? undefined : todayKey(data.settings.dayBoundaryHour) })}>{habit.archivedAt ? 'Restore' : 'Remove'}</button></>}
        </div></SwipeReveal>)}
          {addingHabitTo === area.id && <HabitEditor areaId={area.id} position={data.habits.filter((habit) => habit.areaId === area.id).length} startsOn={todayKey(data.settings.dayBoundaryHour)} onSave={updateHabit} onCancel={() => setAddingHabitTo(null)} />}
          {data.habits.filter((habit) => habit.areaId === area.id && !habit.archivedAt).length === 0 && addingHabitTo !== area.id && <p className="empty-inline">No habits in this area yet.</p>}
        </div></div>
      </section>)}</div>
      <form className="manage-add-area" onSubmit={(event) => { event.preventDefault(); if (areaName.trim()) { void onAddArea(areaName); setAreaName('') } }}><input className="input input-sm" value={areaName} onChange={(event) => setAreaName(event.target.value)} placeholder="New area" aria-label="New area name" /><button className="btn btn-ghost btn-sm" disabled={!areaName.trim()}><Plus size={14} />Add area</button></form>
    </section>
    <section className="manage-section preferences-section"><div className="section-heading"><div><h2>Appearance</h2><p>{pixelPack ? 'Choose light or dark, then pick an accent. Optional themes set their own colors.' : 'This theme has its own colors. Choose Cadence to customize light or dark and the accent.'}</p></div></div>
      <div className="theme-choices" role="group" aria-label="Color theme">{([{ id: 'light', label: 'Light', icon: <Sun size={15} /> }, { id: 'dark', label: 'Dark', icon: <Moon size={15} /> }] as const).map(({ id, label, icon }) => <button className={`theme-option ${selectedTheme === id ? 'selected' : ''}`} aria-pressed={selectedTheme === id} disabled={!pixelPack} title={!pixelPack ? 'Color mode is set by this theme' : undefined} key={id} onClick={() => void onSettings({ theme: id })}>{icon}{label}</button>)}</div>
      <div className="accent-choices" role="group" aria-label="Accent color">{ACCENTS.map((accent) => <button key={accent.id} className={`accent-choice accent-${accent.id} ${data.settings.accent === accent.id ? 'selected' : ''}`} aria-label={`${accent.label} accent`} aria-pressed={data.settings.accent === accent.id} disabled={!pixelPack} title={!pixelPack ? 'Accent is fixed by this style pack' : undefined} onClick={() => void onSettings({ accent: accent.id })}><span />{accent.label}</button>)}</div>
      <div className="preference-row style-pack-row"><div><strong>Theme</strong><small>Optional themes change color, border and type; layout stays the same.</small></div><div className="style-pack-options" role="group" aria-label="Theme">{([['pixel-cream', 'Cadence'], ['terminal-blue', 'Terminal blue'], ['midnight-arcade', 'Midnight arcade'], ['blueprint', 'Blueprint'], ['sticker-pop', 'Sticker pop'], ['handheld-green', 'Handheld green']] as const).map(([id, label]) => <button key={id} type="button" className={`btn btn-xs ${((data.settings.stylePack ?? 'pixel-cream') === id || (id === 'pixel-cream' && data.settings.stylePack === 'pixel-charcoal')) ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={(data.settings.stylePack ?? 'pixel-cream') === id || (id === 'pixel-cream' && data.settings.stylePack === 'pixel-charcoal')} onClick={() => void onSettings({ stylePack: id })}>{label}</button>)}</div></div>
      <div className="preference-row"><div><strong>App icon</strong><small>Preview follows your theme and accent. iOS caches installed icons; back up before reinstalling to refresh one.</small></div><span className="app-icon-preview"><img data-app-icon-preview src={appIconAsset(appIcon, 'png')} alt="Cadence Home Screen icon preview" /></span></div>
      <div className="preference-row"><div><strong>Motion</strong><small>Short transitions never delay input. Reduce Motion starts in Off.</small></div><div className="join" role="group" aria-label="Motion preference">{(['off', 'calm', 'lively'] as const).map((motion) => <button key={motion} className={`join-item btn btn-sm ${data.settings.motion === motion ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={data.settings.motion === motion} onClick={() => void onSettings({ motion })}>{motion[0]!.toUpperCase() + motion.slice(1)}</button>)}</div></div>
      <div className="preference-row"><div><strong>Celebrations</strong><small>Sparks and the all-done finale play in Lively.</small></div><input className="toggle toggle-sm" type="checkbox" checked={data.settings.celebrationsEnabled ?? true} aria-label="Enable celebrations" onChange={(event) => void onSettings({ celebrationsEnabled: event.target.checked })} /></div>
      <div className="preference-row"><div><strong>Splash screen</strong><small>Quick is a short beat. Full plays on first launch.</small></div><div className="join" role="group" aria-label="Splash screen preference">{(['off', 'quick', 'full'] as const).map((splash) => <button key={splash} className={`join-item btn btn-sm ${data.settings.splashScreen === splash ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={data.settings.splashScreen === splash} onClick={() => void onSettings({ splashScreen: splash })}>{splash.toUpperCase()}</button>)}</div></div>
      <div className="preference-row"><div><strong>Today layout</strong><small>Choose how areas are organized by default.</small></div><div className="join" role="group" aria-label="Default Today layout">{(['list', 'cards', 'deck'] as const).map((view) => <button key={view} className={`join-item btn btn-xs ${data.settings.todayView === view ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={data.settings.todayView === view} onClick={() => void onSettings({ todayView: view })}>{view[0]!.toUpperCase() + view.slice(1)}</button>)}</div></div>
      <div className="storage-status">Records stay on this device<span className="storage-separator">·</span>Edit any past day from Today</div>
    </section>
    <FutureWorkSection reminders={data.settings.reminders.length} />
    <VaultSection onRefresh={onRefresh} onMessage={onMessage} />
    <AccountSection user={user} authReady={authReady} syncing={syncing} syncError={syncError} onMigrate={onMigrate} />
    <ResetDataSection onWipeData={onWipeData} />
  </>
}

function ResetDataSection({ onWipeData }: { onWipeData: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const wipe = async () => {
    setBusy(true)
    setError('')
    try {
      await onWipeData()
      dialog.current?.close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not wipe this device’s data.')
    } finally {
      setBusy(false)
    }
  }
  return <section className="manage-section reset-data-section"><div className="section-heading"><div><h2>Wipe all data</h2><p>Erase this Cadence vault from this browser and return to setup.</p></div></div>
    <button className="btn btn-error btn-sm" type="button" onClick={() => { setError(''); dialog.current?.showModal() }}>Wipe this device’s data</button>
    <dialog ref={dialog} className="modal wipe-data-dialog" aria-labelledby="wipe-data-title" onClick={(event) => { if (event.target === event.currentTarget && !busy) dialog.current?.close() }}>
      <div className="modal-box"><h2 id="wipe-data-title">Wipe this Cadence vault?</h2><p>This permanently erases your areas, habits, tasks, logs, notes, and preferences stored on this device. Cadence will return to setup.</p><p>Downloaded backups and any separate legacy Supabase account are not affected.</p>{error && <p className="form-error" role="alert">{error}</p>}<div className="modal-action"><button className="btn btn-ghost" type="button" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button><button className="btn btn-error" type="button" disabled={busy} onClick={() => void wipe()}>{busy ? 'Wiping…' : 'Wipe and restart'}</button></div></div>
      <form method="dialog" className="modal-backdrop"><button aria-label="Close confirmation" disabled={busy}>close</button></form>
    </dialog>
  </section>
}

function FutureWorkSection({ reminders }: { reminders: number }) {
  return <section className="manage-section future-work-section"><div className="section-heading"><div><h2>Future work</h2><p>These features are unavailable in the current web version.</p></div><span className="future-work-badge">NATIVE APP</span></div>
    <div className="future-work-row"><div><strong>Haptics</strong><small>Requires native iPhone support.</small></div><span className="future-work-state">Unavailable</span></div>
    <div className="future-work-row"><div><strong>Note sounds</strong><small>Audio feedback is not wired up yet.</small></div><span className="future-work-state">Unavailable</span></div>
    <div className="future-work-row"><div><strong>Reminders</strong><small>{reminders ? `${reminders} saved reminder${reminders === 1 ? '' : 's'} retained; notifications are inactive.` : 'Local notifications need native app support.'}</small></div><span className="future-work-state">Unavailable</span></div>
  </section>
}

type VaultConflict = { id: string; label: string; local: string; incoming: string }

function findVaultConflicts(local: VaultSnapshot, incoming: VaultSnapshot): VaultConflict[] {
  const conflicts: VaultConflict[] = []
  const compare = <T,>(collection: string, localItems: T[], incomingItems: T[], keyOf: (item: T) => string, labelOf: (item: T) => string) => {
    const localByKey = new Map(localItems.map((item) => [keyOf(item), item]))
    for (const item of incomingItems) {
      const key = keyOf(item)
      const current = localByKey.get(key)
      if (current && JSON.stringify(current) !== JSON.stringify(item)) conflicts.push({ id: `${collection}:${key}`, label: labelOf(item), local: JSON.stringify(current, null, 2), incoming: JSON.stringify(item, null, 2) })
    }
  }
  compare('areas', local.areas, incoming.areas, (item) => item.id, (item) => `Area · ${item.name}`)
  compare('habits', local.habits, incoming.habits, (item) => item.id, (item) => `Habit · ${item.name}`)
  compare('logs', local.logs, incoming.logs, (item) => `${item.habitId}:${item.date}`, (item) => `Habit log · ${item.date}`)
  compare('tasks', local.tasks, incoming.tasks, (item) => item.id, (item) => `Task · ${item.title}`)
  compare('skips', local.skips, incoming.skips, (item) => `${item.habitId}:${item.date}`, (item) => `Skipped habit · ${item.date}`)
  compare('areaNotes', local.areaNotes, incoming.areaNotes, (item) => item.id, (item) => `Area note · ${item.date}`)
  return conflicts
}

function VaultSection({ onRefresh, onMessage }: { onRefresh: () => Promise<void>; onMessage: (message: string) => void }) {
  const [exportPassphrase, setExportPassphrase] = useState('')
  const [exportConfirmation, setExportConfirmation] = useState('')
  const [importPassphrase, setImportPassphrase] = useState('')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [incoming, setIncoming] = useState<VaultSnapshot | null>(null)
  const [local, setLocal] = useState<VaultSnapshot | null>(null)
  const [replace, setReplace] = useState(false)
  const [choices, setChoices] = useState<Record<string, 'local' | 'incoming'>>({})
  const [backupSaved, setBackupSaved] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const conflicts = incoming && local && !replace ? findVaultConflicts(local, incoming) : []

  const exportBackup = async () => {
    setBusy(true); setError('')
    try {
      const snapshot = await loadVaultSnapshot()
      const file = await encryptVault(snapshot, exportPassphrase)
      downloadVault(file, `cadence-${todayKey()}.cadence`)
      setExportPassphrase(''); setExportConfirmation('')
      onMessage('Encrypted vault backup created')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not create the vault backup.') }
    finally { setBusy(false) }
  }

  const reviewImport = async () => {
    if (!selectedFile) return
    setBusy(true); setError('')
    try {
      const decoded = await decryptVault(selectedFile, importPassphrase)
      const current = await loadVaultSnapshot()
      if (decoded.vaultId !== current.vaultId && !replace) throw new Error('This file belongs to a different vault. Select Replace this vault only if you intend to replace all data on this device.')
      setIncoming(decoded); setLocal(current); setChoices({}); setBackupSaved(false)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not read this vault file.') }
    finally { setBusy(false) }
  }

  const createPreImportBackup = async () => {
    if (!local) return
    setBusy(true); setError('')
    try {
      const latest = await loadVaultSnapshot()
      const file = await encryptVault(latest, importPassphrase)
      downloadVault(file, `cadence-before-import-${todayKey()}.cadence`)
      setBackupSaved(true)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not create the pre-import backup.') }
    finally { setBusy(false) }
  }

  const applyImport = async () => {
    if (!incoming || !backupSaved || conflicts.some((item) => !choices[item.id])) return
    setBusy(true); setError('')
    try {
      await applyVaultSnapshot(incoming, choices, replace)
      setIncoming(null); setLocal(null); setSelectedFile(null); setImportPassphrase(''); setReplace(false)
      await onRefresh()
      onMessage(replace ? 'Vault replaced from encrypted backup' : 'Vault backup merged')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not apply this vault file.') }
    finally { setBusy(false) }
  }

  return <section className="manage-section vault-section"><div className="section-heading"><div><h2>Vault backup and transfer</h2><p>Encrypted files are the way to back up or move this vault between devices.</p></div><KeyRound size={17} aria-hidden="true" /></div>
    <p className="vault-privacy">Your working data stays in this browser. A backup contains your records and is encrypted with your passphrase.</p>
    <div className="vault-action-block"><h3>Create a backup</h3><div className="vault-fields"><label className="field"><span>Passphrase</span><input className="input input-sm" type="password" autoComplete="new-password" value={exportPassphrase} onChange={(event) => setExportPassphrase(event.target.value)} /></label><label className="field"><span>Confirm passphrase</span><input className="input input-sm" type="password" autoComplete="new-password" value={exportConfirmation} onChange={(event) => setExportConfirmation(event.target.value)} /></label></div><button className="btn btn-primary btn-sm" type="button" disabled={busy || exportPassphrase.length < 10 || exportPassphrase !== exportConfirmation} onClick={() => void exportBackup()}><Download size={14} />{busy ? 'Preparing…' : 'Download encrypted backup'}</button></div>
    <div className="vault-action-block"><h3>Restore or transfer</h3><label className="field"><span>Backup file</span><input className="file-input file-input-sm" type="file" accept=".cadence,application/vnd.cadence.vault+json" onChange={(event) => { setSelectedFile(event.target.files?.[0] ?? null); setIncoming(null); setLocal(null); setBackupSaved(false); setError('') }} /></label><label className="field"><span>File passphrase</span><input className="input input-sm" type="password" autoComplete="current-password" value={importPassphrase} onChange={(event) => setImportPassphrase(event.target.value)} /></label><label className="vault-replace-option"><input className="checkbox checkbox-sm" type="checkbox" checked={replace} onChange={(event) => { setReplace(event.target.checked); setIncoming(null); setBackupSaved(false) }} /><span><strong>Replace this device's vault</strong><small>Use only when you intend to replace all local records. A different vault cannot merge into this one.</small></span></label><button className="btn btn-ghost btn-sm" type="button" disabled={busy || !selectedFile || !importPassphrase} onClick={() => void reviewImport()}><Upload size={14} />Review backup</button></div>
    {incoming && local && <div className="vault-preview"><h3>{replace ? 'Replace preview' : 'Merge review'}</h3><p>{replace ? `This will replace this device's data with ${incoming.areas.length} areas, ${incoming.habits.length} habits, and ${incoming.tasks.length} tasks.` : `New records will be added. ${conflicts.length} records differ on both copies and need your choice.`}</p>{conflicts.map((conflict) => <fieldset className="vault-conflict" key={conflict.id}><legend>{conflict.label}</legend><div><pre><strong>This device</strong>{conflict.local}</pre><pre><strong>Backup file</strong>{conflict.incoming}</pre></div><div className="form-actions"><button type="button" className={`btn btn-sm ${choices[conflict.id] === 'local' ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={choices[conflict.id] === 'local'} onClick={() => setChoices((value) => ({ ...value, [conflict.id]: 'local' }))}>Keep this device</button><button type="button" className={`btn btn-sm ${choices[conflict.id] === 'incoming' ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={choices[conflict.id] === 'incoming'} onClick={() => setChoices((value) => ({ ...value, [conflict.id]: 'incoming' }))}>Use backup version</button></div></fieldset>)}<div className="vault-apply"><button className="btn btn-ghost btn-sm" type="button" disabled={busy || backupSaved} onClick={() => void createPreImportBackup()}><Download size={14} />{backupSaved ? 'Pre-import backup downloaded' : 'Download current vault backup'}</button><button className="btn btn-primary btn-sm" type="button" disabled={busy || !backupSaved || conflicts.some((item) => !choices[item.id])} onClick={() => void applyImport()}>{busy ? 'Applying…' : replace ? 'Replace vault' : 'Apply merge'}</button></div><small>Save the pre-import backup before applying the changes.</small></div>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>
}

function scheduleLabel(schedule: HabitSchedule): string {
  if (schedule.type === 'daily') return 'Every day'
  if (schedule.type === 'weekly') return `${schedule.count} times a week`
  if (schedule.type === 'none') return 'No schedule'
  return schedule.days.map((day) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]).join(', ')
}
