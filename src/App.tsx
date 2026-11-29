import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  Activity, Archive, BarChart3, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight,
  Download, KeyRound, ListTodo, Monitor, Moon, NotebookPen, Pencil, Plus, Settings2, Sun, Upload, X,
} from 'lucide-react'
import type { User } from '@supabase/supabase-js'
import {
  completeSetup, deleteLog, deleteTask, exitDemoMode, loadAppData, newId, startDemoData,
  deleteHabitSkip, saveArea, saveAreaNote, saveHabit, saveLog, saveSettings, saveTask,
  applyVaultSnapshot, loadVaultSnapshot,
} from './data/database'
import { decryptVault, downloadVault, encryptVault } from './data/vault'
import { cloudSyncConfigured, supabase } from './data/supabase'
import { migrateLegacyAccountData } from './data/sync'
import { formatDate, shiftDate, todayKey } from './domain/dates'
import { isHabitScheduledOn, weekStart, formatTarget } from './domain/habits'
import { dateRange, monthLabel, summarizeHabit, valueLabel, type MetricPeriod } from './domain/metrics'
import type { AccentColor, AppData, AppSettings, Area, AreaColor, Habit, HabitLog, HabitSchedule, HabitSkip, HabitTarget, LocalReminder, TodayView, TrackingTask, VaultSnapshot } from './domain/types'
import { cancelLocalReminder, nativeNotificationsAvailable, provideHapticFeedback, reconcileLocalReminders, scheduleLocalReminder } from './platform/capabilities'

type Page = 'today' | 'metrics' | 'manage'
type ThemeChoice = AppSettings['theme']
const STARTER_AREAS = ['Fitness', 'Study', 'Personal']
const AREA_COLORS: AreaColor[] = ['blue', 'sage', 'sand', 'rose', 'violet', 'teal']
const ACCENTS: { id: AccentColor; label: string }[] = [
  { id: 'orange', label: 'Cadence orange' }, { id: 'blue', label: 'Blue' }, { id: 'lavender', label: 'Lavender' }, { id: 'rose', label: 'Rose' }, { id: 'teal', label: 'Teal' }, { id: 'sand', label: 'Sand' },
]
const PERIODS: MetricPeriod[] = ['week', 'month', 'year', 'all']
const COMMON_UNITS = ['L', 'mL', 'cups', 'oz', 'hours', 'minutes', 'seconds', 'pages', 'sessions', 'reps', 'steps', 'km', 'miles', 'kg', 'lb', 'times']

function IconMark({ color }: { color: AreaColor }) {
  return <span className={`area-mark area-${color}`} aria-hidden="true" />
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

function useAppearance(theme: ThemeChoice, accent: AccentColor, motion: AppSettings['motion']) {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches)
      document.documentElement.dataset.theme = dark ? 'cadence-dark' : 'cadence-light'
      document.documentElement.dataset.accent = accent
      document.documentElement.dataset.motion = reducedMotion.matches && motion === 'calm' ? 'off' : motion
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1c1b19' : '#efe8d8')
    }
    apply()
    media.addEventListener('change', apply)
    reducedMotion.addEventListener('change', apply)
    return () => { media.removeEventListener('change', apply); reducedMotion.removeEventListener('change', apply) }
  }, [theme, accent, motion])
}

function giveHapticFeedback(enabled: boolean): void { void provideHapticFeedback(enabled) }

export default function App() {
  const [data, setData] = useState<AppData | null>(null)
  const [page, setPage] = useState<Page>('today')
  const [selectedDate, setSelectedDate] = useState(todayKey())
  const [period, setPeriod] = useState<MetricPeriod>('month')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [user, setUser] = useState<User | null>(null)
  const [authReady, setAuthReady] = useState(!cloudSyncConfigured)
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState('')
  const syncQueue = useRef<Promise<void>>(Promise.resolve())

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
  const reminderSignature = JSON.stringify(data?.settings.reminders ?? [])
  useEffect(() => {
    if (data) void reconcileLocalReminders(data.settings.reminders, data.settings.notificationsEnabled).catch(() => undefined)
  }, [reminderSignature, data?.settings.notificationsEnabled])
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
  useAppearance(data?.settings.theme ?? 'system', data?.settings.accent ?? 'blue', data?.settings.motion ?? 'calm')

  const persistLog = async (habit: Habit, value: true | number, note: string, date = selectedDate) => {
    const previous = data?.logs.find((log) => log.habitId === habit.id && log.date === date)
    const now = Date.now()
    const log: HabitLog = { id: previous?.id ?? newId(), habitId: habit.id, areaId: habit.areaId, date, value, note, createdAt: previous?.createdAt ?? now, updatedAt: now }
    const skip = data?.skips.find((item) => item.habitId === habit.id && item.date === date)
    if (skip) await deleteHabitSkip(skip.id)
    await saveLog(log)
    giveHapticFeedback(data?.settings.hapticsEnabled ?? true)
    setMessage(`${habit.name} logged`)
    await refresh()
  }

  const toggleCheck = async (habit: Habit, date = selectedDate) => {
    const existing = data?.logs.find((log) => log.habitId === habit.id && log.date === date)
    if (existing) { await deleteLog(existing.id); setMessage(`${habit.name} log removed`); await refresh() }
    else await persistLog(habit, true, '', date)
  }

  const createHabit = async (habit: Habit) => { await saveHabit(habit); await refresh(); return habit }
  const restoreSkippedHabit = async (skip: HabitSkip) => { await deleteHabitSkip(skip.id); await refresh(); setMessage('Added back to today') }
  const createTask = async (areaId: string, title: string, date = selectedDate, habit?: Habit) => {
    const taskTitle = title.trim() || habit?.name || 'Task'
    await saveTask({ id: newId(), areaId, ...(habit ? { habitId: habit.id } : {}), date, title: taskTitle, createdAt: Date.now() })
    setMessage(`${taskTitle} added`)
    await refresh()
  }
  const completeTask = async (task: TrackingTask, value: true | number, note = '') => {
    await saveTask({ ...task, completedAt: Date.now(), value, note, updatedAt: Date.now() })
    giveHapticFeedback(data?.settings.hapticsEnabled ?? true)
    await refresh()
  }
  const uncompleteTask = async (task: TrackingTask) => {
    const { completedAt: _completedAt, value: _value, note: _note, ...pending } = task
    await saveTask({ ...pending, updatedAt: Date.now() })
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

  if (!data) return <main className="system-screen"><span className="loading loading-spinner loading-sm" aria-label="Loading Cadence" /></main>
  if (error) return <main className="system-screen"><h1>Cadence could not open</h1><p>{error}</p><button className="btn" onClick={() => void refresh()}>Try again</button></main>
  if (!data.settings.setupComplete) return <SetupScreen onComplete={async (areas, habits) => { await completeSetup(areas, habits); await refresh() }} onDemo={async () => { await startDemoData(); await refresh() }} />

  const activeAreas = data.areas.filter((area) => !area.archivedAt || data.logs.some((log) => log.areaId === area.id) || data.tasks.some((task) => task.areaId === area.id && task.completedAt))
  const nav = [
    { id: 'today' as const, label: 'Today', icon: CalendarDays },
    { id: 'metrics' as const, label: 'Metrics', icon: BarChart3 },
    { id: 'manage' as const, label: 'Manage', icon: Settings2 },
  ]

  return <div className="app-shell">
    <aside className="desktop-sidebar">
      <div className="brand-lockup"><span className="brand-glyph" aria-hidden="true"><i /><i /><i /></span><span>Cadence</span></div>
      <nav className="side-nav" aria-label="Main navigation">{nav.map(({ id, label, icon: Icon }) => <button key={id} className={`side-nav-item ${page === id ? 'is-active' : ''}`} onClick={() => setPage(id)} aria-current={page === id ? 'page' : undefined}><Icon size={18} /><span>{label}</span></button>)}</nav>
      <div className="sidebar-foot"><span className="local-indicator" />Saved on this device</div>
    </aside>
    <div className="main-column">
      <header className="topbar"><div className="mobile-brand"><span className="brand-glyph" aria-hidden="true"><i /><i /><i /></span>Cadence</div><span className="local-label"><span className="local-indicator" />Saved on this device</span><button className="icon-button" aria-label="Open settings" onClick={() => setPage('manage')}><Settings2 size={18} /></button></header>
      <main className="page-content">
        {data.settings.demoMode && <div className="demo-banner" role="status"><div><strong>Sample workspace</strong><span>These are example records. Starting your own vault clears this sample workspace.</span></div><button className="btn btn-ghost btn-sm" onClick={() => { if (window.confirm('Discard the sample workspace and start a blank personal vault?')) void exitDemoMode().then(refresh) }}>Start my vault</button></div>}
        {page === 'today' && <TodayPage data={data} selectedDate={selectedDate} setSelectedDate={setSelectedDate} view={data.settings.todayView} onViewChange={(todayView) => void updateSettings({ todayView })} onLog={persistLog} onToggle={toggleCheck} onCreateHabit={createHabit} onCreateTask={createTask} onCompleteTask={completeTask} onUncompleteTask={uncompleteTask} onUpdateTask={async (task, title) => { await saveTask({ ...task, title, updatedAt: Date.now() }); await refresh() }} onRestoreSkip={restoreSkippedHabit} onDeleteTask={async (task) => { await deleteTask(task.id); await refresh() }} onSaveAreaNote={async (areaId, content) => { await saveAreaNote({ id: `${areaId}:${selectedDate}`, areaId, date: selectedDate, content }); await refresh() }} />}
        {page === 'metrics' && <MetricsPage areas={activeAreas} habits={data.habits} logs={data.logs} tasks={data.tasks} dayBoundaryHour={data.settings.dayBoundaryHour} period={period} setPeriod={setPeriod} onViewDate={(date) => { setSelectedDate(date); setPage('today') }} />}
        {page === 'manage' && <ManagePage data={data} onRefresh={refresh} onAddArea={addArea} onSettings={updateSettings} onMessage={setMessage} user={user} authReady={authReady} syncing={syncing} syncError={syncError} onMigrate={migrateLegacyAccount} />}
      </main>
      {message && <div className="status-message" role="status"><span>{message}</span><button aria-label="Dismiss" onClick={() => setMessage('')}><X size={14} /></button></div>}
    </div>
    <nav className="mobile-dock dock dock-md" aria-label="Main navigation">{nav.map(({ id, label, icon: Icon }) => <button key={id} className={page === id ? 'dock-active' : ''} onClick={() => setPage(id)} aria-current={page === id ? 'page' : undefined}><Icon size={19} /><span className="dock-label">{label}</span></button>)}</nav>
  </div>
}

function SetupScreen({ onComplete, onDemo }: { onComplete: (areas: Area[], habits: Habit[]) => Promise<void>; onDemo: () => Promise<void> }) {
  const [step, setStep] = useState<'areas' | 'habits'>('areas')
  const [selected, setSelected] = useState<string[]>([])
  const [customName, setCustomName] = useState('')
  const [areas, setAreas] = useState<Area[]>([])
  const [habits, setHabits] = useState<Habit[]>([])
  const [activeArea, setActiveArea] = useState('')
  const [addingHabit, setAddingHabit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const toggle = (name: string) => setSelected((items) => items.includes(name) ? items.filter((item) => item !== name) : [...items, name])
  const continueSetup = () => {
    const created = selected.map((name, position) => ({ id: newId(), name, color: AREA_COLORS[position % AREA_COLORS.length], position }))
    setAreas(created)
    setActiveArea(created[0]?.id ?? '')
    setStep('habits')
  }
  const finish = async () => { setBusy(true); setError(''); try { await onComplete(areas, habits) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not finish setup.') } finally { setBusy(false) } }
  const exploreDemo = async () => { setBusy(true); setError(''); try { await onDemo() } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load the sample workspace.') } finally { setBusy(false) } }

  return <main className="setup-screen">
    <div className="setup-progress" aria-label={`Step ${step === 'areas' ? '1' : '2'} of 2`}><span className={step === 'areas' ? 'current' : 'complete'}>01 <small>AREAS</small></span><i /><span className={step === 'habits' ? 'current' : ''}>02 <small>HABITS</small></span></div>
    <div className="setup-copy"><span className="brand-glyph" aria-hidden="true"><i /><i /><i /></span><h1>{step === 'areas' ? 'Choose your areas.' : 'Add a first habit.'}</h1><p className="setup-description">{step === 'areas' ? 'Start with the parts of life you want to track. You can change these later.' : 'You can add a habit now or skip this and start with an empty day.'}</p></div>
    {step === 'areas' ? <>
      <section className="setup-list" aria-label="Suggested areas">{STARTER_AREAS.map((name, index) => <label className="setup-option" key={name}><input className="checkbox" type="checkbox" checked={selected.includes(name)} onChange={() => toggle(name)} /><IconMark color={AREA_COLORS[index]} /><span><strong>{name}</strong></span></label>)}{selected.filter((name) => !STARTER_AREAS.includes(name)).map((name, index) => <label className="setup-option" key={name}><input className="checkbox" type="checkbox" checked onChange={() => toggle(name)} /><IconMark color={AREA_COLORS[(STARTER_AREAS.length + index) % AREA_COLORS.length]} /><span><strong>{name}</strong></span></label>)}
        <form className="setup-custom" onSubmit={(event) => { event.preventDefault(); const name = customName.trim(); if (name && ![...STARTER_AREAS, ...selected].some((item) => item.toLowerCase() === name.toLowerCase())) setSelected((items) => [...items, name]); setCustomName('') }}><Plus size={16} /><input className="input input-sm" value={customName} onChange={(event) => setCustomName(event.target.value)} placeholder="Add another area" aria-label="Add another area" /><button type="submit" className="btn btn-ghost btn-sm" disabled={!customName.trim()}>Add</button></form>
      </section>
      <div className="setup-actions"><button className="btn btn-primary" onClick={continueSetup}>Continue<ChevronRight size={16} /></button><button className="btn btn-ghost btn-sm" onClick={() => { setAreas([]); setStep('habits') }}>Start with no areas</button><button className="btn btn-ghost btn-sm" onClick={() => void exploreDemo()} disabled={busy}>Explore sample data</button></div>
    </> : <>
      <section className="setup-habits"><div className="setup-area-tabs">{areas.map((area) => <button key={area.id} className={`setup-area-tab ${activeArea === area.id ? 'selected' : ''}`} onClick={() => setActiveArea(area.id)}><IconMark color={area.color} />{area.name}</button>)}</div>
        {areas.length > 0 && <div className="setup-first-habit">{habits.filter((habit) => habit.areaId === activeArea).map((habit) => <SwipeReveal key={habit.id} action="Remove" tone="danger" onAction={() => setHabits((items) => items.filter((item) => item.id !== habit.id))}><div className="simple-list-row"><Check size={15} /><span>{habit.name}</span><small>{habit.tracking === 'check' ? 'Done / not done' : habit.unit}</small><button className="icon-button setup-remove" aria-label={`Remove ${habit.name}`} onClick={() => setHabits((items) => items.filter((item) => item.id !== habit.id))}><X size={15} /></button></div></SwipeReveal>)}{addingHabit ? <HabitEditor areaId={activeArea} position={habits.filter((habit) => habit.areaId === activeArea).length} onSave={(habit) => { setHabits((items) => [...items, habit]); setAddingHabit(false) }} onCancel={() => setAddingHabit(false)} submitLabel="Add habit" /> : <button className="btn btn-ghost btn-sm" onClick={() => setAddingHabit(true)}><Plus size={15} />Add a habit</button>}</div>}
        {areas.length === 0 && <p className="empty-inline">No areas selected. You can add areas later in Manage.</p>}
      </section>
      <div className="setup-actions"><button className="btn btn-primary" onClick={() => void finish()} disabled={busy}>{busy ? 'Saving…' : 'Finish setup'}<Check size={15} /></button><button className="btn btn-ghost btn-sm" onClick={() => setStep('areas')}>Back</button><button className="btn btn-ghost btn-sm" onClick={() => void exploreDemo()} disabled={busy}>Explore sample data</button></div>
    </>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <p className="setup-private">Your records stay on this device.</p>
  </main>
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
    <label className="field"><span>Habit name</span><input className="input input-sm" autoFocus={!initial} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Mobility" required /></label>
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

function TodayPage({ data, selectedDate, setSelectedDate, view, onViewChange, onLog, onToggle, onCreateHabit, onCreateTask, onCompleteTask, onUncompleteTask, onUpdateTask, onRestoreSkip, onDeleteTask, onSaveAreaNote }: {
  data: AppData; selectedDate: string; setSelectedDate: (date: string) => void; view: TodayView; onViewChange: (view: TodayView) => void
  onLog: (habit: Habit, value: true | number, note: string, date?: string) => Promise<void>
  onToggle: (habit: Habit, date?: string) => Promise<void>; onCreateHabit: (habit: Habit) => Promise<Habit>
  onCreateTask: (areaId: string, title: string, date?: string, habit?: Habit) => Promise<void>; onCompleteTask: (task: TrackingTask, value: true | number, note?: string) => Promise<void>; onUncompleteTask: (task: TrackingTask) => Promise<void>; onUpdateTask: (task: TrackingTask, title: string) => Promise<void>; onDeleteTask: (task: TrackingTask) => void
  onRestoreSkip: (skip: HabitSkip) => Promise<void>
  onSaveAreaNote: (areaId: string, content: string) => void
}) {
  const [deckIndex, setDeckIndex] = useState(0)
  const today = todayKey(data.settings.dayBoundaryHour)
  const isToday = selectedDate === today
  const dayLogs = data.logs.filter((log) => log.date === selectedDate)
  const dayTasks = data.tasks.filter((task) => task.date === selectedDate)
  const daySkips = data.skips.filter((skip) => skip.date === selectedDate)
  const loggedHabits = new Set([...dayLogs.map((log) => log.habitId), ...dayTasks.filter((task) => task.completedAt && task.habitId).map((task) => task.habitId!)])
  const visibleAreas = data.areas.filter((area) => !area.archivedAt || dayLogs.some((log) => log.areaId === area.id) || dayTasks.some((task) => task.areaId === area.id) || daySkips.some((skip) => data.habits.find((habit) => habit.id === skip.habitId)?.areaId === area.id) || data.areaNotes.some((note) => note.areaId === area.id && note.date === selectedDate))
  const heading = isToday ? 'Today' : formatDate(selectedDate, { weekday: 'long' })
  const deckAreaIndex = Math.min(deckIndex, Math.max(0, visibleAreas.length - 1))
  const displayedAreas = view === 'deck' ? visibleAreas.slice(deckAreaIndex, deckAreaIndex + 1) : visibleAreas
  return <>
    <section className="today-heading"><div className="heading-line"><div><h1>{heading}</h1><p className="date-line">{formatDate(selectedDate)}</p></div><div className="date-actions"><button className="icon-button" aria-label="Previous day" onClick={() => setSelectedDate(shiftDate(selectedDate, -1))}><ChevronLeft size={18} /></button><label className="date-picker-label" aria-label="Choose date"><CalendarDays size={15} /><input type="date" aria-label="Choose date" max={today} value={selectedDate} onChange={(event) => event.target.value && setSelectedDate(event.target.value)} /></label><button className="icon-button" aria-label="Next day" disabled={selectedDate >= today} onClick={() => setSelectedDate(shiftDate(selectedDate, 1))}><ChevronRight size={18} /></button>{!isToday && <button className="btn btn-ghost btn-sm" onClick={() => setSelectedDate(today)}>Today</button>}</div></div>
      <div className="day-summary"><span>{loggedHabits.size || 'No'} {loggedHabits.size === 1 ? 'habit' : 'habits'} logged</span><span className="summary-divider" /><span>{visibleAreas.length} {visibleAreas.length === 1 ? 'area' : 'areas'}</span></div>
      <div className="day-view-switch" role="group" aria-label="Today layout">{(['list', 'cards', 'deck'] as const).map((option) => <button key={option} className={`btn btn-xs ${view === option ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={view === option} onClick={() => onViewChange(option)}>{option[0]!.toUpperCase() + option.slice(1)}</button>)}</div>
    </section>
    {view === 'deck' && visibleAreas.length > 0 && <div className="deck-controls"><button className="btn btn-ghost btn-sm" disabled={deckAreaIndex === 0} onClick={() => setDeckIndex((index) => Math.max(0, index - 1))}><ChevronLeft size={14} />Area</button><span>{visibleAreas[deckAreaIndex]?.name} · {deckAreaIndex + 1} of {visibleAreas.length}</span><button className="btn btn-ghost btn-sm" disabled={deckAreaIndex >= visibleAreas.length - 1} onClick={() => setDeckIndex((index) => Math.min(visibleAreas.length - 1, index + 1))}>Area<ChevronRight size={14} /></button></div>}
    <div className={`area-list ${view === 'cards' ? 'area-list-cards' : ''} ${view === 'deck' ? 'area-list-deck' : ''}`}>{displayedAreas.map((area) => {
      const habits = data.habits.filter((habit) => habit.areaId === area.id && !habit.archivedAt)
      const tasks = dayTasks.filter((task) => task.areaId === area.id)
      const note = data.areaNotes.find((item) => item.areaId === area.id && item.date === selectedDate)?.content ?? ''
      return <AreaSection key={area.id} area={area} habits={habits} dayLogs={dayLogs} selectedDate={selectedDate} tasks={tasks} skips={daySkips} note={note} onLog={onLog} onToggle={onToggle} onCreateHabit={onCreateHabit} onCreateTask={onCreateTask} onCompleteTask={onCompleteTask} onUncompleteTask={onUncompleteTask} onUpdateTask={onUpdateTask} onRestoreSkip={onRestoreSkip} onDeleteTask={onDeleteTask} onSaveAreaNote={onSaveAreaNote} />
    })}
    {visibleAreas.length === 0 && <div className="empty-state"><Activity size={21} /><h2>No areas yet</h2><p>Add an area in Manage, then choose what you want to track.</p></div>}
    </div>
  </>
}

function AreaSection({ area, habits, dayLogs, selectedDate, tasks, skips, note, onLog, onToggle, onCreateHabit, onCreateTask, onCompleteTask, onUncompleteTask, onUpdateTask, onRestoreSkip, onDeleteTask, onSaveAreaNote }: {
  area: Area; habits: Habit[]; dayLogs: HabitLog[]; selectedDate: string; tasks: TrackingTask[]; skips: HabitSkip[]; note: string
  onLog: (habit: Habit, value: true | number, note: string, date?: string) => Promise<void>; onToggle: (habit: Habit, date?: string) => Promise<void>
  onCreateHabit: (habit: Habit) => Promise<Habit>; onCreateTask: (areaId: string, title: string, date?: string, habit?: Habit) => Promise<void>; onCompleteTask: (task: TrackingTask, value: true | number, note?: string) => Promise<void>; onUncompleteTask: (task: TrackingTask) => Promise<void>; onUpdateTask: (task: TrackingTask, title: string) => Promise<void>; onDeleteTask: (task: TrackingTask) => void; onSaveAreaNote: (areaId: string, content: string) => void
  onRestoreSkip: (skip: HabitSkip) => Promise<void>
}) {
  const [panel, setPanel] = useState<'task' | 'log' | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const areaTasks = tasks.filter((task) => task.areaId === area.id)
  const areaSkips = skips.filter((skip) => habits.some((habit) => habit.id === skip.habitId))
  const areaLogs = dayLogs.filter((log) => log.areaId === area.id)
  const skippedHabits = areaSkips.map((skip) => ({ skip, habit: habits.find((habit) => habit.id === skip.habitId) })).filter((item): item is { skip: HabitSkip; habit: Habit } => Boolean(item.habit))
  const loggedCount = new Set([...dayLogs.filter((log) => log.areaId === area.id).map((log) => log.habitId), ...areaTasks.filter((task) => task.completedAt && task.habitId).map((task) => task.habitId!)]).size
  return <section className={`area-section area-${area.color}`}>
    <div className="area-heading"><button className="area-disclosure" aria-expanded={!collapsed} onClick={() => { setCollapsed((value) => !value); setPanel(null) }}><IconMark color={area.color} /><h2>{area.name}</h2><span className="area-count">{loggedCount}</span><ChevronDown className={collapsed ? 'is-collapsed' : ''} size={16} /></button><div className="area-actions"><button className="btn btn-ghost btn-sm" onClick={() => setPanel(panel === 'log' ? null : 'log')}><Plus size={14} />Log</button><button className="btn btn-ghost btn-sm" onClick={() => setPanel(panel === 'task' ? null : 'task')}><ListTodo size={14} />Task</button></div></div>
    {!collapsed && <div className="area-content">
    {panel === 'log' && <DirectLogPanel areaId={area.id} habits={habits} selectedDate={selectedDate} logs={dayLogs} onClose={() => setPanel(null)} onLog={onLog} onCreateHabit={onCreateHabit} />}
    {panel === 'task' && <TaskPanel areaId={area.id} habits={habits} tasks={areaTasks} selectedDate={selectedDate} onClose={() => setPanel(null)} onCreateTask={onCreateTask} onCreateHabit={onCreateHabit} onDeleteTask={onDeleteTask} />}
    {(areaTasks.length > 0 || areaLogs.length > 0) && <div className="daily-entry-list">{areaTasks.map((task) => <TrackingTaskRow key={task.id} task={task} habit={habits.find((habit) => habit.id === task.habitId)} onComplete={onCompleteTask} onUncomplete={onUncompleteTask} onUpdate={onUpdateTask} onDelete={onDeleteTask} />)}{areaLogs.map((log) => <DirectLogRow key={log.id} log={log} habit={habits.find((habit) => habit.id === log.habitId)} date={selectedDate} onLog={onLog} onToggle={onToggle} />)}</div>}
    {skippedHabits.length > 0 && <div className="skipped-block"><div className="subsection-heading"><span>Skipped today</span><span>{skippedHabits.length}</span></div><div className="habit-list">{skippedHabits.map(({ skip, habit }) => <div className="skipped-row" key={skip.id}><span>{habit.name}</span><button className="btn btn-ghost btn-sm" type="button" onClick={() => void onRestoreSkip(skip)}>Add back</button></div>)}</div></div>}
    <AreaNote areaId={area.id} initialValue={note} onSave={onSaveAreaNote} />
    </div>}
  </section>
}

function TrackingTaskRow({ task, habit, onComplete, onUncomplete, onUpdate, onDelete }: {
  task: TrackingTask; habit?: Habit; onComplete: (task: TrackingTask, value: true | number, note?: string) => Promise<void>
  onUncomplete: (task: TrackingTask) => Promise<void>; onUpdate: (task: TrackingTask, title: string) => Promise<void>; onDelete: (task: TrackingTask) => void
}) {
  const [editing, setEditing] = useState(false)
  const [editingTitle, setEditingTitle] = useState(false)
  const [title, setTitle] = useState(task.title)
  useEffect(() => setTitle(task.title), [task.title])
  const toggle = () => {
    if (task.completedAt) void onUncomplete(task)
    else if (habit?.tracking === 'number') setEditing(true)
    else void onComplete(task, true)
  }
  const taskLog = habit && task.completedAt && typeof task.value === 'number' ? {
    id: task.id, habitId: habit.id, areaId: task.areaId, date: task.date, value: task.value,
    note: task.note ?? '', createdAt: task.createdAt, updatedAt: task.updatedAt ?? task.completedAt,
  } satisfies HabitLog : undefined
  const taskHasCustomName = habit && task.title.toLocaleLowerCase() !== habit.name.toLocaleLowerCase()
  return <article className={`daily-task-row ${task.completedAt ? 'is-complete' : ''}`}>
    <button type="button" className={`habit-check ${task.completedAt ? 'checked' : ''}`} aria-label={`${task.completedAt ? 'Undo' : habit?.tracking === 'number' ? 'Log' : 'Complete'} ${task.title}`} onClick={toggle}>{task.completedAt && <Check size={13} />}</button>
    {editingTitle ? <form className="daily-task-title-editor" onSubmit={(event) => { event.preventDefault(); const next = title.trim(); if (next) { void onUpdate(task, next); setEditingTitle(false) } }}><input className="input input-sm" aria-label="Task name" value={title} onChange={(event) => setTitle(event.target.value)} autoFocus /><button className="btn btn-ghost btn-xs" type="submit" disabled={!title.trim()}>Save</button><button className="btn btn-ghost btn-xs" type="button" onClick={() => { setTitle(task.title); setEditingTitle(false) }}>Cancel</button></form> : <div className="daily-task-copy"><strong>{task.title}</strong>{habit && taskHasCustomName && <small>{habit.name}</small>}{taskLog?.note && <small>{taskLog.note}</small>}</div>}
    {habit?.tracking === 'number' && task.completedAt && typeof task.value === 'number' && <button type="button" className="daily-task-value" aria-label={`Edit ${task.title} value`} onClick={() => setEditing(true)}>{valueLabel(habit, task.value)}</button>}
    <button type="button" className="icon-button daily-task-remove" aria-label={`Edit task ${task.title}`} title="Edit task" onClick={() => setEditingTitle(true)}><Pencil size={14} /></button>
    <button className="icon-button note-action daily-task-remove" title={`Remove ${task.title}`} aria-label={`Remove ${task.title}`} onClick={() => onDelete(task)}><X size={15} /></button>
    {editing && habit?.tracking === 'number' && <div className="daily-task-editor"><LogEditor habit={habit} log={taskLog} onSave={async (value, note) => { await onComplete(task, value, note); setEditing(false) }} onCancel={() => setEditing(false)} /></div>}
  </article>
}

function DirectLogRow({ log, habit, date, onLog, onToggle }: {
  log: HabitLog; habit?: Habit; date: string; onLog: (habit: Habit, value: true | number, note: string, date?: string) => Promise<void>
  onToggle: (habit: Habit, date?: string) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  if (!habit) return null
  return <article className="daily-task-row is-complete direct-log-row">
    {habit.tracking === 'check' ? <button type="button" className="habit-check checked" aria-label={`Remove ${habit.name} log`} onClick={() => void onToggle(habit, date)}><Check size={13} /></button> : <button type="button" className="daily-task-value" onClick={() => setEditing((open) => !open)}>{valueLabel(habit, log.value)}</button>}
    <div className="daily-task-copy"><strong>{habit.name}</strong>{log.note && <small>{log.note}</small>}</div>
    {habit.tracking === 'number' && !editing && <button className="btn btn-ghost btn-xs" onClick={() => setEditing(true)}>Edit</button>}
    {editing && habit.tracking === 'number' && <div className="daily-task-editor"><LogEditor habit={habit} log={log} onSave={async (value, note) => { await onLog(habit, value, note, date); setEditing(false) }} onCancel={() => setEditing(false)} /></div>}
  </article>
}

function LogEditor({ habit, log, onSave, onCancel }: { habit: Habit; log?: HabitLog; onSave: (value: true | number, note: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(log && typeof log.value === 'number' ? String(log.value) : '')
  const [note, setNote] = useState(log?.note ?? '')
  return <form className="log-editor" onSubmit={(event) => { event.preventDefault(); if (value !== '') onSave(Number(value), note.trim()) }}>
    <label className="field"><span>Value <small>{habit.unit}</small></span><input className="input input-sm" type="number" min="0" step="any" inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} required autoFocus /></label>
    <label className="field"><span>Note <small>optional</small></span><textarea className="textarea textarea-sm" rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Anything you want to remember" /></label>
    <div className="form-actions"><button className="btn btn-primary btn-sm" type="submit" disabled={value === ''}>Save log</button><button className="btn btn-ghost btn-sm" type="button" onClick={onCancel}>Cancel</button></div>
  </form>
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
    {numericHabit && <LogEditor habit={numericHabit} log={logs.find((log) => log.habitId === numericHabit.id)} onSave={async (value, note) => { await onLog(numericHabit, value, note, selectedDate); setNumericHabit(null); onClose() }} onCancel={() => setNumericHabit(null)} />}
    {!numericHabit && !creating && <><label className="field"><span>Choose a habit</span><select className="select select-sm" value={selectedHabitId} onChange={(event) => setSelectedHabitId(event.target.value)}><option value="">Select a habit</option>{habits.map((habit) => <option key={habit.id} value={habit.id} disabled={existing.includes(habit.id)}>{habit.name}{existing.includes(habit.id) ? ' · logged' : ''}</option>)}</select></label>{selectedHabit && <p className="selection-hint">{selectedHabit.tracking === 'check' ? 'Done / not done' : `Enter a value in ${selectedHabit.unit}`}</p>}<div className="form-actions"><button className="btn btn-primary btn-sm" disabled={!selectedHabit || existing.includes(selectedHabit.id)} onClick={() => void logSelected()}>{selectedHabit?.tracking === 'number' ? 'Enter value' : 'Log now'}</button><button className="btn btn-ghost btn-sm" onClick={() => setCreating(true)}><Plus size={14} />Create a habit</button></div></>}
    {creating && <HabitEditor areaId={areaId} position={habits.length} startsOn={selectedDate} onCancel={() => setCreating(false)} submitLabel="Create & log" onSave={async (habit) => { const saved = await onCreateHabit(habit); if (saved.tracking === 'check') { await onLog(saved, true, '', selectedDate); onClose() } else setNumericHabit(saved); setCreating(false) }} />}
  </div>
}

function TaskPanel({ areaId, habits, tasks, selectedDate, onClose, onCreateTask, onCreateHabit, onDeleteTask }: {
  areaId: string; habits: Habit[]; tasks: TrackingTask[]; selectedDate: string; onClose: () => void
  onCreateTask: (areaId: string, title: string, date?: string, habit?: Habit) => Promise<void>; onCreateHabit: (habit: Habit) => Promise<Habit>; onDeleteTask: (task: TrackingTask) => void
}) {
  const [selected, setSelected] = useState('')
  const [title, setTitle] = useState('')
  const [creating, setCreating] = useState(false)
  const pendingTasks = tasks.filter((task) => task.date === selectedDate)
  const selectedHabit = habits.find((habit) => habit.id === selected)
  return <div className="action-panel"><div className="panel-heading"><strong>Add a task</strong><button className="icon-button" onClick={onClose} aria-label="Close"><X size={15} /></button></div>
    <div className="task-panel-list"><h3>Tasks for this day</h3>{pendingTasks.length > 0 ? pendingTasks.map((task) => <div className="task-panel-item" key={task.id}><span>{task.title} <small>{habits.find((habit) => habit.id === task.habitId)?.name ?? 'Plain task'}{task.completedAt ? ' · done' : ''}</small></span><button className="btn btn-ghost btn-xs" type="button" onClick={() => onDeleteTask(task)}>Remove</button></div>) : <p className="task-panel-empty">No tasks planned for this day.</p>}</div>
    {!creating && <>
      <label className="field"><span>Counts toward <small>optional</small></span><select className="select select-sm" value={selected} onChange={(event) => setSelected(event.target.value)}><option value="">No habit · stays out of Metrics</option>{habits.map((habit) => <option key={habit.id} value={habit.id}>{habit.name}</option>)}</select></label>
      <label className="field"><span>Task name</span><input className="input input-sm" value={title} onChange={(event) => setTitle(event.target.value)} placeholder={`e.g. ${selectedHabit?.name ?? 'Review lecture notes'}`} required /></label>
      <div className="form-actions"><button className="btn btn-primary btn-sm" disabled={!title.trim()} onClick={async () => { await onCreateTask(areaId, title, selectedDate, selectedHabit); setTitle('') }}>Add task</button><button className="btn btn-ghost btn-sm" onClick={() => setCreating(true)}>Create a habit</button></div>
    </>}
    {creating && <HabitEditor areaId={areaId} position={habits.length} startsOn={selectedDate} onCancel={() => setCreating(false)} submitLabel="Create habit & task" onSave={async (habit) => { const saved = await onCreateHabit(habit); await onCreateTask(areaId, title.trim() || saved.name, selectedDate, saved); onClose() }} />}
    <p className="panel-footnote">Link a task to a habit when you want its completion included in habit history.</p>
  </div>
}

function AreaNote({ areaId, initialValue, onSave }: { areaId: string; initialValue: string; onSave: (areaId: string, content: string) => void }) {
  const [value, setValue] = useState(initialValue)
  const [open, setOpen] = useState(Boolean(initialValue))
  useEffect(() => setValue(initialValue), [initialValue])
  return <div className="area-note"><div className="area-note-head"><NotebookPen size={14} /><span>Area note</span><button onClick={() => { onSave(areaId, value); setOpen((state) => !state) }}>{open ? 'Save' : 'Add note'}</button></div>{open && <textarea className="textarea textarea-ghost" rows={2} value={value} onChange={(event) => setValue(event.target.value)} onBlur={() => onSave(areaId, value)} placeholder="Anything to remember about this area today?" />}</div>
}

function MetricsPage({ areas, habits, logs, tasks, dayBoundaryHour, period, setPeriod, onViewDate }: { areas: Area[]; habits: Habit[]; logs: HabitLog[]; tasks: TrackingTask[]; dayBoundaryHour: number; period: MetricPeriod; setPeriod: (period: MetricPeriod) => void; onViewDate: (date: string) => void }) {
  const [areaId, setAreaId] = useState(areas[0]?.id ?? '')
  const area = areas.find((item) => item.id === areaId) ?? areas[0]
  const visibleHabits = habits.filter((habit) => habit.areaId === area?.id && !habit.archivedAt)
  const [habitId, setHabitId] = useState(visibleHabits[0]?.id ?? '')
  const selectedHabit = visibleHabits.find((habit) => habit.id === habitId) ?? visibleHabits[0]
  const summary = selectedHabit ? summarizeHabit(selectedHabit, logs, period, new Date(), tasks, dayBoundaryHour) : null
  const periodLabels: Record<MetricPeriod, string> = { week: 'This week', month: 'This month', year: 'This year', all: 'All time' }
  const areaLogs = logs.filter((log) => log.areaId === area?.id)
  const areaPeriodCount = summary ? new Set([...areaLogs.filter((log) => log.date >= summary.start && log.date <= summary.end).map((log) => `${log.habitId}:${log.date}`), ...tasks.filter((task) => task.areaId === area?.id && task.completedAt && task.date >= summary.start && task.date <= summary.end).map((task) => `${task.habitId}:${task.date}`)]).size : 0
  return <>
    <section className="metrics-heading"><div><h1>Metrics</h1><p className="page-subtitle">Habit history, by area</p></div><div className="period-switch" role="tablist" aria-label="History period">{PERIODS.map((value) => <button key={value} role="tab" aria-selected={period === value} className={period === value ? 'selected' : ''} onClick={() => setPeriod(value)}>{value === 'all' ? 'All' : value[0].toUpperCase() + value.slice(1)}</button>)}</div></section>
    {areas.length === 0 ? <div className="empty-state"><BarChart3 size={20} /><h2>Nothing to review yet</h2><p>Add an area and a habit to start building history.</p></div> : <>
      <div className="metric-selectors"><label className="field"><span>Area</span><select className="select select-sm" value={area?.id ?? ''} onChange={(event) => setAreaId(event.target.value)}>{areas.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>{visibleHabits.length > 0 && <label className="field"><span>Habit</span><select className="select select-sm" value={selectedHabit?.id ?? ''} onChange={(event) => setHabitId(event.target.value)}>{visibleHabits.map((habit) => <option key={habit.id} value={habit.id}>{habit.name}</option>)}</select></label>}</div>
      <section className="metric-habit-overview"><div className="section-heading"><div><h2>{area?.name}</h2><p>{periodLabels[period]} · each habit shown separately</p></div><span>{areaPeriodCount} {areaPeriodCount === 1 ? 'log' : 'logs'}</span></div>
        {visibleHabits.length === 0 ? <p className="empty-inline">No habits in this area yet.</p> : <div className="metric-habit-list">{visibleHabits.map((habit) => { const info = summarizeHabit(habit, logs, period, new Date(), tasks, dayBoundaryHour); const dailyTotals = new Map<string, number>(); for (const entry of info.logs) if (typeof entry.value === 'number') dailyTotals.set(entry.date, (dailyTotals.get(entry.date) ?? 0) + entry.value); const average = habit.tracking === 'number' && dailyTotals.size ? [...dailyTotals.values()].reduce((sum, value) => sum + value, 0) / dailyTotals.size : null; const count = info.expected === null ? `${info.loggedCount} logged` : info.expected === 0 ? 'No expected days' : `${info.loggedCount} of ${info.expected} ${habit.schedule.type === 'weekly' ? 'planned' : 'days'}`; return <button className={`metric-habit-row ${habit.tracking === 'check' ? 'is-check' : ''} ${selectedHabit?.id === habit.id ? 'selected' : ''}`} key={habit.id} onClick={() => setHabitId(habit.id)}><span className="metric-habit-name">{habit.name}<small>{habit.tracking === 'number' ? habit.unit : 'Done / not done'}</small></span><span className="metric-habit-stat">{count}<small>{info.consistency === null ? 'No schedule' : `Rhythm · ${Math.round(info.consistency * 100)}%`}</small></span>{habit.tracking === 'number' && <span className="metric-habit-stat">{average === null ? '—' : `${Number(average.toFixed(1))} ${habit.unit}`}<small>Daily average</small></span>}<ChevronRight size={16} /></button> })}</div>}
      </section>
      {selectedHabit && summary && <HabitMetrics habit={selectedHabit} summary={summary} period={period} onViewDate={onViewDate} />}
    </>}
  </>
}

function HabitMetrics({ habit, summary, period, onViewDate }: { habit: Habit; summary: ReturnType<typeof summarizeHabit>; period: MetricPeriod; onViewDate: (date: string) => void }) {
  const rangeText = summary.start === summary.end ? formatDate(summary.start) : `${formatDate(summary.start, { month: 'short', day: 'numeric' })} – ${formatDate(summary.end, { month: 'short', day: 'numeric', year: 'numeric' })}`
  const metricLabel = summary.consistency === null ? 'No schedule' : habit.schedule.type === 'weekly' ? `${summary.loggedCount} of ${summary.expected} planned logs` : `${summary.loggedCount} of ${summary.expected} scheduled days logged`
  const targetLabel = summary.targetCount === null ? 'No target set' : summary.targetCount === 0 ? 'No numeric logs yet' : `${summary.targetMetCount} of ${summary.targetCount} days met target`
  const rhythm = summary.consistency === null ? null : Math.round(summary.consistency * 100)
  const history = dailyMetricLogs(habit, summary.logs).sort((a, b) => b.date.localeCompare(a.date))
  const chartLogs = dailyMetricLogs(habit, summary.logs)
  const [visualization, setVisualization] = useState<'trend' | 'calendar'>('trend')
  return <section className="habit-metric-detail"><div className="habit-metric-title"><div><h2>{habit.name}</h2><p>{habit.tracking === 'number' ? `${habit.unit}${formatTarget(habit) ? ` · target ${formatTarget(habit)}` : ''}` : 'Done / not done'}</p></div><span>{rangeText}</span></div>
    <section className="rhythm-summary" aria-label={`${habit.name} rhythm`}><div><span>RHYTHM</span><strong>{rhythm === null ? '—' : `${rhythm}%`}</strong></div><p>{metricLabel}</p><div className="rhythm-meter" role="img" aria-label={rhythm === null ? 'No schedule for this habit' : `${rhythm}% of scheduled habit days logged`}><span style={{ width: `${rhythm ?? 0}%` }} /></div></section>
    <div className="metric-facts"><div><span>Logging</span><strong>{metricLabel}</strong></div><div><span>Target</span><strong>{targetLabel}</strong></div></div>
    <div className="metric-visual-section"><div className="metric-visual-heading"><h3>History</h3><div className="join metric-view-switch" role="tablist" aria-label="History visualization"><button className={`join-item btn btn-sm ${visualization === 'trend' ? 'selected' : ''}`} role="tab" aria-selected={visualization === 'trend'} onClick={() => setVisualization('trend')}>Trend</button><button className={`join-item btn btn-sm ${visualization === 'calendar' ? 'selected' : ''}`} role="tab" aria-selected={visualization === 'calendar'} onClick={() => setVisualization('calendar')}>Calendar</button></div></div>
      {visualization === 'trend' ? <MetricChart habit={habit} logs={chartLogs} start={summary.start} end={summary.end} period={period} /> : <CalendarHeatmap habit={habit} logs={chartLogs} start={summary.start} end={summary.end} period={period} onViewDate={onViewDate} />}
    </div>
    <div className="history-heading"><h3>Log history</h3><span>{history.length}</span></div>
    {history.length ? <div className="history-list">{history.map((log) => <div className="history-row" key={log.id}><time>{formatDate(log.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</time><strong>{valueLabel(habit, log.value)}</strong>{log.note && <p>{log.note}</p>}<button className="btn btn-ghost btn-xs" onClick={() => onViewDate(log.date)}>View day</button></div>)}</div> : <p className="empty-inline">No logs in this period.</p>}
  </section>
}

function dailyMetricLogs(habit: Habit, logs: HabitLog[]): HabitLog[] {
  const byDate = new Map<string, HabitLog[]>()
  for (const log of logs) byDate.set(log.date, [...(byDate.get(log.date) ?? []), log])
  return [...byDate].map(([date, entries]) => {
    const first = entries[0]
    const value = habit.tracking === 'number' ? entries.reduce((sum, entry) => sum + (typeof entry.value === 'number' ? entry.value : 0), 0) : true
    return { ...first, id: `day:${habit.id}:${date}`, value, note: entries.map((entry) => entry.note).filter(Boolean).join(' · ') }
  })
}

function CalendarHeatmap({ habit, logs, start, end, period, onViewDate }: { habit: Habit; logs: HabitLog[]; start: string; end: string; period: MetricPeriod; onViewDate: (date: string) => void }) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const dates = dateRange(start, end)
  const loggedByDate = new Map(logs.map((log) => [log.date, log]))
  const selectedLog = selectedDate ? loggedByDate.get(selectedDate) : null
  const calendarMonth = period === 'week' || period === 'month'
  const monthCells: (string | null)[] = calendarMonth ? [
    ...Array.from({ length: (new Date(`${start}T12:00:00`).getDay() + 6) % 7 }, () => null),
    ...dates,
  ] : []
  const weeks = new Map<string, (string | null)[]>()
  if (!calendarMonth) for (const date of dates) {
    const monday = weekStart(date)
    if (!weeks.has(monday)) weeks.set(monday, Array(7).fill(null))
    weeks.get(monday)![(new Date(`${date}T12:00:00`).getDay() + 6) % 7] = date
  }
  const monthName = (date: string) => new Intl.DateTimeFormat(undefined, { month: 'short' }).format(new Date(`${date}T12:00:00`))
  useEffect(() => {
    if (scrollRef.current && !calendarMonth) scrollRef.current.scrollLeft = scrollRef.current.scrollWidth
  }, [calendarMonth, dates.length])
  useEffect(() => setSelectedDate(null), [habit.id, start, end])
  const cell = (date: string) => {
    const log = loggedByDate.get(date)
    const scheduledWithoutLog = !log && isHabitScheduledOn(habit, date)
    const value = log ? valueLabel(habit, log.value) : scheduledWithoutLog ? 'Scheduled, not logged' : 'No log'
    return <button key={date} type="button" className={`calendar-cell ${log ? 'is-logged' : ''} ${scheduledWithoutLog ? 'is-scheduled' : ''} ${selectedDate === date ? 'is-selected' : ''}`} aria-label={`${formatDate(date, { weekday: 'long', month: 'long', day: 'numeric' })}: ${value}`} aria-pressed={selectedDate === date} onClick={() => setSelectedDate(selectedDate === date ? null : date)}><span>{Number(date.slice(-2))}</span></button>
  }
  const selectedStatus = selectedDate ? selectedLog ? valueLabel(habit, selectedLog.value) : isHabitScheduledOn(habit, selectedDate) ? 'Scheduled · no log' : 'No log' : ''
  return <div className={`calendar-heatmap ${calendarMonth ? 'calendar-month-view' : 'calendar-year-view'}`}>
    {calendarMonth ? <>
      <div className="calendar-weekdays" aria-hidden="true">{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}</div>
      <div className="calendar-month-grid">{monthCells.map((date, index) => date ? cell(date) : <span className="calendar-cell-spacer" key={`blank-${index}`} />)}</div>
    </> : <div className="calendar-scroll" ref={scrollRef}><div className="calendar-day-labels" aria-hidden="true">{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}</div><div className="calendar-weeks">{Array.from(weeks, ([week, weekDates], index) => { const labelDate = weekDates.find((date) => date?.slice(8, 10) === '01') ?? (index === 0 ? dates[0] : null); return <div className="calendar-week" key={week}><span className="calendar-month-label">{labelDate ? monthName(labelDate) : ''}</span>{weekDates.map((date, dayIndex) => date ? cell(date) : <span className="calendar-cell-spacer" key={`${week}-${dayIndex}`} />)}</div> })}</div></div>}
    <div className="calendar-legend"><span><i className="legend-logged" />Logged</span>{habit.schedule.type === 'daily' || habit.schedule.type === 'days' ? <span><i className="legend-scheduled" />Scheduled, no log</span> : <span>Unmarked days have no entry</span>}</div>
    <div className="calendar-readout" aria-live="polite">{selectedDate ? <><div><strong>{formatDate(selectedDate, { weekday: 'short', month: 'short', day: 'numeric' })}</strong><span>{selectedStatus}</span></div><button className="btn btn-ghost btn-sm" onClick={() => onViewDate(selectedDate)}>View day</button></> : <span>Tap a date to inspect it.</span>}</div>
  </div>
}

function MetricChart({ habit, logs, start, end, period }: { habit: Habit; logs: HabitLog[]; start: string; end: string; period: MetricPeriod }) {
  const [selectedPoint, setSelectedPoint] = useState<string | null>(null)
  const monthBuckets = period === 'year' || period === 'all'
  const dates = monthBuckets ? (() => { const result: string[] = []; const first = new Date(`${start}T12:00:00`); let cursor = new Date(first.getFullYear(), first.getMonth(), 1); const last = new Date(`${end}T12:00:00`); const endMonth = new Date(last.getFullYear(), last.getMonth(), 1); for (; cursor <= endMonth; cursor.setMonth(cursor.getMonth() + 1)) result.push(`${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-01`); return period === 'year' ? result.slice(-12) : result })() : dateRange(start, end).slice(-31)
  const dailyLogs = dailyMetricLogs(habit, logs)
  const values = dates.map((date) => {
    const key = monthBuckets ? date.slice(0, 7) : date
    const matching = dailyLogs.filter((log) => (monthBuckets ? log.date.slice(0, 7) : log.date) === key)
    const numeric = matching.filter((log) => typeof log.value === 'number').map((log) => Number(log.value))
    return { date, value: habit.tracking === 'check' ? (matching.length ? 1 : 0) : numeric.length ? numeric.reduce((sum, item) => sum + item, 0) / numeric.length : null }
  })
  const targetValues = habit.target?.kind === 'range' ? [habit.target.min, habit.target.max] : habit.target?.kind === 'minimum' ? [habit.target.min] : []
  const maxValue = Math.max(1, ...values.map((item) => item.value ?? 0), ...targetValues)
  const label = monthBuckets ? 'month' : 'day'
  const selected = values.find((item) => item.date === selectedPoint)
  return <div className="metric-chart-wrap"><div className="metric-chart-caption"><span>{habit.tracking === 'number' ? `Value (${habit.unit})` : 'Logged days'}</span><span>{monthBuckets ? 'Monthly values' : 'Daily values'}</span></div>
    <div className={`metric-chart ${monthBuckets ? 'monthly-chart' : ''} ${period === 'all' ? 'long-chart' : ''}`} role="group" aria-label={`${habit.name} ${label} history`}>
      {habit.tracking === 'number' && targetValues.map((target, index) => <span key={index} className={`chart-target-line ${habit.target?.kind === 'range' ? 'range-line' : ''}`} style={{ bottom: `${Math.min(100, target / maxValue * 100)}%` }} />)}
      {values.map((item) => { const val = item.value ?? 0; const dateLabel = monthBuckets ? monthLabel(item.date) : formatDate(item.date, { month: 'short', day: 'numeric' }); const valueText = item.value === null ? 'not logged' : habit.tracking === 'check' ? 'logged' : `${item.value} ${habit.unit}`; return <button type="button" className={`chart-column ${selectedPoint === item.date ? 'selected' : ''}`} key={item.date} title={`${dateLabel}: ${valueText}`} aria-label={`${dateLabel}: ${valueText}`} aria-pressed={selectedPoint === item.date} onClick={() => setSelectedPoint(selectedPoint === item.date ? null : item.date)}><div className={`chart-bar ${item.value === null ? 'empty-bar' : ''}`} style={{ height: `${item.value === null ? 2 : Math.max(5, val / maxValue * 100)}%` }} /><span>{monthBuckets ? dateLabel.split(' ')[0] : item.date.slice(-2)}</span></button> })}
    </div>
    <div className="chart-readout" aria-live="polite">{selected ? <><strong>{monthBuckets ? monthLabel(selected.date) : formatDate(selected.date, { weekday: 'long', month: 'long', day: 'numeric' })}</strong><span>{selected.value === null ? 'No log' : habit.tracking === 'check' ? 'Logged' : `${selected.value} ${habit.unit}`}</span></> : <span>Select a chart mark to inspect its value.</span>}</div>
    {targetValues.length > 0 && <p className="chart-target-label">Target {formatTarget(habit)}</p>}
  </div>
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

function ManagePage({ data, onRefresh, onAddArea, onSettings, onMessage, user, authReady, syncing, syncError, onMigrate }: { data: AppData; onRefresh: () => Promise<void>; onAddArea: (name: string) => Promise<void>; onSettings: (patch: Partial<AppSettings>) => void; onMessage: (message: string) => void; user: User | null; authReady: boolean; syncing: boolean; syncError: string; onMigrate: (passphrase: string) => Promise<void> }) {
  const [areaName, setAreaName] = useState('')
  const [editingArea, setEditingArea] = useState<string | null>(null)
  const [addingHabitTo, setAddingHabitTo] = useState<string | null>(null)
  const [editingHabit, setEditingHabit] = useState<string | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const areas = data.areas.filter((area) => showArchived || !area.archivedAt)
  const updateArea = async (area: Area) => { await saveArea(area); await onRefresh(); setEditingArea(null); onMessage('Area saved') }
  const updateHabit = async (habit: Habit) => { await saveHabit(habit); await onRefresh(); setEditingHabit(null); setAddingHabitTo(null); onMessage('Habit saved') }
  return <>
    <section className="manage-heading"><h1>Manage</h1><p className="page-subtitle">Areas, habits and appearance</p></section>
    <section className="manage-section"><div className="section-heading"><div><h2>Areas and habits</h2><p>Each habit has its own history and measure.</p></div><label className="archive-toggle"><input className="checkbox checkbox-sm" type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />Show archived</label></div>
      <div className="manage-area-list">{areas.map((area) => <section className={`manage-area ${area.archivedAt ? 'is-archived' : ''}`} key={area.id}>
        <div className="manage-area-heading"><IconMark color={area.color} />{editingArea === area.id ? <input className="input input-sm area-rename" autoFocus defaultValue={area.name} onBlur={(event) => { const name = event.target.value.trim(); if (name && name !== area.name) void updateArea({ ...area, name }); else setEditingArea(null) }} onKeyDown={(event) => { if (event.key === 'Enter') { event.currentTarget.blur() } if (event.key === 'Escape') setEditingArea(null) }} /> : <button className="manage-area-name" onClick={() => setEditingArea(area.id)}>{area.name}</button>}
          <select className="select select-xs area-color-select" aria-label={`Color for ${area.name}`} value={area.color} onChange={(event) => void updateArea({ ...area, color: event.target.value as AreaColor })}>{AREA_COLORS.map((color) => <option key={color} value={color}>{color}</option>)}</select>
          <button className="btn btn-ghost btn-xs" onClick={() => setAddingHabitTo(addingHabitTo === area.id ? null : area.id)}><Plus size={13} />Habit</button>
          <button className="btn btn-ghost btn-xs" onClick={() => void updateArea({ ...area, archivedAt: area.archivedAt ? undefined : todayKey(data.settings.dayBoundaryHour) })}>{area.archivedAt ? 'Restore' : <><Archive size={13} />Archive</>}</button>
        </div>
        <div className="manage-habit-list">{data.habits.filter((habit) => habit.areaId === area.id && (showArchived || !habit.archivedAt)).map((habit) => <SwipeReveal key={habit.id} action={habit.archivedAt ? 'Restore' : 'Remove'} onAction={() => void updateHabit({ ...habit, archivedAt: habit.archivedAt ? undefined : todayKey(data.settings.dayBoundaryHour) })}><div className={`manage-habit-item ${habit.archivedAt ? 'is-archived' : ''}`}>
          {editingHabit === habit.id ? <HabitEditor areaId={area.id} position={habit.position} initial={habit} lockTracking={data.logs.some((log) => log.habitId === habit.id)} onSave={updateHabit} onCancel={() => setEditingHabit(null)} /> : <><div className="manage-habit-copy"><strong>{habit.name}</strong><span>{habit.tracking === 'check' ? 'Done / not done' : `${habit.unit}${formatTarget(habit) ? ` · ${formatTarget(habit)}` : ''}`}<small>{scheduleLabel(habit.schedule)}</small></span>{habit.note && <small>{habit.note}</small>}</div><button className="btn btn-ghost btn-xs" onClick={() => setEditingHabit(habit.id)}>Edit</button><button className="btn btn-ghost btn-sm manage-habit-action" aria-label={habit.archivedAt ? `Restore ${habit.name}` : `Remove ${habit.name} from daily tracking; keep its history`} title={habit.archivedAt ? 'Restore habit' : 'Remove from daily tracking; past logs stay in your history'} onClick={() => void updateHabit({ ...habit, archivedAt: habit.archivedAt ? undefined : todayKey(data.settings.dayBoundaryHour) })}>{habit.archivedAt ? 'Restore' : 'Remove'}</button></>}
        </div></SwipeReveal>)}
          {addingHabitTo === area.id && <HabitEditor areaId={area.id} position={data.habits.filter((habit) => habit.areaId === area.id).length} startsOn={todayKey(data.settings.dayBoundaryHour)} onSave={updateHabit} onCancel={() => setAddingHabitTo(null)} />}
          {data.habits.filter((habit) => habit.areaId === area.id && !habit.archivedAt).length === 0 && addingHabitTo !== area.id && <p className="empty-inline">No habits in this area yet.</p>}
        </div>
      </section>)}</div>
      <form className="manage-add-area" onSubmit={(event) => { event.preventDefault(); if (areaName.trim()) { void onAddArea(areaName); setAreaName('') } }}><input className="input input-sm" value={areaName} onChange={(event) => setAreaName(event.target.value)} placeholder="New area" aria-label="New area name" /><button className="btn btn-ghost btn-sm" disabled={!areaName.trim()}><Plus size={14} />Add area</button></form>
    </section>
    <section className="manage-section preferences-section"><div className="section-heading"><div><h2>Appearance</h2><p>Choose a theme and a quiet accent color.</p></div></div>
      <div className="theme-choices" role="group" aria-label="Color theme">{([{ id: 'system', label: 'System', icon: <Monitor size={15} /> }, { id: 'light', label: 'Light', icon: <Sun size={15} /> }, { id: 'dark', label: 'Dark', icon: <Moon size={15} /> }] as const).map(({ id, label, icon }) => <button className={`theme-option ${data.settings.theme === id ? 'selected' : ''}`} aria-pressed={data.settings.theme === id} key={id} onClick={() => void onSettings({ theme: id })}>{icon}{label}</button>)}</div>
      <div className="accent-choices" role="group" aria-label="Accent color">{ACCENTS.map((accent) => <button key={accent.id} className={`accent-choice accent-${accent.id} ${data.settings.accent === accent.id ? 'selected' : ''}`} aria-label={`${accent.label} accent`} aria-pressed={data.settings.accent === accent.id} onClick={() => void onSettings({ accent: accent.id })}><span />{accent.label}</button>)}</div>
      <div className="preference-row"><div><strong>Motion</strong><small>Short transitions never delay input. Reduce Motion starts in Off.</small></div><div className="join" role="group" aria-label="Motion preference">{(['off', 'calm', 'lively'] as const).map((motion) => <button key={motion} className={`join-item btn btn-sm ${data.settings.motion === motion ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={data.settings.motion === motion} onClick={() => void onSettings({ motion })}>{motion[0]!.toUpperCase() + motion.slice(1)}</button>)}</div></div>
      <div className="preference-row"><div><strong>Haptics</strong><small>Best effort in browsers. Reliable iPhone feedback needs the native app.</small></div><input className="toggle toggle-sm" type="checkbox" checked={data.settings.hapticsEnabled} aria-label="Enable haptics" onChange={(event) => void onSettings({ hapticsEnabled: event.target.checked })} /></div>
      <div className="preference-row"><div><strong>Today layout</strong><small>Choose how areas are organized by default.</small></div><div className="join" role="group" aria-label="Default Today layout">{(['list', 'cards', 'deck'] as const).map((view) => <button key={view} className={`join-item btn btn-xs ${data.settings.todayView === view ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={data.settings.todayView === view} onClick={() => void onSettings({ todayView: view })}>{view[0]!.toUpperCase() + view.slice(1)}</button>)}</div></div>
      <label className="preference-row"><span><strong>Day starts at</strong><small>Late-night entries stay with the previous day.</small></span><select className="select select-sm day-boundary-select" value={data.settings.dayBoundaryHour} onChange={(event) => void onSettings({ dayBoundaryHour: Number(event.target.value) })}>{Array.from({ length: 7 }, (_, hour) => <option key={hour} value={hour}>{String(hour).padStart(2, '0')}:00</option>)}</select></label>
      <div className="storage-status"><span className="local-indicator" />Saved on this device<span className="storage-separator">·</span>Works offline</div>
    </section>
    <ReminderSection settings={data.settings} onSettings={onSettings} onMessage={onMessage} />
    <VaultSection onRefresh={onRefresh} onMessage={onMessage} />
    <AccountSection user={user} authReady={authReady} syncing={syncing} syncError={syncError} onMigrate={onMigrate} />
  </>
}

function ReminderSection({ settings, onSettings, onMessage }: { settings: AppSettings; onSettings: (patch: Partial<AppSettings>) => void; onMessage: (message: string) => void }) {
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('09:00');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const native = nativeNotificationsAvailable();
  const updateReminder = async (reminder: LocalReminder) => {
    setBusy(true); setError('');
    try {
      if (reminder.enabled) {
        const result = await scheduleLocalReminder(reminder);
        if (result !== 'granted') throw new Error(result === 'denied' ? 'Notification permission was not granted. Enable it in iPhone Settings to use reminders.' : 'Local reminders are available in the iPhone app, not in this browser.');
      } else await cancelLocalReminder(reminder.id);
      onSettings({ reminders: settings.reminders.map((item) => item.id === reminder.id ? reminder : item), notificationsEnabled: settings.reminders.some((item) => item.id === reminder.id ? reminder.enabled : item.enabled) });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update this reminder.'); }
    finally { setBusy(false); }
  };
  const addReminder = async (event: FormEvent) => {
    event.preventDefault();
    const [hour, minute] = time.split(':').map(Number);
    const reminder: LocalReminder = { id: newId(), title: title.trim(), hour: hour ?? 9, minute: minute ?? 0, enabled: true };
    if (!reminder.title) return;
    setBusy(true); setError('');
    try {
      const result = await scheduleLocalReminder(reminder);
      if (result !== 'granted') throw new Error(result === 'denied' ? 'Notification permission was not granted. Enable it in iPhone Settings to use reminders.' : 'Local reminders are available in the iPhone app, not in this browser.');
      onSettings({ reminders: [...settings.reminders, reminder], notificationsEnabled: true }); setTitle(''); onMessage('Daily reminder scheduled');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not schedule this reminder.'); }
    finally { setBusy(false); }
  };
  const removeReminder = async (reminder: LocalReminder) => {
    setBusy(true); setError('');
    try { await cancelLocalReminder(reminder.id); const reminders = settings.reminders.filter((item) => item.id !== reminder.id); onSettings({ reminders, notificationsEnabled: reminders.some((item) => item.enabled) }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not cancel this reminder.'); }
    finally { setBusy(false); }
  };
  return <section className="manage-section"><div className="section-heading"><div><h2>Reminders</h2><p>Optional daily notifications scheduled on this iPhone.</p></div></div>
    {!native && <p className="account-unavailable">Local scheduled reminders are available in the iPhone app. This browser cannot reliably schedule them.</p>}
    {settings.reminders.map((reminder) => <ReminderRow key={reminder.id} reminder={reminder} native={native} busy={busy} onSave={(updated) => void updateReminder(updated)} onRemove={() => void removeReminder(reminder)} />)}
    {native && <form className="manage-add-area reminder-add" onSubmit={(event) => void addReminder(event)}><input className="input input-sm" aria-label="Reminder message" placeholder="Reminder message" value={title} onChange={(event) => setTitle(event.target.value)} /><input className="input input-sm" type="time" aria-label="Reminder time" value={time} onChange={(event) => setTime(event.target.value)} /><button className="btn btn-ghost btn-sm" disabled={busy || !title.trim()}><Plus size={14} />Add reminder</button></form>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>
}

function ReminderRow({ reminder, native, busy, onSave, onRemove }: { reminder: LocalReminder; native: boolean; busy: boolean; onSave: (reminder: LocalReminder) => void; onRemove: () => void }) {
  const [title, setTitle] = useState(reminder.title);
  const [time, setTime] = useState(`${String(reminder.hour).padStart(2, '0')}:${String(reminder.minute).padStart(2, '0')}`);
  useEffect(() => { setTitle(reminder.title); setTime(`${String(reminder.hour).padStart(2, '0')}:${String(reminder.minute).padStart(2, '0')}`) }, [reminder.title, reminder.hour, reminder.minute]);
  const [hour, minute] = time.split(':').map(Number);
  const changed = title.trim() !== reminder.title || hour !== reminder.hour || minute !== reminder.minute;
  return <div className="preference-row"><label className="field reminder-fields"><span className="sr-only">Reminder title</span><input className="input input-sm" aria-label="Reminder title" value={title} onChange={(event) => setTitle(event.target.value)} /><input className="input input-sm" aria-label="Reminder time" type="time" value={time} onChange={(event) => setTime(event.target.value)} /></label><input className="toggle toggle-sm" type="checkbox" aria-label={`Enable ${reminder.title}`} checked={reminder.enabled} disabled={!native || busy} onChange={(event) => onSave({ ...reminder, enabled: event.target.checked })} />{changed && <button className="btn btn-primary btn-xs" disabled={busy || !title.trim()} onClick={() => onSave({ ...reminder, title: title.trim(), hour: hour ?? reminder.hour, minute: minute ?? reminder.minute })}>Save</button>}<button className="btn btn-ghost btn-xs" disabled={busy} onClick={onRemove}>Cancel</button></div>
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
