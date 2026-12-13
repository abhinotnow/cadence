import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Archive, ChevronDown, Download, GripVertical, KeyRound, Moon, Plus, Sun, Upload } from 'lucide-react'
import { applyVaultSnapshot, disableLiveVaultProtection, enableLiveVaultProtection, getLiveVaultProtectionStatus, loadVaultSnapshot, lockLiveVault, saveArea, saveHabit } from '../../data/database'
import { decryptVault, downloadVault, encryptVault } from '../../data/vault'
import { shiftDate, todayKey } from '../../domain/dates'
import { formatTarget, habitOnDate, isHabitScheduledOn, reviseHabit, weekStart } from '../../domain/habits'
import { dateRange } from '../../domain/metrics'
import { AREA_COLORS, reviseArea } from '../../domain/areas'
import type { AccentColor, AppData, AppSettings, Area, AreaColor, Habit, HabitSchedule, VaultSnapshot } from '../../domain/types'
import { IconMark } from '../../components/AreaMarks'
import { HabitEditor } from '../../components/HabitEditor'
import { SwipeReveal } from '../../components/SwipeReveal'
import { PeerSyncSection } from './PeerSyncSection'
import { formatBytes, requestBrowserStoragePersistence, getBrowserStorageReport, type BrowserStorageReport } from '../../platform/storage'

const ACCENTS: { id: AccentColor; label: string }[] = [
  { id: 'orange', label: 'Orange' }, { id: 'blue', label: 'Cobalt' }, { id: 'teal', label: 'Mint' }, { id: 'lavender', label: 'Violet' }, { id: 'rose', label: 'Pink' }, { id: 'sand', label: 'Yellow' },
]

export function ManagePage({ data, onRefresh, onAddArea, onSettings, onMessage, onWipeData, onLockVault, appIconPreview }: { data: AppData; onRefresh: () => Promise<void>; onAddArea: (name: string) => Promise<void>; onSettings: (patch: Partial<AppSettings>) => void; onMessage: (message: string) => void; onWipeData: () => Promise<void>; onLockVault: () => void; appIconPreview: string }) {
  const [areaName, setAreaName] = useState('')
  const [editingArea, setEditingArea] = useState<string | null>(null)
  const [addingHabitTo, setAddingHabitTo] = useState<string | null>(null)
  const pixelPack = (data.settings.stylePack ?? 'pixel-cream') === 'pixel-cream' || data.settings.stylePack === 'pixel-charcoal'
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  const selectedTheme = data.settings.theme === 'system' ? (systemDark ? 'dark' : 'light') : data.settings.theme
  const [editingHabit, setEditingHabit] = useState<string | null>(null)
  const [editingAreasAndHabits, setEditingAreasAndHabits] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [storageReport, setStorageReport] = useState<BrowserStorageReport | null>(null)
  const [storageBusy, setStorageBusy] = useState(false)
  const [draggedArea, setDraggedArea] = useState<string | null>(null)
  const [dropTargetArea, setDropTargetArea] = useState<string | null>(null)
  const [touchAreaDragging, setTouchAreaDragging] = useState(false)
  const [collapsedAreas, setCollapsedAreas] = useState<Record<string, boolean>>({})
  const areaHoldTimer = useRef<number | null>(null)
  const areaPointerStart = useRef<{ id: string; x: number; y: number; card: HTMLElement; handle: HTMLElement } | null>(null)
  const areaTouchDrag = useRef(false)
  useEffect(() => () => { if (areaHoldTimer.current !== null) window.clearTimeout(areaHoldTimer.current) }, [])
  useEffect(() => { void getBrowserStorageReport().then(setStorageReport) }, [])
  const requestPersistentStorage = async () => {
    setStorageBusy(true)
    try { setStorageReport(await requestBrowserStoragePersistence()) }
    finally { setStorageBusy(false) }
  }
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
    const schedule = habitOnDate(habit, todayKey(data.settings.dayBoundaryHour)).schedule
    const scheduled = schedule.type === 'weekly' ? schedule.count : dates.filter((date) => isHabitScheduledOn(habit, date)).length
    const doneDates = new Set([...data.logs.filter((log) => log.habitId === habit.id && dates.includes(log.date)).map((log) => log.date), ...data.tasks.filter((task) => task.habitId === habit.id && task.completedAt && dates.includes(task.date)).map((task) => task.date)])
    const done = schedule.type === 'weekly' ? Math.min(scheduled, doneDates.size) : [...doneDates].filter((date) => isHabitScheduledOn(habit, date)).length
    const linkedTasks = data.tasks.filter((task) => task.habitId === habit.id && dates.includes(task.date)).length
    return `${scheduled ? `${Math.round(done / scheduled * 100)}% rhythm` : 'No scheduled days'} · ${linkedTasks} linked ${linkedTasks === 1 ? 'task' : 'tasks'} this week`
  }
  const updateArea = async (area: Area) => {
    const previous = data.areas.find((item) => item.id === area.id)
    const revised = previous ? reviseArea(previous, area, todayKey(data.settings.dayBoundaryHour)) : area
    await saveArea(revised); await onRefresh(); setEditingArea(null); onMessage('Area saved')
  }
  const updateHabit = async (proposed: Habit) => {
    const previous = data.habits.find((habit) => habit.id === proposed.id)
    const habit = previous ? reviseHabit(previous, proposed, todayKey(data.settings.dayBoundaryHour)) : proposed
    await saveHabit(habit); await onRefresh(); setEditingHabit(null); setAddingHabitTo(null); onMessage('Habit saved')
  }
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
    <section className="manage-section"><div className="section-heading"><div><h2>Areas &amp; habits</h2><p>{editingAreasAndHabits ? 'Rename areas and edit habit schedules and targets.' : 'Organize your areas and tracking routines.'}</p></div><button className="btn btn-ghost btn-sm" type="button" aria-expanded={editingAreasAndHabits} onClick={() => setEditingAreasAndHabits((open) => !open)}>{editingAreasAndHabits ? 'Done' : 'Edit areas & habits'}</button></div>
      {editingAreasAndHabits && <>
      <label className="archive-toggle manage-archive-toggle"><input className="checkbox checkbox-sm" type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />Show archived</label>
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
      </>}
    </section>
    <section className="manage-section preferences-section"><div className="section-heading"><div><h2>Appearance</h2><p>{pixelPack ? 'Choose light or dark, then pick an accent. Optional themes set their own colors.' : 'This theme has its own colors. Choose Cadence to customize light or dark and the accent.'}</p></div></div>
      <div className="theme-choices" role="group" aria-label="Color theme">{([{ id: 'light', label: 'Light', icon: <Sun size={15} /> }, { id: 'dark', label: 'Dark', icon: <Moon size={15} /> }] as const).map(({ id, label, icon }) => <button className={`theme-option ${selectedTheme === id ? 'selected' : ''}`} aria-pressed={selectedTheme === id} disabled={!pixelPack} title={!pixelPack ? 'Color mode is set by this theme' : undefined} key={id} onClick={() => void onSettings({ theme: id })}>{icon}{label}</button>)}</div>
      <div className="accent-choices" role="group" aria-label="Accent color">{ACCENTS.map((accent) => <button key={accent.id} className={`accent-choice accent-${accent.id} ${data.settings.accent === accent.id ? 'selected' : ''}`} aria-label={`${accent.label} accent`} aria-pressed={data.settings.accent === accent.id} disabled={!pixelPack} title={!pixelPack ? 'Accent is fixed by this style pack' : undefined} onClick={() => void onSettings({ accent: accent.id })}><span />{accent.label}</button>)}</div>
      <div className="preference-row style-pack-row"><div><strong>Theme</strong><small>Optional themes change color, border and type; layout stays the same.</small></div><div className="style-pack-options" role="group" aria-label="Theme">{([['pixel-cream', 'Cadence'], ['terminal-blue', 'Terminal blue'], ['midnight-arcade', 'Midnight arcade'], ['blueprint', 'Blueprint'], ['sticker-pop', 'Sticker pop'], ['handheld-green', 'Handheld green']] as const).map(([id, label]) => <button key={id} type="button" className={`btn btn-xs ${((data.settings.stylePack ?? 'pixel-cream') === id || (id === 'pixel-cream' && data.settings.stylePack === 'pixel-charcoal')) ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={(data.settings.stylePack ?? 'pixel-cream') === id || (id === 'pixel-cream' && data.settings.stylePack === 'pixel-charcoal')} onClick={() => void onSettings({ stylePack: id })}>{label}</button>)}</div></div>
      <div className="preference-row"><div><strong>App icon</strong><small>Preview follows your theme and accent. iOS caches installed icons; back up before reinstalling to refresh one.</small></div><span className="app-icon-preview"><img data-app-icon-preview src={appIconPreview} alt="Cadence Home Screen icon preview" /></span></div>
      <div className="preference-row"><div><strong>Motion</strong><small>Short transitions never delay input. Reduce Motion starts in Off.</small></div><div className="join" role="group" aria-label="Motion preference">{(['off', 'calm', 'lively'] as const).map((motion) => <button key={motion} className={`join-item btn btn-sm ${data.settings.motion === motion ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={data.settings.motion === motion} onClick={() => void onSettings({ motion })}>{motion[0]!.toUpperCase() + motion.slice(1)}</button>)}</div></div>
      <div className="preference-row"><div><strong>Celebrations</strong><small>Sparks and the all-done finale play in Lively.</small></div><input className="toggle toggle-sm" type="checkbox" checked={data.settings.celebrationsEnabled ?? true} aria-label="Enable celebrations" onChange={(event) => void onSettings({ celebrationsEnabled: event.target.checked })} /></div>
      <div className="preference-row"><div><strong>Splash screen</strong><small>Quick is a short beat. Full plays on first launch.</small></div><div className="join" role="group" aria-label="Splash screen preference">{(['off', 'quick', 'full'] as const).map((splash) => <button key={splash} className={`join-item btn btn-sm ${data.settings.splashScreen === splash ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={data.settings.splashScreen === splash} onClick={() => void onSettings({ splashScreen: splash })}>{splash.toUpperCase()}</button>)}</div></div>
      <div className="preference-row"><div><strong>Today layout</strong><small>Choose how areas are organized by default.</small></div><div className="join" role="group" aria-label="Default Today layout">{(['list', 'cards', 'deck'] as const).map((view) => <button key={view} className={`join-item btn btn-xs ${data.settings.todayView === view ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={data.settings.todayView === view} onClick={() => void onSettings({ todayView: view })}>{view[0]!.toUpperCase() + view.slice(1)}</button>)}</div></div>
      <div className="storage-status"><strong>Device storage</strong><span>{storageReport?.persistent === true ? 'Browser protection granted' : storageReport?.persistent === false ? 'Browser protection not granted' : 'Status unavailable'}</span>{storageReport?.usage !== undefined && <span>{formatBytes(storageReport.usage)} used{storageReport.quota ? ` of ${formatBytes(storageReport.quota)}` : ''}</span>}<small>Persistent storage can reduce automatic cleanup, but it is not a backup. Keep an encrypted backup for recovery.</small>{storageReport?.persistent !== true && <button className="btn btn-ghost btn-xs" type="button" disabled={storageBusy} onClick={() => void requestPersistentStorage()}>{storageBusy ? 'Checking…' : 'Request storage protection'}</button>}</div>
    </section>
    <PeerSyncSection onRefresh={onRefresh} onMessage={onMessage} />
    <FutureWorkSection reminders={data.settings.reminders.length} />
    <LiveVaultSection onLocked={onLockVault} onRefresh={onRefresh} onMessage={onMessage} />
    <VaultSection onRefresh={onRefresh} onMessage={onMessage} />
    <ResetDataSection onWipeData={onWipeData} />
  </>
}

function LiveVaultSection({ onLocked, onRefresh, onMessage }: { onLocked: () => void; onRefresh: () => Promise<void>; onMessage: (message: string) => void }) {
  const [enabled, setEnabled] = useState(false)
  const [unlocked, setUnlocked] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { void getLiveVaultProtectionStatus().then((status) => { setEnabled(status.enabled); setUnlocked(status.unlocked) }) }, [])
  const enable = async () => {
    if (passphrase.length < 10 || passphrase !== confirmation) return
    setBusy(true); setError('')
    try {
      await enableLiveVaultProtection(passphrase)
      setPassphrase(''); setConfirmation(''); setEnabled(true); setUnlocked(true)
      await onRefresh()
      onMessage('Live vault encryption enabled')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not encrypt the live vault.') }
    finally { setBusy(false) }
  }
  const disable = async () => {
    if (!window.confirm('Turn off live vault encryption? Cadence will store your records as ordinary IndexedDB data on this device.')) return
    setBusy(true); setError('')
    try {
      await disableLiveVaultProtection()
      setEnabled(false); setUnlocked(false)
      await onRefresh()
      onMessage('Live vault encryption disabled')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not turn off live vault encryption.') }
    finally { setBusy(false) }
  }
  return <section className="manage-section live-vault-section"><div className="section-heading"><div><h2>Live vault protection</h2><p>{enabled ? 'This device’s working vault is encrypted while locked.' : 'Optional passphrase encryption for the data stored on this device.'}</p></div><KeyRound size={17} aria-hidden="true" /></div>
    <p className="vault-privacy">The passphrase is not stored. While unlocked, Cadence keeps the key in memory to read and save your vault. This does not protect data from code running inside Cadence or while this device is unlocked.</p>
    {!enabled ? <><div className="vault-fields"><label className="field"><span>New vault passphrase</span><input className="input input-sm" type="password" autoComplete="new-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} /></label><label className="field"><span>Confirm passphrase</span><input className="input input-sm" type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label></div><small>Use at least 10 characters. If you forget this passphrase, Cadence cannot unlock the vault; restore an encrypted backup to recover it.</small><button className="btn btn-primary btn-sm" type="button" disabled={busy || passphrase.length < 10 || passphrase !== confirmation} onClick={() => void enable()}>{busy ? 'Encrypting…' : 'Enable live vault encryption'}</button></> : <div className="form-actions"><span>{unlocked ? 'Unlocked on this device' : 'Locked'}</span><button className="btn btn-ghost btn-sm" type="button" disabled={busy || !unlocked} onClick={() => { lockLiveVault(); onLocked() }}>Lock vault now</button><button className="btn btn-ghost btn-sm" type="button" disabled={busy || !unlocked} onClick={() => void disable()}>{busy ? 'Saving…' : 'Turn off encryption'}</button></div>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>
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
      <div className="modal-box"><h2 id="wipe-data-title">Wipe this Cadence vault?</h2><p>This permanently erases your areas, habits, tasks, logs, notes, and preferences stored on this device. Cadence will return to setup.</p><p>Downloaded backups are not affected.</p>{error && <p className="form-error" role="alert">{error}</p>}<div className="modal-action"><button className="btn btn-ghost" type="button" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button><button className="btn btn-error" type="button" disabled={busy} onClick={() => void wipe()}>{busy ? 'Wiping…' : 'Wipe and restart'}</button></div></div>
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
