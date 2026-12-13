import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import {
  BarChart3, CalendarDays, Check, ChevronRight, Plus, Settings2, Smartphone, X,
} from 'lucide-react'
import {
  completeSetup, deleteLog, deleteTask, exitDemoMode, loadAppData, newId, resetLocalVault, startDemoData,
  deleteHabitSkip, saveArea, saveAreaNote, saveHabit, saveHabitSkip, saveLog, saveSettings, saveTask,
  applyVaultSnapshot, LIVE_VAULT_LOCKED, lockLiveVault, unlockLiveVault, restoreLockedVaultFromBackup,
} from './data/database'
import { decryptVault } from './data/vault'
import { shiftDate, todayKey } from './domain/dates'
import { AREA_COLORS } from './domain/areas'
import { MetricsPage } from './features/metrics/MetricsPage'
import { TodayPage, type TaskOptions } from './features/today/TodayPage'
import { ManagePage } from './features/settings/ManagePage'
import { HabitEditor } from './components/HabitEditor'
import { IconMark, CadenceMark } from './components/AreaMarks'
import { SwipeReveal } from './components/SwipeReveal'
import { habitOnDate, isValidHabitValue } from './domain/habits'
import type { AccentColor, AppData, AppSettings, Area, Habit, HabitLog, HabitSkip, StylePack, TrackingTask, VaultSnapshot } from './domain/types'

type Page = 'today' | 'metrics' | 'manage'
type ThemeChoice = AppSettings['theme']
type UndoToastAction = { successMessage: string; run: () => Promise<void> }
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
  const [phonePreviewOpen, setPhonePreviewOpen] = useState(false)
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

  useEffect(() => { void refresh() }, [])
  useEffect(() => {
    const onLocalWriteError = (event: Event) => {
      const message = (event as CustomEvent<string>).detail
      if (message) setMessage(message)
    }
    window.addEventListener('cadence:local-write-error', onLocalWriteError)
    return () => window.removeEventListener('cadence:local-write-error', onLocalWriteError)
  }, [])
  useEffect(() => {
    const onLocked = () => { setData(null); setError(LIVE_VAULT_LOCKED) }
    const onProtectionDisabled = () => { void refresh() }
    window.addEventListener('cadence:live-vault-locked', onLocked)
    window.addEventListener('cadence:live-vault-disabled', onProtectionDisabled)
    return () => { window.removeEventListener('cadence:live-vault-locked', onLocked); window.removeEventListener('cadence:live-vault-disabled', onProtectionDisabled) }
  }, [])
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
  useAppearance(data?.settings.theme ?? 'system', data?.settings.accent ?? 'blue', data?.settings.motion ?? 'calm', data?.settings.stylePack ?? 'pixel-cream', data !== null)

  const persistLog = async (habit: Habit, value: true | number, note: string, date = selectedDate) => {
    const datedHabit = habitOnDate(habit, date)
    if (!isValidHabitValue(datedHabit, value)) {
      setMessage(datedHabit.tracking === 'number' ? `${habit.name} needs a numeric value` : `${habit.name} needs a completed check-in`)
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
    const datedHabit = habit ? habitOnDate(habit, task.date) : undefined
    const hasValidValue = datedHabit ? isValidHabitValue(datedHabit, value) : value === true
    if (!hasValidValue) {
      setMessage(datedHabit?.tracking === 'number' ? `${habit!.name} needs a numeric value` : 'Complete this task with a valid value')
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
    const target = ordered(areaId)
    const pending = target.filter((item) => !item.completedAt)
    const completed = target.filter((item) => Boolean(item.completedAt))
    const sameGroup = task.completedAt ? completed : pending
    const groupOffset = task.completedAt ? pending.length : 0
    const targetIndex = Math.max(0, Math.min(position - groupOffset, sameGroup.length))
    sameGroup.splice(targetIndex, 0, { ...task, areaId, updatedAt: Date.now() })
    const moving = task.completedAt ? [...pending, ...completed] : [...pending, ...completed]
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

  if (!data && error === LIVE_VAULT_LOCKED) return <LiveVaultUnlock onUnlock={async (passphrase) => { await unlockLiveVault(passphrase); await refresh() }} onRestore={async (snapshot) => { await restoreLockedVaultFromBackup(snapshot); await refresh() }} />
  if (!data && error) return <main className="system-screen"><h1>Cadence could not open</h1><p>{error}</p><button className="btn" onClick={() => void refresh()}>Try again</button></main>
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
        {page === 'metrics' && <MetricsPage areas={data.areas} habits={data.habits} logs={data.logs} tasks={data.tasks} dayBoundaryHour={data.settings.dayBoundaryHour} onViewDate={(date) => { setSelectedDate(date); setPage('today') }} />}
        {page === 'manage' && <ManagePage data={data} onRefresh={refresh} onAddArea={addArea} onSettings={updateSettings} onMessage={setMessage} onWipeData={wipeLocalData} onLockVault={() => { lockLiveVault(); setData(null); setError(LIVE_VAULT_LOCKED) }} appIconPreview={appIconAsset(appIconVariant(data.settings.theme, data.settings.accent, data.settings.stylePack ?? 'pixel-cream', window.matchMedia('(prefers-color-scheme: dark)').matches), 'png')} />}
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
      <p className="restore-vault-footnote">This restores a backup on this device; it does not enable live sync.</p>
      <div className="modal-action">{incoming ? <button className="btn btn-error" type="button" disabled={busy} onClick={() => void restore()}>{busy ? 'Restoring…' : 'Replace with this vault'}</button> : <button className="btn btn-primary" type="button" disabled={busy || !file || !passphrase} onClick={() => void review()}>{busy ? 'Checking backup…' : 'Review backup'}</button>}<button className="btn btn-ghost" type="button" disabled={busy} onClick={() => { dialog.current?.close(); onClose() }}>Cancel</button></div>
    </div>
    <form method="dialog" className="modal-backdrop"><button aria-label="Close restore dialog" disabled={busy}>close</button></form>
  </dialog>
}

function LiveVaultUnlock({ onUnlock, onRestore }: { onUnlock: (passphrase: string) => Promise<void>; onRestore: (snapshot: VaultSnapshot) => Promise<void> }) {
  const [passphrase, setPassphrase] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [restoreOpen, setRestoreOpen] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true); setError('')
    try { await onUnlock(passphrase) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not unlock this local vault.') }
    finally { setBusy(false) }
  }
  return <main className="system-screen live-vault-unlock"><CadenceMark /><h1>Unlock Cadence</h1><p>This vault is encrypted on this device. Enter its passphrase to continue.</p><form onSubmit={(event) => void submit(event)}><label className="field"><span>Vault passphrase</span><input className="input" type="password" autoComplete="current-password" autoFocus value={passphrase} onChange={(event) => setPassphrase(event.target.value)} /></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="btn btn-primary" disabled={busy || !passphrase}>{busy ? 'Unlocking…' : 'Unlock vault'}</button></form><button className="btn btn-ghost btn-sm" type="button" onClick={() => setRestoreOpen(true)}>Forgot passphrase? Restore a backup</button>{restoreOpen && <RestoreVaultDialog onClose={() => setRestoreOpen(false)} onRestore={onRestore} />}</main>
}
