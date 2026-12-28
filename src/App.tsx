import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import {
  BarChart3, CalendarDays, Check, ChevronRight, Plus, RefreshCw, Settings2, Smartphone, Sparkles, X,
} from 'lucide-react'
import {
  completeSetup, deleteLog, deleteTask, exitDemoMode, loadAppData, newId, resetLocalVault, startDemoData,
  deleteHabitSkip, saveArea, saveAreaNote, saveHabit, saveHabitSkip, saveLog, saveSettings, saveTask,
  applyVaultSnapshot, LIVE_VAULT_LOCKED, lockLiveVault, unlockLiveVault, restoreLockedVaultFromBackup,
} from './data/database'
import { decryptVault } from './data/vault'
import { usePeerSync } from './data/usePeerSync'
import { shiftDate, todayKey } from './domain/dates'
import { AREA_COLORS } from './domain/areas'
import { MetricsPage } from './features/metrics/MetricsPage'
import { TodayPage, type TaskOptions } from './features/today/TodayPage'
import { ManagePage } from './features/settings/ManagePage'
import { TempoPage } from './features/tempo/TempoPage'
import { clearTempoState } from './tempo/store'
import type { ProposedAction } from './tempo/types'
import { SyncConflictModal } from './features/settings/PeerSyncSection'
import { HabitEditor } from './components/HabitEditor'
import { IconMark, CadenceMark } from './components/AreaMarks'
import { SwipeReveal } from './components/SwipeReveal'
import { habitOnDate, isValidHabitValue } from './domain/habits'
import type { AccentColor, AppData, AppSettings, Area, Habit, HabitLog, HabitSkip, StylePack, TrackingTask, VaultSnapshot } from './domain/types'

type Page = 'today' | 'metrics' | 'tempo' | 'manage'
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
      { transform: landingTransform, opacity: 1, offset: 0.9 },
      { transform: landingTransform, opacity: 0, offset: 1 },
    ], { duration: 300, easing: 'cubic-bezier(.22,.75,.25,1)', fill: 'forwards' })
    const curtainAnimation = curtain.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: .82 }, { opacity: 0, offset: 1 }], { duration: 300, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' })
    const headingAnimation = target.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 60, delay: 250, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'both' })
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
      const headerColor = getComputedStyle(document.documentElement).getPropertyValue('--pixel-header').trim() || (dark ? '#0f0e0c' : '#1c1b19')
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', headerColor)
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

function useVisualViewport() {
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const apply = () => {
      document.documentElement.style.setProperty('--vvh', `${vv.height}px`)
      document.documentElement.style.setProperty('--vvt', `${vv.offsetTop}px`)
    }
    apply()
    vv.addEventListener('resize', apply)
    vv.addEventListener('scroll', apply)
    return () => {
      vv.removeEventListener('resize', apply)
      vv.removeEventListener('scroll', apply)
    }
  }, [])
}

export default function App() {
  useVisualViewport()
  const [data, setData] = useState<AppData | null>(null)
  const [launchSplash, setLaunchSplash] = useState<'static' | 'quick' | 'intro' | 'handoff' | null>('static')
  const [confirmExitDemo, setConfirmExitDemo] = useState(false)
  const [condensedTitles, setCondensedTitles] = useState<Record<Page, string>>({ today: '', metrics: '', tempo: '', manage: '' })
  const tabScrollRef = useRef<Record<Page, number>>({ today: 0, metrics: 0, tempo: 0, manage: 0 })
  const setTodayTitle = useCallback((title: string) => {
    setCondensedTitles((prev) => prev.today === title ? prev : { ...prev, today: title })
  }, [])
  const setMetricsTitle = useCallback((title: string) => {
    setCondensedTitles((prev) => prev.metrics === title ? prev : { ...prev, metrics: title })
  }, [])
  const [tempoResetKey, setTempoResetKey] = useState(0)
  const setTempoTitle = useCallback((title: string) => {
    setCondensedTitles((prev) => prev.tempo === title ? prev : { ...prev, tempo: title })
  }, [])
  const setManageTitle = useCallback((title: string) => {
    setCondensedTitles((prev) => prev.manage === title ? prev : { ...prev, manage: title })
  }, [])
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
  const [scrolledPastHeader, setScrolledPastHeader] = useState(false)
  useEffect(() => {
    const onScroll = () => setScrolledPastHeader(window.scrollY > 52)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [page])
  const activeCondensedTitle = scrolledPastHeader
    ? (condensedTitles[page] || (page === 'today' ? 'TODAY' : page === 'metrics' ? 'METRICS' : page === 'tempo' ? 'TEMPO' : 'SETTINGS'))
    : ''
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
      const destination: Record<string, Page> = { '1': 'today', '2': 'metrics', '3': 'tempo', '4': 'manage' }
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
  const sync = usePeerSync({ onRefresh: refresh, onMessage: setMessage })
  const [syncPickerOpen, setSyncPickerOpen] = useState(false)
  const triggerQuickSync = () => {
    if (sync.busy || sync.state.peers.length === 0) return
    if (sync.state.peers.length === 1) void sync.runSync(sync.state.peers[0]!)
    else setSyncPickerOpen((open) => !open)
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
    if (!full) {
      setLaunchSplash('handoff')
      return
    }
    setLaunchSplash('intro')
    const fullDuration = 1500
    const quickDuration = 560
    const quick = window.setTimeout(() => setLaunchSplash('quick'), fullDuration)
    const handoff = window.setTimeout(() => setLaunchSplash('handoff'), fullDuration + quickDuration)
    splashTimers.current = [quick, handoff]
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
    const seriesId = options.repeatRule ? newId() : undefined
    const createdTasks = dates.map((taskDate) => ({ id: newId(), areaId, ...(habit ? { habitId: habit.id } : {}), date: taskDate, title: taskTitle, ...(options.time ? { time: options.time } : {}), ...(options.repeatRule ? { repeatRule: options.repeatRule, seriesId } : {}), ...(options.note ? { note: options.note } : {}), createdAt }))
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
    await clearTempoState()
    await resetLocalVault()
    setTempoResetKey((k) => k + 1)
    clearUndoAction()
    setPage('today')
    setSelectedDate(todayKey())
    setMessage('')
    await refresh()
  }

  const applyTempoAction = async (action: ProposedAction) => {
    if (!data) return
    const now = Date.now()
    const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, '_')
    const resolveOrCreateAreaId = async (areaRef: string): Promise<string> => {
      const existing = data.areas.find(
        (a) => !a.archivedAt && (a.id === areaRef || norm(a.name) === norm(areaRef)),
      )
      if (existing) return existing.id
      const createdId = newId()
      await saveArea({ id: createdId, name: areaRef, color: 'blue', position: data.areas.length, updatedAt: now })
      return createdId
    }
    switch (action.action_type) {
      case 'create_area': {
        const existing = data.areas.find((a) => !a.archivedAt && norm(a.name) === norm(action.name))
        if (existing) {
          setMessage(`Area "${action.name}" already ready`)
          break
        }
        await saveArea({ id: newId(), name: action.name, color: action.color, position: data.areas.length, updatedAt: now })
        setMessage(`Area "${action.name}" created`)
        break
      }
      case 'archive_area': {
        const area = data.areas.find((a) => a.id === action.area_id)
        if (area) {
          await saveArea({ ...area, archivedAt: action.archived_at, updatedAt: now })
          setMessage(`Area "${area.name}" archived`)
        }
        break
      }
      case 'create_habit': {
        const areaId = await resolveOrCreateAreaId(action.area_id)
        await saveHabit({
          id: newId(),
          areaId,
          name: action.name,
          tracking: action.tracking,
          unit: action.unit,
          target: action.target,
          schedule: action.schedule,
          startsOn: action.starts_on,
          note: action.note,
          position: data.habits.filter((h) => h.areaId === areaId).length,
          updatedAt: now,
        })
        setMessage(`Habit "${action.name}" created`)
        break
      }
      case 'update_habit': {
        const habit = data.habits.find((h) => h.id === action.habit_id)
        if (habit) {
          await saveHabit({
            ...habit,
            ...(action.name ? { name: action.name } : {}),
            ...(action.target !== undefined ? { target: action.target } : {}),
            ...(action.schedule ? { schedule: action.schedule } : {}),
            ...(action.note !== undefined && action.note !== null ? { note: action.note } : {}),
            updatedAt: now,
          })
          setMessage(`Habit "${habit.name}" updated`)
        }
        break
      }
      case 'archive_habit': {
        const habit = data.habits.find((h) => h.id === action.habit_id)
        if (habit) {
          await saveHabit({ ...habit, archivedAt: action.archived_at, updatedAt: now })
          setMessage(`Habit "${habit.name}" archived`)
        }
        break
      }
      case 'skip_habit':
        await saveHabitSkip({ id: newId(), habitId: action.habit_id, date: action.date, updatedAt: now })
        setMessage(`Habit skipped on ${action.date}`)
        break
      case 'create_task': {
        const areaId = await resolveOrCreateAreaId(action.area_id)
        await saveTask({
          id: newId(),
          areaId,
          ...(action.habit_id ? { habitId: action.habit_id } : {}),
          date: action.date,
          title: action.title,
          ...(action.time ? { time: action.time } : {}),
          ...(action.note ? { note: action.note } : {}),
          createdAt: now,
          updatedAt: now,
        })
        setMessage(`Task "${action.title}" added`)
        break
      }
      case 'reschedule_task': {
        const task = data.tasks.find((t) => t.id === action.task_id)
        if (task) {
          await saveTask({
            ...task,
            date: action.new_date,
            ...(action.new_time !== undefined ? { time: action.new_time ?? undefined } : {}),
            updatedAt: now,
          })
          setMessage(`Task "${task.title}" moved to ${action.new_date}`)
        }
        break
      }
    }
    await refresh()
  }

  if (!data && error === LIVE_VAULT_LOCKED) return <LiveVaultUnlock onUnlock={async (passphrase) => { await unlockLiveVault(passphrase); await refresh() }} onRestore={async (snapshot) => { await restoreLockedVaultFromBackup(snapshot); await refresh() }} />
  if (!data && error) return <main className="system-screen"><h1>Cadence could not open</h1><p>{error}</p><button className="btn" onClick={() => void refresh()}>Try again</button></main>
  if (!data) return <main className="launch-loading" aria-label="Loading Cadence" />
  if (error) return <main className="system-screen"><h1>Cadence could not open</h1><p>{error}</p><button className="btn" onClick={() => void refresh()}>Try again</button></main>
  if (!data.settings.setupComplete) return <SetupScreen onComplete={async (areas, habits, tempoEnabled) => {
    await completeSetup(areas, habits)
    if (tempoEnabled) {
      await saveSettings({ ...(await loadAppData()).settings, tempoEnabled: true })
    }
    await refresh()
  }} onRestore={async (snapshot) => {
    const restored = { ...snapshot, settings: { ...snapshot.settings, setupComplete: snapshot.settings.setupComplete || snapshot.areas.length > 0 || snapshot.habits.length > 0 } }
    await applyVaultSnapshot(restored, {}, true)
    await refresh()
  }} onDemo={async () => { await startDemoData(); await refresh() }} />

  const switchPage = (next: Page) => {
    if (next === page) {
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    tabScrollRef.current[page] = window.scrollY
    setPage(next)
    window.requestAnimationFrame(() => window.scrollTo({ top: tabScrollRef.current[next] ?? 0, behavior: 'instant' }))
  }
  const navigateToPage = switchPage
  const tempoEnabled = data.settings.tempoEnabled ?? false
  const nav = [
    { id: 'today' as const, label: 'Today', icon: CalendarDays },
    { id: 'metrics' as const, label: 'Metrics', icon: BarChart3 },
    ...(tempoEnabled ? [{ id: 'tempo' as const, label: 'Tempo', icon: Sparkles }] : []),
    { id: 'manage' as const, label: 'Settings', icon: Settings2 },
  ]

  return <div className={`app-shell ${launchSplash === 'handoff' ? 'is-launch-handoff' : ''}`}>
    <aside className="desktop-sidebar">
      <div className="brand-lockup"><CadenceMark /><span>Cadence</span></div>
      <nav className="side-nav" aria-label="Main navigation">{nav.map(({ id, label, icon: Icon }) => <button key={id} className={`side-nav-item ${page === id ? 'is-active' : ''}`} onClick={() => navigateToPage(id)} aria-current={page === id ? 'page' : undefined}><Icon size={18} /><span>{label}</span></button>)}</nav>
      {sync.state.peers.length > 0 && <button type="button" className={`side-nav-item side-sync-btn ${sync.busy ? 'is-syncing' : ''}`} disabled={sync.busy} onClick={triggerQuickSync}><RefreshCw size={17} /><span>{sync.busy ? 'Syncing…' : 'Sync'}</span></button>}
    </aside>
    <div className="main-column">
      <header className={`topbar ${activeCondensedTitle ? 'is-condensed' : ''}`}><div className="mobile-brand"><CadenceMark />Cadence</div>{activeCondensedTitle && <span className="topbar-condensed-title">{activeCondensedTitle}</span>}<div className="topbar-actions">{import.meta.env.DEV && !new URLSearchParams(window.location.search).has('cadencePhonePreview') && <button className="btn btn-ghost btn-sm phone-preview-trigger" onClick={() => setPhonePreviewOpen(true)}><Smartphone size={16} />PHONE PREVIEW</button>}{sync.state.peers.length > 0 && <button type="button" className={`btn btn-ghost btn-sm topbar-sync-btn ${sync.busy ? 'is-syncing' : ''}`} disabled={sync.busy} aria-label="Sync with paired device" onClick={triggerQuickSync}><RefreshCw size={15} /><span>{sync.busy ? 'Syncing…' : 'Sync'}</span></button>}</div></header>
      <main className="page-content">
        {data.settings.demoMode && <div className="demo-banner" role="status"><div><strong>Sample workspace</strong><span>{confirmExitDemo ? 'Discard sample data and start a blank personal vault?' : 'Example records. Starting your own vault clears this sample workspace.'}</span></div>{confirmExitDemo ? <span className="inline-confirm"><button className="btn btn-ghost btn-sm" type="button" onClick={() => setConfirmExitDemo(false)}>Keep</button><button className="btn btn-sm inline-confirm-danger" type="button" onClick={() => { setConfirmExitDemo(false); void exitDemoMode().then(refresh) }}>Discard</button></span> : <button className="btn btn-ghost btn-sm" type="button" onClick={() => setConfirmExitDemo(true)}>Start my vault</button>}</div>}
        <div className={`tab-panel ${page === 'today' ? 'is-active' : ''}`} hidden={page !== 'today'}><TodayPage data={data} selectedDate={selectedDate} setSelectedDate={setSelectedDate} view={data.settings.todayView} onViewChange={(todayView) => void updateSettings({ todayView })} onOpenSettings={() => switchPage('manage')} onCondensedTitle={setTodayTitle} onQuickSync={sync.state.peers.length > 0 ? triggerQuickSync : undefined} syncBusy={sync.busy} onLog={persistLog} onToggle={toggleCheck} onCreateHabit={createHabit} onCreateTask={createTask} onCompleteTask={completeTask} onUncompleteTask={uncompleteTask} onUpdateTask={async (task, patch, applyFuture = false) => {
          const updatedAt = Date.now()
          const matchesFuture = (item: TrackingTask) => {
            if (item.id === task.id) return false
            if (item.completedAt || item.date < task.date) return false
            if (task.seriesId) return item.seriesId === task.seriesId
            return Boolean(task.repeatRule && item.repeatRule?.type === task.repeatRule.type && item.areaId === task.areaId && item.title === task.title)
          }
          if (applyFuture && task.repeatRule && !patch.repeatRule) {
            const futureCopies = data.tasks.filter(matchesFuture)
            await saveTask({ ...task, ...patch, updatedAt })
            await Promise.all(futureCopies.map((item) => deleteTask(item.id)))
            await refresh()
            offerUndo(`${task.title} stopped repeating`, { successMessage: `${task.title} series restored`, run: async () => { await saveTask(task); await Promise.all(futureCopies.map((item) => saveTask(item))); await refresh() } })
            return
          }
          await saveTask({ ...task, ...patch, updatedAt })
          await refresh()
          offerUndo(`${task.title} updated`, { successMessage: `${task.title} change undone`, run: async () => { await saveTask(task); await refresh() } })
        }} onMoveTask={moveTask} onRestoreSkip={restoreSkippedHabit} onDeleteTask={async (task, deleteFuture = false) => {
          if (deleteFuture && task.repeatRule) {
            const matchesFuture = (item: TrackingTask) => {
              if (item.id === task.id) return true
              if (item.completedAt || item.date < task.date) return false
              if (task.seriesId) return item.seriesId === task.seriesId
              return item.repeatRule?.type === task.repeatRule?.type && item.areaId === task.areaId && item.title === task.title
            }
            const removed = data.tasks.filter(matchesFuture)
            await Promise.all(removed.map((item) => deleteTask(item.id)))
            await refresh()
            offerUndo(`${task.title} removed (${removed.length} days)`, { successMessage: 'Tasks restored', run: async () => { await Promise.all(removed.map((item) => saveTask(item))); await refresh() } })
            return
          }
          await deleteTask(task.id)
          await refresh()
          offerUndo('Task deleted', { successMessage: 'Task restored', run: async () => { await saveTask(task); await refresh() } })
        }} onSaveAreaNote={async (areaId, content) => { await saveAreaNote({ id: `${areaId}:${selectedDate}`, areaId, date: selectedDate, content }); await refresh() }} /></div>
        <div className={`tab-panel ${page === 'metrics' ? 'is-active' : ''}`} hidden={page !== 'metrics'}><MetricsPage areas={data.areas} habits={data.habits} logs={data.logs} tasks={data.tasks} dayBoundaryHour={data.settings.dayBoundaryHour} onCondensedTitle={setMetricsTitle} onViewDate={(date) => { setSelectedDate(date); switchPage('today') }} /></div>
        {tempoEnabled && <div className={`tab-panel ${page === 'tempo' ? 'is-active' : ''}`} hidden={page !== 'tempo'}><TempoPage key={tempoResetKey} data={data} onCondensedTitle={setTempoTitle} onApproveAction={applyTempoAction} /></div>}
        <div className={`tab-panel ${page === 'manage' ? 'is-active' : ''}`} hidden={page !== 'manage'}><ManagePage data={data} sync={sync} onRefresh={refresh} onAddArea={addArea} onSettings={updateSettings} onMessage={setMessage} onWipeData={wipeLocalData} onCondensedTitle={setManageTitle} onLockVault={() => { lockLiveVault(); setData(null); setError(LIVE_VAULT_LOCKED) }} appIconPreview={appIconAsset(appIconVariant(data.settings.theme, data.settings.accent, data.settings.stylePack ?? 'pixel-cream', window.matchMedia('(prefers-color-scheme: dark)').matches), 'png')} /></div>
      </main>
      {message && <div className="status-message" role="status"><span>{message}</span>{undoAction && <button type="button" className="undo-button" onClick={() => void performUndo()}>UNDO</button>}<button type="button" aria-label="Dismiss" onClick={() => setMessage('')}><X size={14} /></button></div>}
    </div>
    <nav className="mobile-dock dock dock-md" aria-label="Main navigation">{nav.map(({ id, label, icon: Icon }) => <button key={id} className={page === id ? 'dock-active' : ''} onClick={() => navigateToPage(id)} aria-current={page === id ? 'page' : undefined}><Icon size={19} /><span className="dock-label">{label}</span></button>)}</nav>
    {syncPickerOpen && <div className="month-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSyncPickerOpen(false) }}><section className="month-sheet sync-picker-sheet" role="dialog" aria-modal="true" aria-label="Choose device to sync"><header><h2>Sync with device</h2><button className="icon-button" type="button" aria-label="Close" onClick={() => setSyncPickerOpen(false)}><X size={18} /></button></header><div className="sync-picker-list">{sync.state.peers.map((peer) => <button key={peer.token} type="button" className="settings-nav-item" onClick={() => { setSyncPickerOpen(false); void sync.runSync(peer) }}><span className="settings-nav-icon"><RefreshCw size={16} /></span><span className="settings-nav-copy"><strong>{peer.name}</strong><small>{peer.baseline ? 'Ready to sync' : 'Waiting for first sync'}</small></span><ChevronRight size={16} className="settings-nav-chevron" /></button>)}</div></section></div>}
    <SyncConflictModal sync={sync} />
    {launchSplash && <LaunchSplash mode={launchSplash} onSkip={skipLaunchSplash} onComplete={finishLaunchSplash} />}
    {phonePreviewOpen && <div className="phone-preview-overlay" role="dialog" aria-modal="true" aria-label="Phone layout preview" onMouseDown={(event) => { if (event.target === event.currentTarget) setPhonePreviewOpen(false) }}><div className="phone-preview-head"><span>LOCAL PHONE PREVIEW</span><button className="btn btn-ghost btn-sm" onClick={() => setPhonePreviewOpen(false)}><X size={16} />CLOSE</button></div><div className="mockup-phone phone-preview-device"><div className="mockup-phone-camera" /><div className="mockup-phone-display"><iframe title="Cadence phone preview" src="/?cadencePhonePreview=1" /></div></div></div>}
  </div>
}

function SetupScreen({ onComplete, onRestore, onDemo }: { onComplete: (areas: Area[], habits: Habit[], tempoEnabled: boolean) => Promise<void>; onRestore: (snapshot: VaultSnapshot) => Promise<void>; onDemo: () => Promise<void> }) {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [selected, setSelected] = useState<string[]>([])
  const [customName, setCustomName] = useState('')
  const [areas, setAreas] = useState<Area[]>([])
  const [habits, setHabits] = useState<Habit[]>([])
  const [activeArea, setActiveArea] = useState('')
  const [addingHabit, setAddingHabit] = useState(false)
  const [tempoEnabled, setTempoEnabled] = useState(false)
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
  const finish = async () => { setBusy(true); setError(''); try { await onComplete(areas, habits, tempoEnabled) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not finish setup.') } finally { setBusy(false) } }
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
      <label className="setup-option" style={{ marginTop: 12 }}>
        <input className="checkbox" type="checkbox" checked={tempoEnabled} onChange={(event) => setTempoEnabled(event.target.checked)} />
        <span><strong>Enable Tempo AI (optional)</strong><br /><small>Adds the Tempo planning assistant, memory, and interactive Lab tab. You can turn this on or off anytime in Settings.</small></span>
      </label>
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
