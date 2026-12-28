import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  AlertTriangle, Archive, ChevronDown, ChevronLeft, ChevronRight, Download,
  GripVertical, HardDrive, KeyRound, Layers, Link2, Moon, Palette, Plus,
  ShieldCheck, Sparkles, Sun, Upload,
} from 'lucide-react'
import { applyVaultSnapshot, disableLiveVaultProtection, enableLiveVaultProtection, getLiveVaultProtectionStatus, loadVaultSnapshot, lockLiveVault, saveArea, saveHabit } from '../../data/database'
import type { PeerSyncController } from '../../data/usePeerSync'
import { decryptVault, downloadVault, encryptVault } from '../../data/vault'
import { shiftDate, todayKey } from '../../domain/dates'
import { formatTarget, habitOnDate, isHabitActiveOn, isHabitScheduledOn, reviseHabit, weekStart } from '../../domain/habits'
import { dateRange } from '../../domain/metrics'
import { AREA_COLORS, reviseArea } from '../../domain/areas'
import type { AccentColor, AppData, AppSettings, Area, AreaColor, Habit, HabitSchedule, VaultSnapshot } from '../../domain/types'
import { IconMark } from '../../components/AreaMarks'
import { HabitEditor } from '../../components/HabitEditor'
import { SwipeReveal } from '../../components/SwipeReveal'
import { PeerSyncSection } from './PeerSyncSection'
import { formatBytes, requestBrowserStoragePersistence, getBrowserStorageReport, type BrowserStorageReport } from '../../platform/storage'

type SettingsSection = 'areas' | 'appearance' | 'sync' | 'data' | 'danger'

const ACCENTS: { id: AccentColor; label: string }[] = [
  { id: 'orange', label: 'Orange' }, { id: 'blue', label: 'Cobalt' }, { id: 'teal', label: 'Mint' }, { id: 'lavender', label: 'Violet' }, { id: 'rose', label: 'Pink' }, { id: 'sand', label: 'Yellow' },
]

export function ManagePage({ data, sync, onRefresh, onAddArea, onSettings, onMessage, onWipeData, onLockVault, onCondensedTitle, appIconPreview }: {
  data: AppData
  sync: PeerSyncController
  onRefresh: () => Promise<void>
  onAddArea: (name: string) => Promise<void>
  onSettings: (patch: Partial<AppSettings>) => void
  onMessage: (message: string) => void
  onWipeData: () => Promise<void>
  onLockVault: () => void
  onCondensedTitle?: (title: string) => void
  appIconPreview: string
}) {
  const [section, setSection] = useState<SettingsSection | null>(null)
  const [areaName, setAreaName] = useState('')
  const [editingArea, setEditingArea] = useState<string | null>(null)
  const [addingHabitTo, setAddingHabitTo] = useState<string | null>(null)
  const pixelPack = (data.settings.stylePack ?? 'pixel-cream') === 'pixel-cream' || data.settings.stylePack === 'pixel-charcoal'
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  const selectedTheme = data.settings.theme === 'system' ? (systemDark ? 'dark' : 'light') : data.settings.theme
  const [editingHabit, setEditingHabit] = useState<string | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [storageReport, setStorageReport] = useState<BrowserStorageReport | null>(null)
  const [storageBusy, setStorageBusy] = useState(false)
  const [draggedArea, setDraggedArea] = useState<string | null>(null)
  const [dropTargetArea, setDropTargetArea] = useState<string | null>(null)
  const [touchAreaDragging, setTouchAreaDragging] = useState(false)
  const [collapsedAreas, setCollapsedAreas] = useState<Record<string, boolean>>({})
  const [confirmArchiveId, setConfirmArchiveId] = useState<string | null>(null)
  const [confirmArchiveHabitId, setConfirmArchiveHabitId] = useState<string | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const sectionTitles: Record<SettingsSection, string> = {
    areas: 'AREAS & HABITS',
    appearance: 'APPEARANCE',
    sync: 'SYNC',
    data: 'DATA & SECURITY',
    danger: 'DANGER ZONE',
  }
  useEffect(() => {
    if (!onCondensedTitle) return
    if (section) {
      onCondensedTitle(`SETTINGS · ${sectionTitles[section]}`)
      return () => onCondensedTitle('')
    }
    const target = headingRef.current
    if (!target || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => {
      onCondensedTitle(entry && !entry.isIntersecting ? 'SETTINGS' : '')
    }, { threshold: 0.1 })
    observer.observe(target)
    return () => { observer.disconnect(); onCondensedTitle('') }
  }, [onCondensedTitle, section])
  const areaHoldTimer = useRef<number | null>(null)
  const areaPointerStart = useRef<{ id: string; x: number; y: number; card: HTMLElement; handle: HTMLElement } | null>(null)
  const areaTouchDrag = useRef(false)

  useEffect(() => () => { if (areaHoldTimer.current !== null) window.clearTimeout(areaHoldTimer.current) }, [])
  useEffect(() => { void getBrowserStorageReport().then(setStorageReport) }, [])
  useEffect(() => {
    if (!touchAreaDragging) return
    const preventScroll = (event: globalThis.TouchEvent) => event.preventDefault()
    document.addEventListener('touchmove', preventScroll, { passive: false })
    return () => document.removeEventListener('touchmove', preventScroll)
  }, [touchAreaDragging])

  const requestPersistentStorage = async () => {
    setStorageBusy(true)
    try { setStorageReport(await requestBrowserStoragePersistence()) }
    finally { setStorageBusy(false) }
  }

  const areas = data.areas.filter((area) => showArchived || !area.archivedAt)
  const manageWeekStart = weekStart(todayKey(data.settings.dayBoundaryHour), 1)
  const habitSummary = (habit: Habit) => {
    const dates = dateRange(manageWeekStart, shiftDate(manageWeekStart, 6)).filter((date) => date >= habit.startsOn && isHabitActiveOn(habit, date))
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
      try { handle.setPointerCapture(pointerId) } catch { /* Touch ended while arming. */ }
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

  const sectionMeta: Record<SettingsSection, { title: string; subtitle: string }> = {
    areas: { title: 'Areas & habits', subtitle: 'Rename areas, edit schedules, and manage archived routines.' },
    appearance: { title: 'Appearance & layout', subtitle: 'Theme, colors, motion, and default Today view.' },
    sync: { title: 'Sync', subtitle: 'Pair devices and sync directly over WebRTC.' },
    data: { title: 'Data & security', subtitle: 'Device storage, vault encryption, and backups.' },
    danger: { title: 'Danger zone', subtitle: 'Irreversible local vault actions.' },
  }

  if (section === null) {
    const activeAreasCount = data.areas.filter((area) => !area.archivedAt).length
    const activeHabitsCount = data.habits.filter((habit) => !habit.archivedAt).length
    const peerCount = sync.state.peers.length

    return (
      <>
        <section className="manage-heading">
          <h1 ref={headingRef}>Settings</h1>
        </section>
        <nav className="settings-menu" aria-label="Settings sections">
          <button type="button" className="settings-nav-item" onClick={() => setSection('areas')}>
            <span className="settings-nav-icon"><Layers size={18} /></span>
            <span className="settings-nav-copy">
              <strong>Areas &amp; habits</strong>
              <small>{activeAreasCount} {activeAreasCount === 1 ? 'area' : 'areas'} · {activeHabitsCount} {activeHabitsCount === 1 ? 'habit' : 'habits'}</small>
            </span>
            <ChevronRight size={17} className="settings-nav-chevron" />
          </button>

          <button type="button" className="settings-nav-item" onClick={() => setSection('appearance')}>
            <span className="settings-nav-icon"><Palette size={18} /></span>
            <span className="settings-nav-copy">
              <strong>Appearance &amp; layout</strong>
              <small>Theme, accent, motion, Today view</small>
            </span>
            <ChevronRight size={17} className="settings-nav-chevron" />
          </button>

          <button type="button" className="settings-nav-item" onClick={() => setSection('sync')}>
            <span className="settings-nav-icon"><Link2 size={18} /></span>
            <span className="settings-nav-copy">
              <strong>Sync</strong>
              <small>{peerCount ? `${peerCount} paired ${peerCount === 1 ? 'device' : 'devices'}` : 'Pair a device'}</small>
            </span>
            <ChevronRight size={17} className="settings-nav-chevron" />
          </button>

          <button type="button" className="settings-nav-item" onClick={() => setSection('data')}>
            <span className="settings-nav-icon"><ShieldCheck size={18} /></span>
            <span className="settings-nav-copy">
              <strong>Data &amp; security</strong>
              <small>Storage, vault lock, backups</small>
            </span>
            <ChevronRight size={17} className="settings-nav-chevron" />
          </button>

          <div className="settings-nav-item" role="group" aria-label="Tempo AI">
            <span className="settings-nav-icon"><Sparkles size={18} /></span>
            <span className="settings-nav-copy">
              <strong>Tempo AI</strong>
              <small>Optional planning assistant, memory, and Lab</small>
            </span>
            <input
              className="toggle toggle-sm"
              type="checkbox"
              checked={data.settings.tempoEnabled ?? false}
              aria-label="Enable Tempo AI"
              onChange={(event) => void onSettings({ tempoEnabled: event.target.checked })}
            />
          </div>
        </nav>

        <div className="settings-danger-entry">
          <button type="button" className="settings-nav-item is-danger" onClick={() => setSection('danger')}>
            <span className="settings-nav-icon"><AlertTriangle size={18} /></span>
            <span className="settings-nav-copy">
              <strong>Danger zone</strong>
              <small>Wipe local vault data</small>
            </span>
            <ChevronRight size={17} className="settings-nav-chevron" />
          </button>
        </div>
      </>
    )
  }

  const current = sectionMeta[section]

  return (
    <>
      <section className="manage-heading">
        <button type="button" className="settings-back-btn" onClick={() => setSection(null)}>
          <ChevronLeft size={16} />
          Settings
        </button>
        <h1>{current.title}</h1>
        <p className="page-subtitle">{current.subtitle}</p>
      </section>

      {section === 'areas' && (
        <section className="manage-section">
          <label className="archive-toggle manage-archive-toggle">
            <input className="checkbox checkbox-sm" type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />
            Show archived
          </label>
          <div className="manage-area-list">
            {areas.map((area) => (
              <section
                data-area-id={area.id}
                className={`manage-area ${area.archivedAt ? 'is-archived' : ''} ${draggedArea === area.id ? 'is-dragged' : ''} ${dropTargetArea === area.id && draggedArea !== area.id ? 'is-drop-target' : ''} ${collapsedAreas[area.id] ? 'is-collapsed' : ''}`}
                key={area.id}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => { event.preventDefault(); const id = event.dataTransfer.getData('application/cadence-area'); if (id) void dropArea(area.id, id) }}
              >
                <div className="manage-area-heading">
                  <button
                    type="button"
                    className="icon-button area-drag-handle"
                    draggable={!('ontouchstart' in window)}
                    aria-label={`Drag ${area.name} to reorder`}
                    title="Hold and drag to reorder"
                    onPointerDown={(event) => startTouchAreaDrag(event, area.id)}
                    onPointerMove={moveTouchAreaDrag}
                    onPointerUp={finishTouchAreaDrag}
                    onPointerCancel={() => {
                      if (areaHoldTimer.current !== null) window.clearTimeout(areaHoldTimer.current)
                      areaHoldTimer.current = null
                      const start = areaPointerStart.current
                      if (start) start.card.style.transform = ''
                      areaPointerStart.current = null
                      areaTouchDrag.current = false
                      setTouchAreaDragging(false)
                      setDraggedArea(null)
                      setDropTargetArea(null)
                    }}
                    onDragStart={(event) => { event.dataTransfer.setData('application/cadence-area', area.id); event.dataTransfer.effectAllowed = 'move'; setDraggedArea(area.id) }}
                    onDragEnd={() => setDraggedArea(null)}
                  >
                    <GripVertical size={16} />
                  </button>
                  <button
                    type="button"
                    className="icon-button area-collapse-toggle"
                    aria-label={`${collapsedAreas[area.id] ? 'Expand' : 'Collapse'} ${area.name}`}
                    aria-expanded={!collapsedAreas[area.id]}
                    aria-controls={`manage-area-content-${area.id}`}
                    onClick={() => setCollapsedAreas((value) => ({ ...value, [area.id]: !value[area.id] }))}
                  >
                    <ChevronDown size={16} />
                  </button>
                  <IconMark color={area.color} />
                  {editingArea === area.id ? (
                    <input
                      className="input input-sm area-rename"
                      defaultValue={area.name}
                      onBlur={(event) => { const name = event.target.value.trim(); if (name && name !== area.name) void updateArea({ ...area, name }); else setEditingArea(null) }}
                      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setEditingArea(null) }}
                    />
                  ) : (
                    <button className="manage-area-name" onClick={() => setEditingArea(area.id)}>{area.name}</button>
                  )}
                  <select className="select select-xs area-color-select" aria-label={`Color for ${area.name}`} value={area.color} onChange={(event) => void updateArea({ ...area, color: event.target.value as AreaColor })}>
                    {AREA_COLORS.map((color) => <option key={color} value={color}>{color}</option>)}
                  </select>
                  <button className="btn btn-ghost btn-xs" onClick={() => setAddingHabitTo(addingHabitTo === area.id ? null : area.id)}>
                    <Plus size={13} />Habit
                  </button>
                  {confirmArchiveId === area.id ? <span className="inline-confirm">
                    <button className="btn btn-ghost btn-xs" type="button" onClick={() => setConfirmArchiveId(null)}>Keep</button>
                    <button className="btn btn-xs inline-confirm-danger" type="button" onClick={() => { setConfirmArchiveId(null); void updateArea({ ...area, archivedAt: todayKey(data.settings.dayBoundaryHour) }) }}>Archive</button>
                  </span> : <button
                    className="btn btn-ghost btn-xs"
                    type="button"
                    onClick={() => {
                      if (area.archivedAt) void updateArea({ ...area, archivedAt: undefined })
                      else setConfirmArchiveId(area.id)
                    }}
                  >
                    {area.archivedAt ? 'Restore' : <><Archive size={13} />Archive</>}
                  </button>}
                </div>
                <div className="manage-area-content" id={`manage-area-content-${area.id}`} hidden={collapsedAreas[area.id]}>
                  <div className="manage-habit-list">
                    {data.habits.filter((habit) => habit.areaId === area.id && (showArchived || !habit.archivedAt)).map((habit) => (
                      <SwipeReveal
                        key={habit.id}
                        action={habit.archivedAt ? 'Restore' : 'Archive'}
                        onAction={() => {
                          if (habit.archivedAt) void updateHabit({ ...habit, archivedAt: undefined })
                          else setConfirmArchiveHabitId(habit.id)
                        }}
                      >
                        <div className={`manage-habit-item ${habit.archivedAt ? 'is-archived' : ''}`}>
                          {editingHabit === habit.id ? (
                            <HabitEditor areaId={area.id} position={habit.position} initial={habit} lockTracking={data.logs.some((log) => log.habitId === habit.id)} onSave={updateHabit} onCancel={() => setEditingHabit(null)} />
                          ) : (
                            <>
                              <div className="manage-habit-copy">
                                <strong>{habit.name}</strong>
                                <span>
                                  {habit.tracking === 'check' ? 'Done / not done' : `${habit.unit}${formatTarget(habit) ? ` · ${formatTarget(habit)}` : ''}`}
                                  <small>{scheduleLabel(habit.schedule)}</small>
                                  <small>{habit.archivedAt ? `Archived since ${habit.archivedAt.slice(0, 10)}` : habitSummary(habit)}</small>
                                </span>
                                {habit.note && <small>{habit.note}</small>}
                              </div>
                              <button className="btn btn-ghost btn-xs" onClick={() => setEditingHabit(habit.id)}>Edit</button>
                              {confirmArchiveHabitId === habit.id ? (
                                <span className="inline-confirm">
                                  <button className="btn btn-ghost btn-xs" type="button" onClick={() => setConfirmArchiveHabitId(null)}>Cancel</button>
                                  <button className="btn btn-xs inline-confirm-danger" type="button" onClick={() => { setConfirmArchiveHabitId(null); void updateHabit({ ...habit, archivedAt: todayKey(data.settings.dayBoundaryHour) }) }}>Archive</button>
                                </span>
                              ) : (
                                <button
                                  className="btn btn-ghost btn-sm manage-habit-action"
                                  aria-label={habit.archivedAt ? `Restore ${habit.name}` : `Archive ${habit.name}; keep its history`}
                                  title={habit.archivedAt ? 'Restore habit to active tracking' : 'Archive from daily tracking; past logs stay in Metrics'}
                                  onClick={() => {
                                    if (habit.archivedAt) void updateHabit({ ...habit, archivedAt: undefined })
                                    else setConfirmArchiveHabitId(habit.id)
                                  }}
                                >
                                  {habit.archivedAt ? 'Restore' : 'Archive'}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </SwipeReveal>
                    ))}
                    {addingHabitTo === area.id && <HabitEditor areaId={area.id} position={data.habits.filter((habit) => habit.areaId === area.id).length} startsOn={todayKey(data.settings.dayBoundaryHour)} onSave={updateHabit} onCancel={() => setAddingHabitTo(null)} />}
                    {data.habits.filter((habit) => habit.areaId === area.id && !habit.archivedAt).length === 0 && addingHabitTo !== area.id && <p className="empty-inline">No habits in this area yet.</p>}
                  </div>
                </div>
              </section>
            ))}
          </div>
          <form className="manage-add-area" onSubmit={(event) => { event.preventDefault(); if (areaName.trim()) { void onAddArea(areaName); setAreaName('') } }}>
            <input className="input input-sm" value={areaName} onChange={(event) => setAreaName(event.target.value)} placeholder="New area" aria-label="New area name" enterKeyHint="done" />
            <button className="btn btn-ghost btn-sm" disabled={!areaName.trim()}><Plus size={14} />Add area</button>
          </form>
        </section>
      )}

      {section === 'appearance' && (
        <section className="manage-section preferences-section">
          <div className="theme-choices" role="group" aria-label="Color theme">
            {([{ id: 'light', label: 'Light', icon: <Sun size={15} /> }, { id: 'dark', label: 'Dark', icon: <Moon size={15} /> }] as const).map(({ id, label, icon }) => (
              <button className={`theme-option ${selectedTheme === id ? 'selected' : ''}`} aria-pressed={selectedTheme === id} disabled={!pixelPack} title={!pixelPack ? 'Color mode is set by this theme' : undefined} key={id} onClick={() => void onSettings({ theme: id })}>
                {icon}{label}
              </button>
            ))}
          </div>
          <div className="accent-choices" role="group" aria-label="Accent color">
            {ACCENTS.map((accent) => (
              <button key={accent.id} className={`accent-choice accent-${accent.id} ${data.settings.accent === accent.id ? 'selected' : ''}`} aria-label={`${accent.label} accent`} aria-pressed={data.settings.accent === accent.id} disabled={!pixelPack} title={!pixelPack ? 'Accent is fixed by this theme' : undefined} onClick={() => void onSettings({ accent: accent.id })}>
                <span />{accent.label}
              </button>
            ))}
          </div>
          <div className="preference-row style-pack-row">
            <div><strong>Theme</strong><small>{pixelPack ? 'Customize light/dark and accent.' : 'Switch to Cadence to customize colors.'}</small></div>
            <div className="style-pack-options" role="group" aria-label="Theme">
              {([['pixel-cream', 'Cadence'], ['terminal-blue', 'Terminal blue'], ['midnight-arcade', 'Midnight arcade'], ['blueprint', 'Blueprint'], ['sticker-pop', 'Sticker pop'], ['handheld-green', 'Handheld green']] as const).map(([id, label]) => (
                <button key={id} type="button" className={`btn btn-xs ${((data.settings.stylePack ?? 'pixel-cream') === id || (id === 'pixel-cream' && data.settings.stylePack === 'pixel-charcoal')) ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={(data.settings.stylePack ?? 'pixel-cream') === id || (id === 'pixel-cream' && data.settings.stylePack === 'pixel-charcoal')} onClick={() => void onSettings({ stylePack: id })}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="preference-row">
            <div><strong>Today layout</strong><small>Default view for daily tracking.</small></div>
            <div className="join" role="group" aria-label="Default Today layout">
              {(['list', 'cards', 'deck'] as const).map((view) => (
                <button key={view} className={`join-item btn btn-xs ${data.settings.todayView === view ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={data.settings.todayView === view} onClick={() => void onSettings({ todayView: view })}>
                  {view[0]!.toUpperCase() + view.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <div className="preference-row">
            <div><strong>Motion</strong><small>Transitions and animations.</small></div>
            <div className="join" role="group" aria-label="Motion preference">
              {(['off', 'calm', 'lively'] as const).map((motion) => (
                <button key={motion} className={`join-item btn btn-sm ${data.settings.motion === motion ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={data.settings.motion === motion} onClick={() => void onSettings({ motion })}>
                  {motion[0]!.toUpperCase() + motion.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <div className="preference-row">
            <div><strong>Celebrations</strong><small>Sparks and completion finale in Lively.</small></div>
            <input className="toggle toggle-sm" type="checkbox" checked={data.settings.celebrationsEnabled ?? true} aria-label="Enable celebrations" onChange={(event) => void onSettings({ celebrationsEnabled: event.target.checked })} />
          </div>
          <div className="preference-row">
            <div><strong>Splash screen</strong></div>
            <div className="join" role="group" aria-label="Splash screen preference">
              {(['off', 'quick', 'full'] as const).map((splash) => (
                <button key={splash} className={`join-item btn btn-sm ${data.settings.splashScreen === splash ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={data.settings.splashScreen === splash} onClick={() => void onSettings({ splashScreen: splash })}>
                  {splash.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
          <div className="preference-row">
            <div><strong>App icon</strong><small>Follows theme and accent.</small></div>
            <span className="app-icon-preview"><img data-app-icon-preview src={appIconPreview} alt="Cadence Home Screen icon preview" /></span>
          </div>
        </section>
      )}

      {section === 'sync' && <PeerSyncSection sync={sync} />}

      {section === 'data' && (
        <div className="settings-detail-stack">
          <section className="manage-section">
            <div className="section-heading">
              <div>
                <h2>Device storage</h2>
                <p>{storageReport?.persistent === true ? 'Browser persistence granted.' : storageReport?.persistent === false ? 'Browser persistence not granted.' : 'Status unavailable.'}</p>
              </div>
              <HardDrive size={17} aria-hidden="true" />
            </div>
            {storageReport?.usage !== undefined && (
              <p className="storage-usage-line">{formatBytes(storageReport.usage)} used{storageReport.quota ? ` of ${formatBytes(storageReport.quota)}` : ''}</p>
            )}
            {storageReport?.persistent !== true && (
              <button className="btn btn-ghost btn-sm" type="button" disabled={storageBusy} onClick={() => void requestPersistentStorage()}>
                {storageBusy ? 'Checking…' : 'Request storage protection'}
              </button>
            )}
          </section>
          <LiveVaultSection onLocked={onLockVault} onRefresh={onRefresh} onMessage={onMessage} />
          <VaultSection onRefresh={onRefresh} onMessage={onMessage} />
        </div>
      )}

      {section === 'danger' && <ResetDataSection onWipeData={onWipeData} />}
    </>
  )
}

function LiveVaultSection({ onLocked, onRefresh, onMessage }: { onLocked: () => void; onRefresh: () => Promise<void>; onMessage: (message: string) => void }) {
  const [enabled, setEnabled] = useState(false)
  const [unlocked, setUnlocked] = useState(false)
  const [setupOpen, setSetupOpen] = useState(false)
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
      setPassphrase(''); setConfirmation(''); setEnabled(true); setUnlocked(true); setSetupOpen(false)
      await onRefresh()
      onMessage('Live vault encryption enabled')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not encrypt the live vault.') }
    finally { setBusy(false) }
  }
  const disable = async () => {
    if (!window.confirm('Turn off live vault encryption? Records will be stored as ordinary IndexedDB data on this device.')) return
    setBusy(true); setError('')
    try {
      await disableLiveVaultProtection()
      setEnabled(false); setUnlocked(false)
      await onRefresh()
      onMessage('Live vault encryption disabled')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not turn off live vault encryption.') }
    finally { setBusy(false) }
  }

  return (
    <section className="manage-section live-vault-section">
      <div className="section-heading">
        <div>
          <h2>Vault lock</h2>
          <p>{enabled ? (unlocked ? 'Encrypted · Unlocked on this device.' : 'Encrypted · Locked.') : 'Optional passphrase encryption at rest.'}</p>
        </div>
        <KeyRound size={17} aria-hidden="true" />
      </div>
      {!enabled ? (
        !setupOpen ? (
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => setSetupOpen(true)}>Set vault passphrase</button>
        ) : (
          <div className="vault-action-block">
            <div className="vault-fields">
              <label className="field"><span>Passphrase (10+ characters)</span><input className="input input-sm" type="password" autoComplete="new-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} /></label>
              <label className="field"><span>Confirm passphrase</span><input className="input input-sm" type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
            </div>
            <small>Not recoverable if forgotten without an encrypted backup.</small>
            <div className="form-actions">
              <button className="btn btn-primary btn-sm" type="button" disabled={busy || passphrase.length < 10 || passphrase !== confirmation} onClick={() => void enable()}>
                {busy ? 'Encrypting…' : 'Enable lock'}
              </button>
              <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={() => { setSetupOpen(false); setPassphrase(''); setConfirmation(''); setError('') }}>
                Cancel
              </button>
            </div>
          </div>
        )
      ) : (
        <div className="form-actions">
          <button className="btn btn-primary btn-sm" type="button" disabled={busy || !unlocked} onClick={() => { lockLiveVault(); onLocked() }}>Lock vault now</button>
          <button className="btn btn-ghost btn-sm" type="button" disabled={busy || !unlocked} onClick={() => void disable()}>{busy ? 'Saving…' : 'Turn off lock'}</button>
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  )
}

function ResetDataSection({ onWipeData }: { onWipeData: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [confirmText, setConfirmText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const wipe = async () => {
    if (confirmText.trim().toUpperCase() !== 'WIPE') return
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
  return (
    <section className="manage-section reset-data-section danger-zone-box">
      <div className="section-heading">
        <div>
          <h2>Wipe local vault</h2>
          <p>Permanently erase all areas, habits, tasks, logs, notes, and preferences on this device. Downloaded backups are unaffected.</p>
        </div>
        <AlertTriangle size={18} aria-hidden="true" />
      </div>
      <button className="btn btn-error btn-sm" type="button" onClick={() => { setError(''); setConfirmText(''); dialog.current?.showModal() }}>
        Wipe all data…
      </button>
      <dialog ref={dialog} className="modal wipe-data-dialog" aria-labelledby="wipe-data-title" onClick={(event) => { if (event.target === event.currentTarget && !busy) dialog.current?.close() }}>
        <div className="modal-box">
          <h2 id="wipe-data-title">Wipe this Cadence vault?</h2>
          <p>This permanently deletes all local records on this device and returns Cadence to setup.</p>
          <label className="field">
            <span>Type <strong>WIPE</strong> to confirm</span>
            <input className="input input-sm" value={confirmText} onChange={(event) => setConfirmText(event.target.value)} placeholder="WIPE" autoComplete="off" />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="modal-action">
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
            <button className="btn btn-error" type="button" disabled={busy || confirmText.trim().toUpperCase() !== 'WIPE'} onClick={() => void wipe()}>
              {busy ? 'Wiping…' : 'Wipe and restart'}
            </button>
          </div>
        </div>
        <form method="dialog" className="modal-backdrop"><button aria-label="Close confirmation" disabled={busy}>close</button></form>
      </dialog>
    </section>
  )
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
  const [mode, setMode] = useState<'none' | 'export' | 'import'>('none')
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
      setExportPassphrase(''); setExportConfirmation(''); setMode('none')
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
      setIncoming(null); setLocal(null); setSelectedFile(null); setImportPassphrase(''); setReplace(false); setMode('none')
      await onRefresh()
      onMessage(replace ? 'Vault replaced from encrypted backup' : 'Vault backup merged')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not apply this vault file.') }
    finally { setBusy(false) }
  }

  return (
    <section className="manage-section vault-section">
      <div className="section-heading">
        <div>
          <h2>Encrypted backups</h2>
          <p>Export or restore a `.cadence` recovery file.</p>
        </div>
        <Download size={17} aria-hidden="true" />
      </div>
      <div className="form-actions">
        <button className={`btn btn-sm ${mode === 'export' ? 'btn-primary' : 'btn-ghost'}`} type="button" onClick={() => { setError(''); setMode(mode === 'export' ? 'none' : 'export') }}>
          <Download size={14} />Export backup
        </button>
        <button className={`btn btn-sm ${mode === 'import' ? 'btn-primary' : 'btn-ghost'}`} type="button" onClick={() => { setError(''); setMode(mode === 'import' ? 'none' : 'import') }}>
          <Upload size={14} />Restore backup
        </button>
      </div>

      {mode === 'export' && (
        <div className="vault-action-block">
          <div className="vault-fields">
            <label className="field"><span>Passphrase (10+ characters)</span><input className="input input-sm" type="password" autoComplete="new-password" value={exportPassphrase} onChange={(event) => setExportPassphrase(event.target.value)} /></label>
            <label className="field"><span>Confirm passphrase</span><input className="input input-sm" type="password" autoComplete="new-password" value={exportConfirmation} onChange={(event) => setExportConfirmation(event.target.value)} /></label>
          </div>
          <button className="btn btn-primary btn-sm" type="button" disabled={busy || exportPassphrase.length < 10 || exportPassphrase !== exportConfirmation} onClick={() => void exportBackup()}>
            <Download size={14} />{busy ? 'Preparing…' : 'Download .cadence file'}
          </button>
        </div>
      )}

      {mode === 'import' && (
        <div className="vault-action-block">
          <label className="field"><span>Backup file</span><input className="file-input file-input-sm" type="file" accept=".cadence,application/vnd.cadence.vault+json" onChange={(event) => { setSelectedFile(event.target.files?.[0] ?? null); setIncoming(null); setLocal(null); setBackupSaved(false); setError('') }} /></label>
          <label className="field"><span>File passphrase</span><input className="input input-sm" type="password" autoComplete="current-password" value={importPassphrase} onChange={(event) => setImportPassphrase(event.target.value)} /></label>
          <label className="vault-replace-option">
            <input className="checkbox checkbox-sm" type="checkbox" checked={replace} onChange={(event) => { setReplace(event.target.checked); setIncoming(null); setBackupSaved(false) }} />
            <span><strong>Replace this device’s vault</strong><small>Overwrites local records instead of merging.</small></span>
          </label>
          <button className="btn btn-ghost btn-sm" type="button" disabled={busy || !selectedFile || !importPassphrase} onClick={() => void reviewImport()}>
            <Upload size={14} />Review backup
          </button>
          {incoming && local && (
            <div className="vault-preview">
              <h3>{replace ? 'Replace preview' : 'Merge review'}</h3>
              <p>{replace ? `Replaces local data with ${incoming.areas.length} areas, ${incoming.habits.length} habits, and ${incoming.tasks.length} tasks.` : `${conflicts.length} conflicts need your choice.`}</p>
              {conflicts.map((conflict) => (
                <fieldset className="vault-conflict" key={conflict.id}>
                  <legend>{conflict.label}</legend>
                  <div><pre><strong>This device</strong>{conflict.local}</pre><pre><strong>Backup file</strong>{conflict.incoming}</pre></div>
                  <div className="form-actions">
                    <button type="button" className={`btn btn-sm ${choices[conflict.id] === 'local' ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={choices[conflict.id] === 'local'} onClick={() => setChoices((value) => ({ ...value, [conflict.id]: 'local' }))}>Keep this device</button>
                    <button type="button" className={`btn btn-sm ${choices[conflict.id] === 'incoming' ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={choices[conflict.id] === 'incoming'} onClick={() => setChoices((value) => ({ ...value, [conflict.id]: 'incoming' }))}>Use backup version</button>
                  </div>
                </fieldset>
              ))}
              <div className="vault-apply">
                <button className="btn btn-ghost btn-sm" type="button" disabled={busy || backupSaved} onClick={() => void createPreImportBackup()}>
                  <Download size={14} />{backupSaved ? 'Pre-import backup saved' : 'Save pre-import backup'}
                </button>
                <button className="btn btn-primary btn-sm" type="button" disabled={busy || !backupSaved || conflicts.some((item) => !choices[item.id])} onClick={() => void applyImport()}>
                  {busy ? 'Applying…' : replace ? 'Replace vault' : 'Apply merge'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  )
}

function scheduleLabel(schedule: HabitSchedule): string {
  if (schedule.type === 'daily') return 'Every day'
  if (schedule.type === 'weekly') return `${schedule.count} times a week`
  if (schedule.type === 'none') return 'No schedule'
  return schedule.days.map((day) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]).join(', ')
}
