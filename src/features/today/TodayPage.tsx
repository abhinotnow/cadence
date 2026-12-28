import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type TouchEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp,
  GripVertical, Layers, LayoutList, ListTodo, MoreHorizontal, NotebookPen, Plus, RefreshCw, Rows3, X,
} from 'lucide-react'
import { HabitEditor } from '../../components/HabitEditor'
import { IconMark, CadenceMark } from '../../components/AreaMarks'
import { formatDate, shiftDate, todayKey } from '../../domain/dates'
import { configurationOnDate, habitOnDate, isHabitActiveOn, isHabitScheduledOn, isValidHabitValue, weekStart, habitTargetMet } from '../../domain/habits'
import { isAreaActiveOn } from '../../domain/areas'
import { valueLabel } from '../../domain/metrics'
import type { AppData, AppSettings, Area, Habit, HabitLog, HabitSkip, TodayView, TrackingTask } from '../../domain/types'

export type TaskOptions = Pick<TrackingTask, 'time' | 'repeatRule' | 'note'>
const TASK_NOTE_LIMIT = 500

export function TodayPage({ data, selectedDate, setSelectedDate, view, onViewChange, onOpenSettings, onCondensedTitle, onQuickSync, syncBusy = false, onLog, onToggle, onCreateHabit, onCreateTask, onCompleteTask, onUncompleteTask, onUpdateTask, onMoveTask, onRestoreSkip, onDeleteTask, onSaveAreaNote }: {
  data: AppData; selectedDate: string; setSelectedDate: (date: string) => void; view: TodayView; onViewChange: (view: TodayView) => void; onOpenSettings: () => void
  onCondensedTitle?: (title: string) => void
  onQuickSync?: () => void
  syncBusy?: boolean
  onLog: (habit: Habit, value: true | number, note: string, date?: string) => Promise<void>
  onToggle: (habit: Habit, date?: string) => Promise<void>; onCreateHabit: (habit: Habit) => Promise<Habit>
  onCreateTask: (areaId: string, title: string, date?: string, habit?: Habit, options?: TaskOptions) => Promise<void>; onCompleteTask: (task: TrackingTask, value: true | number, note?: string) => Promise<void>; onUncompleteTask: (task: TrackingTask) => Promise<void>; onUpdateTask: (task: TrackingTask, patch: Partial<TrackingTask>, applyFuture?: boolean) => Promise<void>; onMoveTask: (task: TrackingTask, areaId: string, position: number) => Promise<void>; onDeleteTask: (task: TrackingTask, deleteFuture?: boolean) => void
  onRestoreSkip: (skip: HabitSkip) => Promise<void>
  onSaveAreaNote: (areaId: string, content: string) => void
}) {
  const [deckOrder, setDeckOrder] = useState<string[]>([])
  const [deckSwipe, setDeckSwipe] = useState<'left' | 'right' | null>(null)
  const [deckExitAreaId, setDeckExitAreaId] = useState<string | null>(null)
  const [deckReordering, setDeckReordering] = useState(false)
  const deckClearTimer = useRef<number | null>(null)
  const deckTransitioning = useRef(false)
  const deckGesture = useRef<{ x: number; y: number; t: number; pointerId: number; dragging: boolean } | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const prevTodayDoneRef = useRef<number | null>(null)
  const [todayPipTick, setTodayPipTick] = useState(false)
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
    return !habit || isValidHabitValue(habitOnDate(habit, log.date), log.value)
  })
  const dayTasks: TrackingTask[] = data.tasks.filter((task) => task.date === selectedDate).map((task): TrackingTask => {
    const habit = task.habitId ? data.habits.find((item) => item.id === task.habitId) : undefined
    if (!task.completedAt || !habit || isValidHabitValue(habitOnDate(habit, task.date), task.value)) return task
    const { completedAt: _completedAt, ...pendingTask } = task
    return pendingTask
  }).sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) || a.createdAt - b.createdAt)
  const localNow = new Date()
  const localTime = `${String(localNow.getHours()).padStart(2, '0')}:${String(localNow.getMinutes()).padStart(2, '0')}`
  const nowTaskId = isToday ? [...dayTasks].filter((task) => task.time && !task.completedAt && task.time >= localTime).sort((a, b) => a.time!.localeCompare(b.time!))[0]?.id : undefined
  const daySkips = data.skips.filter((skip) => skip.date === selectedDate)
  const loggedHabits = new Set([...dayLogs.map((log) => log.habitId), ...dayTasks.filter((task) => task.completedAt && task.habitId).map((task) => task.habitId!)])
  const scheduledForDay = (habit: Habit, date: string) => {
    if (!isHabitActiveOn(habit, date)) return false
    const schedule = configurationOnDate(habit, date).schedule
    if (schedule.type !== 'weekly') return isHabitScheduledOn(habit, date)
    const startOfWeek = weekStart(date, 1)
    const loggedDates = new Set([...data.logs.filter((log) => log.habitId === habit.id && log.date >= startOfWeek && log.date <= shiftDate(startOfWeek, 6) && isValidHabitValue(habitOnDate(habit, log.date), log.value)).map((log) => log.date), ...data.tasks.filter((task) => task.habitId === habit.id && task.completedAt && task.date >= startOfWeek && task.date <= shiftDate(startOfWeek, 6) && isValidHabitValue(habitOnDate(habit, task.date), task.value)).map((task) => task.date)])
    return loggedDates.size < schedule.count
  }
  const dayHabits = data.habits.filter((habit) => {
    const area = data.areas.find((item) => item.id === habit.areaId)
    return !habit.archivedAt && (!area || isAreaActiveOn(area, selectedDate)) && scheduledForDay(habit, selectedDate) && !daySkips.some((skip) => skip.habitId === habit.id)
  }).map((habit) => habitOnDate(habit, selectedDate))
  const visibleAreas = data.areas.filter((area) => isAreaActiveOn(area, selectedDate) || dayLogs.some((log) => log.areaId === area.id) || dayTasks.some((task) => task.areaId === area.id) || daySkips.some((skip) => data.habits.find((habit) => habit.id === skip.habitId)?.areaId === area.id))
  const entries = visibleAreas.map((area) => {
    const habits = data.habits.filter((habit) => habit.areaId === area.id && !habit.archivedAt)
    const tasks = dayTasks.filter((task) => task.areaId === area.id)
    const areaSkips = daySkips.filter((skip) => data.habits.find((habit) => habit.id === skip.habitId)?.areaId === area.id)
    const standaloneHabits = dayHabits.filter((habit) => habit.areaId === area.id && !tasks.some((task) => task.habitId === habit.id))
    const ghosts = standaloneHabits.filter((habit) => !loggedHabits.has(habit.id))
    const doneStandalone = standaloneHabits.filter((habit) => loggedHabits.has(habit.id))
    const scheduledHabitIds = new Set(standaloneHabits.map((habit) => habit.id))
    const extraLogs = dayLogs.filter((log) => log.areaId === area.id && !tasks.some((task) => task.habitId === log.habitId) && !scheduledHabitIds.has(log.habitId))
    const count = tasks.length + standaloneHabits.length + extraLogs.length
    const done = tasks.filter((task) => task.completedAt).length + doneStandalone.length + extraLogs.length
    const isEmpty = count === 0
    const finished = isEmpty || done === count
    return { area, habits, tasks, ghosts, doneStandalone, finished, isEmpty: isEmpty && areaSkips.length === 0, count, done, note: data.areaNotes.find((item) => item.areaId === area.id && item.date === selectedDate)?.content ?? '' }
  })
  const incomplete = entries.filter((item) => !item.finished)
  const complete = entries.filter((item) => item.finished)
  const shownEntries = view === 'list' ? entries : showDone ? complete : entries.filter((item) => !item.finished || item.isEmpty || finishingAreas.has(item.area.id))
  const shownEntryIds = shownEntries.map((entry) => entry.area.id).join('|')
  const deckSessionKey = `${selectedDate}|${showDone ? 'done' : 'todo'}`
  const deckSession = useRef('')
  useLayoutEffect(() => {
    const ids = shownEntryIds ? shownEntryIds.split('|') : []
    if (deckSession.current !== deckSessionKey) {
      deckSession.current = deckSessionKey
      setDeckOrder(ids)
      return
    }
    setDeckOrder((previous) => [...previous.filter((id) => ids.includes(id)), ...ids.filter((id) => !previous.includes(id))])
  }, [shownEntryIds, deckSessionKey])
  const deckEntries = (deckOrder.length ? deckOrder : shownEntries.map((entry) => entry.area.id))
    .map((id) => shownEntries.find((entry) => entry.area.id === id))
    .filter((entry): entry is typeof shownEntries[number] => Boolean(entry))
  const displayedEntries = view === 'deck' ? deckEntries.slice(0, 3) : shownEntries
  const totalTasks = entries.reduce((sum, item) => sum + item.count, 0)
  const doneTasks = entries.reduce((sum, item) => sum + item.done, 0)
  const heading = isToday ? 'Today' : formatDate(selectedDate, { weekday: 'long' })
  const dates = Array.from({ length: 7 }, (_, index) => shiftDate(selectedDate, index - 3))
  const moveDay = (delta: number) => setSelectedDate(shiftDate(selectedDate, delta))
  const moveDeckToBottom = () => setDeckOrder((previous) => previous.length > 1 ? [...previous.slice(1), previous[0]!] : previous)
  const dragDeckCard = (x: number, y: number) => {
    const start = deckGesture.current
    const root = document.querySelector<HTMLElement>('.area-list-deck')
    const card = root?.querySelector<HTMLElement>('.area-section')
    if (!start || !root || !card || deckSwipe) return
    const dx = x - start.x
    const dy = y - start.y
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return
    root.classList.add('is-dragging')
    card.style.transform = `translate3d(${dx}px, ${dy}px, 0) rotate(${Math.max(-5, Math.min(5, dx / 24))}deg)`
  }
  const finishDeckGesture = (x: number, y: number, t: number) => {
    const start = deckGesture.current
    const root = document.querySelector<HTMLElement>('.area-list-deck')
    const card = root?.querySelector<HTMLElement>('.area-section')
    if (!start || !root || !card) return
    const dx = x - start.x
    const dy = y - start.y
    const distance = Math.hypot(dx, dy)
    const speed = distance / Math.max(1, t - start.t)
    const committed = start.dragging && deckEntries.length > 1 && (distance >= Math.max(56, Math.min(root.clientWidth, root.clientHeight) * .16) || (speed > .45 && distance > 24))
    root.classList.remove('is-dragging')
    deckGesture.current = null
    if (start.dragging) {
      suppressDeckClick.current = true
      window.setTimeout(() => { suppressDeckClick.current = false }, 0)
    }
    if (!committed) {
      card.style.transition = 'transform 220ms cubic-bezier(.2,.9,.3,1.12)'
      card.style.transform = ''
      return
    }
    const unit = Math.max(1, distance)
    card.style.setProperty('--throw-x', `${(dx / unit) * root.clientWidth * 1.3}px`)
    card.style.setProperty('--throw-y', `${(dy / unit) * root.clientHeight * .5}px`)
    card.style.setProperty('--throw-r', `${dx < 0 ? -8 : 8}deg`)
    card.style.transform = ''
    swipeDeck(dx < 0 ? 'left' : 'right')
  }
  useEffect(() => () => {
    if (carouselFrame.current !== null) window.cancelAnimationFrame(carouselFrame.current)
    if (carouselRevealTimer.current !== null) window.clearTimeout(carouselRevealTimer.current)
    if (deckClearTimer.current !== null) window.clearTimeout(deckClearTimer.current)
    if (finaleTimer.current !== null) window.clearTimeout(finaleTimer.current)
  }, [])
  const swipeDeck = (direction: 'left' | 'right') => {
    if (deckTransitioning.current || deckEntries.length < 2) return
    if (deckClearTimer.current !== null) window.clearTimeout(deckClearTimer.current)
    deckTransitioning.current = true
    setDeckExitAreaId(deckEntries[0]?.area.id ?? null)
    setDeckSwipe(direction)
    const transitionTime = data.settings.motion === 'off' || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220
    deckClearTimer.current = window.setTimeout(() => {
      const card = document.querySelector<HTMLElement>('.area-list-deck .area-section')
      if (card) {
        card.style.removeProperty('--throw-x')
        card.style.removeProperty('--throw-y')
        card.style.removeProperty('--throw-r')
        card.style.removeProperty('transition')
        card.style.removeProperty('opacity')
      }
      moveDeckToBottom()
      setDeckSwipe(null)
      setDeckExitAreaId(null)
      setDeckReordering(true)
      window.requestAnimationFrame(() => setDeckReordering(false))
      deckTransitioning.current = false
      deckClearTimer.current = null
    }, transitionTime)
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
      finaleTimer.current = window.setTimeout(() => { setShowFinale(false); finaleTimer.current = null }, 2600)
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
        const revealDelay = data.settings.motion === 'lively' && (data.settings.celebrationsEnabled ?? true) ? 240 : 0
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

  useEffect(() => {
    if (!onCondensedTitle) return
    const target = headingRef.current
    if (!target || typeof IntersectionObserver === 'undefined') return
    const label = `${isToday ? 'TODAY' : formatDate(selectedDate, { weekday: 'short' }).toUpperCase()} · ${formatDate(selectedDate, { month: 'short', day: 'numeric' }).toUpperCase()}`
    const observer = new IntersectionObserver(([entry]) => {
      onCondensedTitle(entry && !entry.isIntersecting ? label : '')
    }, { threshold: 0.1 })
    observer.observe(target)
    return () => {
      observer.disconnect()
      onCondensedTitle('')
    }
  }, [onCondensedTitle, isToday, selectedDate])
  useEffect(() => {
    if (!isToday) { prevTodayDoneRef.current = null; return }
    if (prevTodayDoneRef.current !== null && doneTasks > prevTodayDoneRef.current) {
      setTodayPipTick(true)
      const timer = window.setTimeout(() => setTodayPipTick(false), 200)
      prevTodayDoneRef.current = doneTasks
      return () => window.clearTimeout(timer)
    }
    prevTodayDoneRef.current = doneTasks
  }, [isToday, doneTasks])
  const viewOptions: { id: TodayView; label: string; icon: typeof LayoutList }[] = [
    { id: 'list', label: 'LIST', icon: LayoutList },
    { id: 'cards', label: 'CARDS', icon: Rows3 },
    { id: 'deck', label: 'DECK', icon: Layers },
  ]

  return <>
    <section className="today-heading" onTouchStart={(event) => { touchStart.current = event.touches[0]?.clientX ?? null }} onTouchEnd={onHeaderTouchEnd}>
      <div className="heading-line"><div><h1 ref={headingRef}>{heading}</h1><div className="date-line-row"><button className="date-line date-open" type="button" onClick={openMonth}>{formatDate(selectedDate)} <CalendarDays size={15} /></button>{!isToday && <button className="today-jump-pill" type="button" onClick={() => setSelectedDate(today)}>TODAY ↩</button>}{!isToday && <span className={`date-state ${isFuture ? 'is-planning' : 'is-backfill'}`}>{isFuture ? 'PLANNING' : 'BACKFILLING'}</span>}</div></div><div className="date-actions">{onQuickSync && <button type="button" className={`icon-button mobile-inline-sync ${syncBusy ? 'is-syncing' : ''}`} disabled={syncBusy} aria-label="Sync with paired device" onClick={onQuickSync}><RefreshCw size={18} /></button>}<button className="icon-button" aria-label="Previous day" onClick={() => moveDay(-1)}><ChevronLeft size={20} /></button><button className="icon-button" aria-label="Next day" disabled={selectedDate >= today} onClick={() => moveDay(1)}><ChevronRight size={20} /></button></div></div>
      <div className="week-strip" role="group" aria-label="Choose day">{dates.map((date) => {
        const logs = data.logs.filter((log) => log.date === date)
        const tasks = data.tasks.filter((task) => task.date === date)
        const scheduled = data.habits.filter((habit) => scheduledForDay(habit, date) && !data.skips.some((skip) => skip.habitId === habit.id && skip.date === date))
        const count = new Set([...logs.map((log) => log.habitId), ...tasks.filter((task) => task.completedAt && task.habitId).map((task) => task.habitId!)]).size
        const level = scheduled.length ? count / scheduled.length : tasks.length ? tasks.filter((task) => task.completedAt).length / tasks.length : -1
        return <button key={date} className={`${date === selectedDate ? 'is-selected' : ''} ${date === today ? 'is-today' : ''}`} aria-pressed={date === selectedDate} aria-label={`${formatDate(date, { weekday: 'long', month: 'long', day: 'numeric' })}${level >= 0 ? `, ${Math.round(level * 100)} percent complete` : ', nothing scheduled'}`} onClick={() => setSelectedDate(date)}><span>{formatDate(date, { weekday: 'short' }).slice(0, 2).toUpperCase()}</span><strong>{date.slice(-2)}</strong><i className={`${level < 0 ? 'pip hollow' : level >= 1 ? 'pip full' : level > 0 ? 'pip partial' : 'pip'} ${date === today && todayPipTick ? 'just-filled' : ''}`} /></button>
      })}</div>
      <div className="day-summary"><span>{doneTasks} / {totalTasks} done</span><span className="summary-divider" /><span>{loggedHabits.size} {loggedHabits.size === 1 ? 'LOG' : 'LOGS'}</span>{totalTasks > 0 && doneTasks === totalTasks && <strong className="all-in-rhythm"><span>ALL IN RHYTHM</span>{isToday && data.settings.motion !== 'off' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches && <span className="all-done-wave" aria-label="Completion soundwave">{[8, 14, 19, 19, 14, 8].map((height, index) => <i key={index} style={{ '--bar-height': `${height}px`, '--bar-index': index } as CSSProperties} />)}</span>}</strong>}<div className="day-view-switch" role="group" aria-label="Today layout">{viewOptions.map(({ id, label, icon: Icon }) => <button key={id} className={`btn btn-xs ${view === id ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={view === id} aria-label={`${label} view`} onClick={() => onViewChange(id)}><Icon size={15} /><span className="view-switch-label">{label}</span></button>)}</div></div>
    </section>
    {view !== 'list' && <div className="area-filter-switch" role="group" aria-label="Filter areas"><button className={`btn btn-xs ${!showDone ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={!showDone} onClick={() => setShowDone(false)}>TO DO · {incomplete.length}</button><button className={`btn btn-xs ${showDone ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={showDone} onClick={() => setShowDone(true)}>DONE · {complete.length}</button></div>}
    <div
      ref={view === 'cards' ? carouselRef : undefined}
      onScroll={view === 'cards' ? onCarouselScroll : undefined}
      className={`area-list ${view === 'cards' ? 'area-list-cards' : ''} ${view === 'deck' ? `area-list-deck ${deckSwipe ? `is-swiping-${deckSwipe}` : ''} ${deckReordering ? 'is-reordering' : ''}` : ''}`}
      onPointerDown={view === 'deck' ? (event) => {
        if (!event.isPrimary || event.button !== 0 || deckSwipe) return
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
        if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"], .action-panel, .task-sheet-backdrop, [role="dialog"]')) return
        if (document.querySelector('.task-sheet-backdrop, .month-sheet-backdrop')) return
        deckGesture.current = { x: event.clientX, y: event.clientY, t: event.timeStamp, pointerId: event.pointerId, dragging: false }
      } : undefined}
      onPointerMove={view === 'deck' ? (event) => {
        const start = deckGesture.current
        if (!start || start.pointerId !== event.pointerId) return
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
        if (document.querySelector('.task-sheet-backdrop, .month-sheet-backdrop')) {
          event.currentTarget.classList.remove('is-dragging')
          const card = event.currentTarget.querySelector<HTMLElement>('.area-section')
          if (card) card.style.transform = ''
          deckGesture.current = null
          return
        }
        const dx = event.clientX - start.x
        const dy = event.clientY - start.y
        if (!start.dragging) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return
          start.dragging = true
          try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Pointer ended before capture. */ }
        }
        event.preventDefault()
        dragDeckCard(event.clientX, event.clientY)
      } : undefined}
      onPointerUp={view === 'deck' ? (event) => {
        if (deckGesture.current?.pointerId !== event.pointerId) return
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target) || document.querySelector('.task-sheet-backdrop, .month-sheet-backdrop')) {
          event.currentTarget.classList.remove('is-dragging')
          const card = event.currentTarget.querySelector<HTMLElement>('.area-section')
          if (card) card.style.transform = ''
          deckGesture.current = null
          return
        }
        finishDeckGesture(event.clientX, event.clientY, event.timeStamp)
      } : undefined}
      onPointerCancel={view === 'deck' ? () => {
        const card = document.querySelector<HTMLElement>('.area-list-deck .area-section')
        document.querySelector('.area-list-deck')?.classList.remove('is-dragging')
        if (card) card.style.transform = ''
        deckGesture.current = null
      } : undefined}
      onClickCapture={view === 'deck' ? (event) => {
        if (!suppressDeckClick.current) return
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
        event.preventDefault()
        event.stopPropagation()
        suppressDeckClick.current = false
      } : undefined}
      onKeyDown={(event) => {
        if (view !== 'deck') return
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
        if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"], .action-panel, .task-sheet-backdrop, [role="dialog"]')) return
        if (document.querySelector('.task-sheet-backdrop, .month-sheet-backdrop')) return
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) swipeDeck(event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? 'left' : 'right')
      }}
      tabIndex={view === 'deck' ? 0 : undefined}
      aria-label={view === 'deck' ? 'Area deck. Swipe in any direction to continue.' : undefined}
    >
      {displayedEntries.map(({ area, habits, tasks, ghosts, note, finished, isEmpty }, index) => <AreaSection key={area.id} area={area} areas={data.areas.filter((item) => !item.archivedAt)} allHabits={data.habits.filter((item) => !item.archivedAt)} habits={habits} dayLogs={dayLogs.filter((log) => !tasks.some((task) => task.habitId === log.habitId))} selectedDate={selectedDate} tasks={dayTasks} nowTaskId={nowTaskId} skips={daySkips} note={note} ghostHabits={ghosts} isFuture={isFuture} isToday={isToday} isEmpty={isEmpty} isFinished={finished} isFinishing={finishingAreas.has(area.id)} celebrations={data.settings.celebrationsEnabled ?? true} motion={data.settings.motion} isCurrentCard={view === 'cards' && index === activeCard} isDeck={view === 'deck'} deckExitDirection={view === 'deck' && deckExitAreaId === area.id ? deckSwipe : null} isListView={view === 'list'} areaIndex={index} onAreaWillFinish={beginAreaFinishAnimation} onAreaFinishEnd={finishAreaAnimation} swipeTasks={view === 'list'} reorderTasks={true} dragReorder={view !== 'deck'} shouldSuppressCardClick={() => suppressDeckClick.current} onLog={onLog} onToggle={onToggle} onCreateHabit={onCreateHabit} onCreateTask={onCreateTask} onCompleteTask={onCompleteTask} onUncompleteTask={onUncompleteTask} onUpdateTask={onUpdateTask} onMoveTask={onMoveTask} onRestoreSkip={onRestoreSkip} onDeleteTask={onDeleteTask} onSaveAreaNote={onSaveAreaNote} />)}
      {shownEntries.length === 0 && <div className="empty-state"><CadenceMark /><h2>{showDone ? 'Nothing finished yet' : totalTasks === 0 ? 'Nothing planned' : 'All in rhythm'}</h2><p>{showDone ? 'Finished areas will collect here.' : 'Add a task or log a scheduled habit to start the day.'}</p>{!showDone && totalTasks === 0 && <button className="btn btn-primary" onClick={() => data.areas.some((area) => !area.archivedAt) ? setPlanOpen(true) : onOpenSettings()}>{data.areas.some((area) => !area.archivedAt) ? 'PLAN TODAY' : 'ADD AN AREA'}</button>}</div>}
    </div>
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
    {planOpen && <TaskPanel areaId={data.areas.find((area) => !area.archivedAt)!.id} areas={data.areas.filter((area) => !area.archivedAt)} allHabits={data.habits.filter((habit) => !habit.archivedAt)} habits={data.habits.filter((habit) => !habit.archivedAt)} selectedDate={selectedDate} dayBoundaryHour={data.settings.dayBoundaryHour} onClose={() => setPlanOpen(false)} onCreateTask={onCreateTask} onCreateHabit={onCreateHabit} />}
    {showFinale && <button className="completion-finale" aria-label="Close celebration" onClick={() => { if (finaleTimer.current !== null) window.clearTimeout(finaleTimer.current); finaleTimer.current = null; setShowFinale(false) }}><span className="wave-bars">{[16, 36, 64, 92, 116, 128, 116, 92, 64, 36, 16, 10].map((height, index) => <i key={index} style={{ '--bar-height': `${height}px`, '--bar-index': index } as CSSProperties} />)}</span><strong>ALL IN RHYTHM</strong><span className="label-caps">TAP TO CLOSE</span></button>}
  </>
}

function AreaSection({ area, areas, allHabits, habits, dayLogs, selectedDate, tasks, nowTaskId, skips, note, ghostHabits = [], isFuture = false, isToday = false, isEmpty = false, isFinished = false, isFinishing = false, celebrations = true, motion = 'calm', isCurrentCard = false, isDeck = false, deckExitDirection = null, isListView = false, areaIndex = 0, onAreaWillFinish, onAreaFinishEnd, swipeTasks = false, reorderTasks = false, dragReorder = true, shouldSuppressCardClick, onLog, onToggle, onCreateHabit, onCreateTask, onCompleteTask, onUncompleteTask, onUpdateTask, onMoveTask, onRestoreSkip, onDeleteTask, onSaveAreaNote }: {
  area: Area; areas: Area[]; allHabits: Habit[]; habits: Habit[]; dayLogs: HabitLog[]; selectedDate: string; tasks: TrackingTask[]; skips: HabitSkip[]; note: string
  nowTaskId?: string
  ghostHabits?: Habit[]; isFuture?: boolean; isToday?: boolean; isEmpty?: boolean; isFinished?: boolean; isFinishing?: boolean; celebrations?: boolean; motion?: AppSettings['motion']; isCurrentCard?: boolean; isDeck?: boolean; deckExitDirection?: 'left' | 'right' | null; isListView?: boolean; areaIndex?: number; onAreaWillFinish?: (areaId: string) => void; onAreaFinishEnd?: (areaId: string) => void; swipeTasks?: boolean; reorderTasks?: boolean; dragReorder?: boolean; shouldSuppressCardClick?: () => boolean
  onLog: (habit: Habit, value: true | number, note: string, date?: string) => Promise<void>; onToggle: (habit: Habit, date?: string) => Promise<void>
  onCreateHabit: (habit: Habit) => Promise<Habit>; onCreateTask: (areaId: string, title: string, date?: string, habit?: Habit, options?: TaskOptions) => Promise<void>; onCompleteTask: (task: TrackingTask, value: true | number, note?: string) => Promise<void>; onUncompleteTask: (task: TrackingTask) => Promise<void>; onUpdateTask: (task: TrackingTask, patch: Partial<TrackingTask>, applyFuture?: boolean) => Promise<void>; onMoveTask: (task: TrackingTask, areaId: string, position: number) => Promise<void>; onDeleteTask: (task: TrackingTask, deleteFuture?: boolean) => void; onSaveAreaNote: (areaId: string, content: string) => void
  onRestoreSkip: (skip: HabitSkip) => Promise<void>
}) {
  const [panel, setPanel] = useState<'task' | 'log' | 'edit' | null>(null)
  const [editingTask, setEditingTask] = useState<TrackingTask | null>(null)
  const [numericGhost, setNumericGhost] = useState<Habit | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const areaTasks = tasks.filter((task) => task.areaId === area.id).sort((a, b) => Number(Boolean(a.completedAt)) - Number(Boolean(b.completedAt)) || (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER) || a.createdAt - b.createdAt)
  const areaSkips = skips.filter((skip) => habits.some((habit) => habit.id === skip.habitId))
  const areaLogs = dayLogs.filter((log) => log.areaId === area.id)
  const skippedHabits = areaSkips.map((skip) => ({ skip, habit: habits.find((habit) => habit.id === skip.habitId) })).filter((item): item is { skip: HabitSkip; habit: Habit } => Boolean(item.habit))
  const areaDoneCount = areaTasks.filter((task) => task.completedAt).length + areaLogs.length
  const areaEntryCount = areaTasks.length + ghostHabits.length + areaLogs.length
  const prevAreaDone = useRef(areaDoneCount)
  const [countTick, setCountTick] = useState(false)
  useEffect(() => {
    if (areaDoneCount > prevAreaDone.current) {
      setCountTick(true)
      const timer = window.setTimeout(() => setCountTick(false), 200)
      prevAreaDone.current = areaDoneCount
      return () => window.clearTimeout(timer)
    }
    prevAreaDone.current = areaDoneCount
  }, [areaDoneCount])
  const completeAreaTask = async (task: TrackingTask, value: true | number, taskNote?: string) => {
    if (!task.completedAt && areaEntryCount > 0 && areaDoneCount === areaEntryCount - 1) onAreaWillFinish?.(area.id)
    await onCompleteTask(task, value, taskNote)
  }
  const logAreaHabit = async (habit: Habit, value: true | number, logNote = '') => {
    if (areaEntryCount > 0 && areaDoneCount === areaEntryCount - 1) onAreaWillFinish?.(area.id)
    await onLog(habit, value, logNote, selectedDate)
  }
  const handleEmptyCardClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (isListView || collapsed || panel !== null) return
    if (shouldSuppressCardClick?.()) return
    const target = event.target as HTMLElement
    // Only open New Task when tapping empty space inside the card (not controls, rows, or notes)
    if (target.closest('button, a, input, textarea, select, label, form, .daily-task-row, .habit-row, .skipped-row, .area-note, .area-heading, .task-panel, .direct-log-panel')) return
    setPanel('task')
  }
  return <section data-area-id={area.id} className={`area-section area-${area.color} ${isCurrentCard ? 'is-current' : ''} ${deckExitDirection ? `is-deck-exiting-${deckExitDirection}` : ''} ${isFinishing ? 'is-finishing' : ''} ${isFinishing && celebrations && motion === 'lively' && isToday ? 'has-finish-wave' : ''} ${isFinished ? 'is-finished' : ''}`} onClick={handleEmptyCardClick} onAnimationEnd={(event) => { if (event.animationName === 'area-pull-away' || event.animationName === 'carousel-card-exit' || isListView && event.animationName === 'area-finish-wave') onAreaFinishEnd?.(area.id) }} style={isDeck ? { zIndex: deckExitDirection ? 10 : 5 - areaIndex } : undefined}
    onDragOver={(event) => event.preventDefault()}
    onDrop={(event) => { event.preventDefault(); try { const task = JSON.parse(event.dataTransfer.getData('application/cadence-task')) as TrackingTask; if (task.date === selectedDate) void onMoveTask(task, area.id, areaTasks.length) } catch { return } }}>
    <div className="area-heading"><button className="area-disclosure" aria-expanded={!collapsed} onClick={() => { setCollapsed((value) => !value); setPanel(null) }}><IconMark color={area.color} /><h2>{area.name}</h2>{isFinishing && celebrations && motion === 'lively' && isToday && <span className="area-finish-wave" aria-hidden="true">{[8, 14, 18, 18, 14, 8].map((height, index) => <i key={index} style={{ '--bar-height': `${height}px`, '--bar-index': index } as CSSProperties} />)}</span>}<span className={`area-count ${countTick ? 'is-ticking' : ''}`}>{areaDoneCount}/{areaEntryCount}</span>{isFinished && <span className="area-done-mark">DONE</span>}<ChevronDown className={collapsed ? 'is-collapsed' : ''} size={16} /></button><div className="area-actions"><button className="btn btn-ghost btn-sm" onClick={() => setPanel(panel === 'log' ? null : 'log')}><Plus size={14} />Log</button><button className="btn btn-ghost btn-sm" onClick={() => setPanel(panel === 'task' ? null : 'task')}><ListTodo size={14} />Task</button></div></div>
    {!collapsed && <div className="area-content">
    {panel === 'log' && <DirectLogPanel areaId={area.id} habits={habits} selectedDate={selectedDate} logs={dayLogs} onClose={() => setPanel(null)} onLog={onLog} onCreateHabit={onCreateHabit} />}
    {panel === 'task' && <TaskPanel areaId={area.id} areaName={area.name} areas={areas} allHabits={allHabits} habits={habits} selectedDate={selectedDate} onClose={() => setPanel(null)} onCreateTask={onCreateTask} onCreateHabit={onCreateHabit} />}
    {panel === 'edit' && editingTask && <TaskPanel areaId={area.id} areaName={area.name} areas={areas} allHabits={allHabits} habits={habits} selectedDate={selectedDate} existingTask={editingTask} onClose={() => { setPanel(null); setEditingTask(null) }} onCreateTask={onCreateTask} onUpdateTask={onUpdateTask} onDeleteTask={(task, deleteFuture) => { onDeleteTask(task, deleteFuture); setPanel(null); setEditingTask(null) }} onCreateHabit={onCreateHabit} />}
    {(areaTasks.length > 0 || areaLogs.length > 0 || ghostHabits.length > 0) && <div className="daily-entry-list">{areaTasks.map((task) => {
      const group = areaTasks.filter((item) => Boolean(item.completedAt) === Boolean(task.completedAt))
      const groupIndex = group.findIndex((item) => item.id === task.id)
      const index = (task.completedAt ? areaTasks.filter((item) => !item.completedAt).length : 0) + groupIndex
      return <TrackingTaskRow key={task.id} task={task} habit={habits.find((habit) => habit.id === task.habitId)} areaId={area.id} index={index} canMoveUp={groupIndex > 0} canMoveDown={groupIndex < group.length - 1} isNow={task.id === nowTaskId} canComplete={!isFuture} swipeEnabled={swipeTasks} reorderEnabled={reorderTasks} dragEnabled={dragReorder} onComplete={completeAreaTask} onUncomplete={onUncompleteTask} onMove={onMoveTask} onOpenEdit={() => { setEditingTask(task); setPanel('edit') }} onDelete={onDeleteTask} />
    })}{areaLogs.map((log) => <DirectLogRow key={log.id} log={log} habit={habits.find((habit) => habit.id === log.habitId)} date={selectedDate} canEdit={!isFuture} onLog={onLog} onToggle={onToggle} />)}{ghostHabits.map((habit) => <div className="habit-row ghost-row" key={habit.id}><button className="habit-check" type="button" disabled={isFuture} aria-label={`${habit.tracking === 'number' ? 'Enter value for' : 'Log'} ${habit.name}`} onClick={() => habit.tracking === 'number' ? setNumericGhost(habit) : void logAreaHabit(habit, true)}><Check size={14} /></button><div className="habit-row-main"><div className="habit-row-title">{habit.name}<span className="tag">HABIT</span></div>{numericGhost?.id === habit.id && <NumericLogSheet habit={habit} onSave={async (value, logNote) => { await logAreaHabit(habit, value, logNote); setNumericGhost(null) }} onCancel={() => setNumericGhost(null)} />}</div><button className="icon-button ghost-add" type="button" aria-label={`Plan ${habit.name}`} onClick={() => void onCreateTask(area.id, habit.name, selectedDate, habit)}><Plus size={18} /></button></div>)}</div>}
    {isEmpty && <p className="area-empty-message">Nothing scheduled for today.</p>}
    {skippedHabits.length > 0 && <div className="skipped-block"><div className="subsection-heading"><span>Skipped today</span><span>{skippedHabits.length}</span></div><div className="habit-list">{skippedHabits.map(({ skip, habit }) => <div className="skipped-row" key={skip.id}><span>{habit.name}</span><button className="btn btn-ghost btn-sm" type="button" onClick={() => void onRestoreSkip(skip)}>Add back</button></div>)}</div></div>}
    <AreaNote areaId={area.id} initialValue={note} onSave={onSaveAreaNote} />
    </div>}
    {isFinishing && !isListView && celebrations && motion === 'lively' && isToday && <span className="spark-burst" aria-hidden="true">{Array.from({ length: 8 }, (_, index) => <i key={index} style={{ '--spark-index': index } as CSSProperties} />)}</span>}
  </section>
}

function formatTaskNote(content: string): ReactNode[] {
  const blocks: ReactNode[] = []
  let bullets: string[] = []
  const flushBullets = () => {
    if (!bullets.length) return
    blocks.push(<ul key={`list-${blocks.length}`}>{bullets.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>)
    bullets = []
  }
  content.split(/\r?\n/).forEach((line) => {
    if (line.startsWith('- ')) bullets.push(line.slice(2))
    else {
      flushBullets()
      if (line.trim()) blocks.push(<p key={`line-${blocks.length}`}>{line}</p>)
    }
  })
  flushBullets()
  return blocks
}

function TaskNotePreview({ note }: { note: string }) {
  const [expanded, setExpanded] = useState(false)
  const canExpand = note.length > 150
  const shownNote = expanded || !canExpand ? note : `${note.slice(0, 150).trimEnd()}…`
  return <div className={`daily-task-note ${expanded ? 'is-expanded' : ''}`}>
    <div className="daily-task-note-content">{formatTaskNote(shownNote)}</div>
    {canExpand && <button className="task-note-toggle" type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>{expanded ? 'Show less' : 'Show more'}</button>}
  </div>
}

function TrackingTaskRow({ task, habit, areaId, index, isNow = false, canComplete = true, canMoveUp = false, canMoveDown = false, swipeEnabled = false, reorderEnabled = false, dragEnabled = true, onComplete, onUncomplete, onMove, onOpenEdit, onDelete }: {
  task: TrackingTask; habit?: Habit; areaId: string; index: number; onComplete: (task: TrackingTask, value: true | number, note?: string) => Promise<void>
  isNow?: boolean
  canComplete?: boolean
  canMoveUp?: boolean; canMoveDown?: boolean
  swipeEnabled?: boolean; reorderEnabled?: boolean; dragEnabled?: boolean
  onUncomplete: (task: TrackingTask) => Promise<void>; onMove: (task: TrackingTask, areaId: string, position: number) => Promise<void>; onOpenEdit: () => void; onDelete: (task: TrackingTask, deleteFuture?: boolean) => void
}) {
  const datedHabit = habit ? habitOnDate(habit, task.date) : undefined
  const [editing, setEditing] = useState(false)
  const [actionsOpen, setActionsOpen] = useState(false)
  const [pointerDragging, setPointerDragging] = useState(false)
  const [justCompleted, setJustCompleted] = useState(false)
  const rowRef = useRef<HTMLElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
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
    if (!actionsOpen) return
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !actionsRef.current?.contains(event.target)) setActionsOpen(false)
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setActionsOpen(false) }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', onKey) }
  }, [actionsOpen])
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
    if (!reorderEnabled || !dragEnabled || event.pointerType !== 'touch' || event.button !== 0) return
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
  return <article ref={rowRef} data-task-id={task.id} data-area-id={areaId} className={`daily-task-row ${task.completedAt ? 'is-complete' : ''} ${justCompleted ? 'just-completed' : ''} ${isNow ? 'is-now' : ''} ${actionsOpen ? 'actions-open' : ''} ${pointerDragging ? 'is-pointer-dragging' : ''} ${reorderEnabled && dragEnabled ? 'is-draggable' : ''}`} draggable={reorderEnabled && dragEnabled && !('ontouchstart' in window)} onClickCapture={(event) => { if (didPointerReorder.current) { didPointerReorder.current = false; if (suppressClickTimer.current) window.clearTimeout(suppressClickTimer.current); event.preventDefault(); event.stopPropagation() } }} onDragStart={(event) => { if (!reorderEnabled || !dragEnabled) { event.preventDefault(); return }; event.dataTransfer.setData('application/cadence-task', JSON.stringify(task)); event.dataTransfer.effectAllowed = 'move' }} onDragOver={(event) => { if (reorderEnabled && dragEnabled) event.preventDefault() }} onDrop={(event) => { if (!reorderEnabled || !dragEnabled) return; event.preventDefault(); event.stopPropagation(); try { const moving = JSON.parse(event.dataTransfer.getData('application/cadence-task')) as TrackingTask; if (moving.date === task.date) void onMove(moving, areaId, index) } catch { return } }} onTouchStart={(event) => { if (swipeEnabled) touchX.current = event.changedTouches[0]?.clientX ?? null }} onTouchMove={(event) => { if (pointerDragging) event.stopPropagation() }} onTouchEnd={(event) => {
    if (didPointerReorder.current) { event.stopPropagation(); touchX.current = null; return }
    if (!swipeEnabled) return
    if (touchX.current === null) return
    const delta = (event.changedTouches[0]?.clientX ?? touchX.current) - touchX.current
    if (delta < -55) setActionsOpen(true)
    else if (delta > 55) { if (actionsOpen) setActionsOpen(false); else toggle() }
    touchX.current = null
  }}>
    {reorderEnabled && dragEnabled && <button type="button" className="task-drag-handle" aria-label={`Move ${task.title}`} title="Hold to move" onPointerDown={startPointerReorder} onPointerMove={movePointerReorder} onPointerUp={finishPointerReorder} onPointerCancel={() => { if (holdTimer.current) window.clearTimeout(holdTimer.current); holdTimer.current = null; didPointerReorder.current = false; pointerStartY.current = null; rowRef.current?.style.removeProperty('transform'); setPointerDragging(false) }}><GripVertical size={15} /></button>}
    <button type="button" className={`habit-check ${task.completedAt ? 'checked' : ''}`} aria-disabled={!canComplete} disabled={!canComplete} aria-label={`${!canComplete ? 'Planned' : task.completedAt ? 'Undo' : datedHabit?.tracking === 'number' ? 'Log' : 'Complete'} ${task.title}`} onClick={toggle}>{task.completedAt && <Check size={13} />}</button>
    {!canComplete && <span className="planned-tag">PLANNED</span>}
    <div className="daily-task-copy"><button type="button" className="daily-task-title" aria-label={`Edit ${task.title}`} onClick={() => { onOpenEdit(); setActionsOpen(false) }}><strong>{task.title}</strong>{isNow && task.time && <small>NOW · {task.time}</small>}{!isNow && task.time && <small>{task.time}</small>}{habit && taskHasCustomName && <small>{habit.name}</small>}</button>{task.note && <TaskNotePreview note={task.note} />}{datedHabit?.tracking === 'number' && task.completedAt && typeof task.value === 'number' && datedHabit.target && <small className={`daily-task-target-status ${habitTargetMet(datedHabit, task.value) ? 'is-on-target' : 'is-off-target'}`}>{habitTargetMet(datedHabit, task.value) ? 'On target' : datedHabit.target.kind === 'range' && task.value > datedHabit.target.max ? 'Above target' : 'Below target'}</small>}</div>
    {datedHabit?.tracking === 'number' && task.completedAt && typeof task.value === 'number' && <button type="button" className="daily-task-value" aria-label={`Edit ${task.title} value`} onClick={() => setEditing(true)}>{valueLabel(datedHabit, task.value)}</button>}
    <div className="daily-task-actions" ref={actionsRef}>{actionsOpen ? <>{reorderEnabled && <><button type="button" className="icon-button daily-task-remove reorder-button" aria-label={`Move ${task.title} up`} title="Move up" disabled={!canMoveUp} onClick={() => void onMove(task, areaId, index - 1)}><ChevronUp size={14} /></button><button type="button" className="icon-button daily-task-remove reorder-button" aria-label={`Move ${task.title} down`} title="Move down" disabled={!canMoveDown} onClick={() => void onMove(task, areaId, index + 1)}><ChevronDown size={14} /></button></>}<button className="icon-button note-action daily-task-remove" title={`Remove ${task.title}`} aria-label={`Remove ${task.title}`} onClick={() => onDelete(task)}><X size={15} /></button></> : <button type="button" className="icon-button daily-task-overflow" aria-label={`More actions for ${task.title}`} onClick={() => setActionsOpen((open) => !open)}><MoreHorizontal size={16} /></button>}</div>
    {editing && datedHabit?.tracking === 'number' && <NumericLogSheet habit={datedHabit} log={taskLog} onSave={async (value, note) => { await onComplete(task, value, note); setEditing(false) }} onCancel={() => setEditing(false)} />}
  </article>
}

function DirectLogRow({ log, habit, date, canEdit = true, onLog, onToggle }: {
  log: HabitLog; habit?: Habit; date: string; onLog: (habit: Habit, value: true | number, note: string, date?: string) => Promise<void>
  canEdit?: boolean
  onToggle: (habit: Habit, date?: string) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  if (!habit) return null
  const datedHabit = habitOnDate(habit, date)
  return <article className="daily-task-row is-complete direct-log-row">
    <button type="button" className="habit-check checked" disabled={!canEdit} aria-label={`Remove ${habit.name} log`} onClick={() => void onToggle(habit, date)}><Check size={13} /></button>
    <div className="daily-task-copy"><strong>{habit.name}</strong>{log.note && <small className="daily-task-note">{log.note}</small>}</div>
    {datedHabit.tracking === 'number' && <button type="button" className="daily-task-value" disabled={!canEdit} aria-label={`Edit ${habit.name} value`} onClick={() => setEditing((open) => !open)}>{valueLabel(datedHabit, log.value)}</button>}
    {editing && datedHabit.tracking === 'number' && <NumericLogSheet habit={datedHabit} log={log} onSave={async (value, note) => { await onLog(habit, value, note, date); setEditing(false) }} onCancel={() => setEditing(false)} />}
  </article>
}

function LogEditor({ habit, log, onSave, onCancel }: { habit: Habit; log?: HabitLog; onSave: (value: true | number, note: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(log && typeof log.value === 'number' ? String(log.value) : '')
  const [note, setNote] = useState(log?.note ?? '')
  return <form className="log-editor" onSubmit={(event) => { event.preventDefault(); if (value !== '') onSave(Number(value), note.trim()) }}>
    <label className="field"><span>Value <small>{habit.unit}</small></span><input className="input input-sm" type="number" min="0" step="any" inputMode="decimal" enterKeyHint="done" autoFocus value={value} onChange={(event) => setValue(event.target.value)} required /></label>
    <label className="field"><span>Note <small>optional</small></span><textarea className="textarea textarea-sm" rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Anything you want to remember" /></label>
    <div className="form-actions"><button className="btn btn-primary btn-sm" type="submit" disabled={value === ''}>Save log</button><button className="btn btn-ghost btn-sm" type="button" onClick={onCancel}>Cancel</button></div>
  </form>
}

function useModalBodyLock() {
  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [])
}

function useSheetBehavior(onDismiss: () => void, onClosed: () => void) {
  useModalBodyLock()
  const [closing, setClosing] = useState(false)
  const dragRef = useRef<{ y: number; t: number } | null>(null)
  const sheetRef = useRef<HTMLElement | null>(null)
  const dismissRef = useRef(onDismiss)
  dismissRef.current = onDismiss
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'off'
  const requestClose = () => {
    if (reducedMotion()) onClosed()
    else setClosing(true)
  }
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        dismissRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
  const onDragStart = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.target instanceof HTMLElement && event.target.closest('button, input, select, textarea')) return
    dragRef.current = { y: event.clientY, t: event.timeStamp }
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* pointer ended */ }
  }
  const onDragMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!dragRef.current || !sheetRef.current) return
    const dy = Math.max(0, event.clientY - dragRef.current.y)
    sheetRef.current.classList.add('is-dragging')
    sheetRef.current.style.transform = `translateY(${dy}px)`
  }
  const onDragEnd = (event: ReactPointerEvent<HTMLElement>) => {
    if (!dragRef.current || !sheetRef.current) return
    const dy = Math.max(0, event.clientY - dragRef.current.y)
    const speed = dy / Math.max(1, event.timeStamp - dragRef.current.t)
    const sheet = sheetRef.current
    dragRef.current = null
    sheet.classList.remove('is-dragging')
    if (dy > 110 || (speed > .5 && dy > 28)) {
      sheet.style.setProperty('--drag-y', `${dy}px`)
      sheet.style.transform = ''
      dismissRef.current()
    } else {
      sheet.style.transition = 'transform 200ms cubic-bezier(.2,.9,.3,1)'
      sheet.style.transform = ''
    }
  }
  const onBackdropAnimationEnd = (event: React.AnimationEvent<HTMLElement>) => {
    if (closing && event.animationName === 'sheet-drop') onClosed()
  }
  return { closing, sheetRef, requestClose, onDragStart, onDragMove, onDragEnd, onBackdropAnimationEnd }
}

function NumericLogSheet({ habit, log, onSave, onCancel }: { habit: Habit; log?: HabitLog; onSave: (value: true | number, note: string) => void; onCancel: () => void }) {
  const sheet = useSheetBehavior(() => sheet.requestClose(), onCancel)
  return createPortal(<div className={`task-sheet-backdrop numeric-log-backdrop ${sheet.closing ? 'is-closing' : ''}`} onMouseDown={(event) => { if (event.target === event.currentTarget) sheet.requestClose() }} onAnimationEnd={sheet.onBackdropAnimationEnd}><section ref={sheet.sheetRef} className="task-sheet numeric-log-sheet" role="dialog" aria-modal="true" aria-label={`Log ${habit.name}`}><div className="sheet-handle" onPointerDown={sheet.onDragStart} onPointerMove={sheet.onDragMove} onPointerUp={sheet.onDragEnd} onPointerCancel={sheet.onDragEnd} /><div className="panel-heading sheet-drag-zone" onPointerDown={sheet.onDragStart} onPointerMove={sheet.onDragMove} onPointerUp={sheet.onDragEnd} onPointerCancel={sheet.onDragEnd}><div><h2>Log {habit.name}</h2><p>{habit.unit || 'Enter a value'}</p></div><button className="icon-button" type="button" onClick={sheet.requestClose} aria-label="Close"><X size={19} /></button></div><LogEditor habit={habit} log={log} onSave={onSave} onCancel={sheet.requestClose} /></section></div>, document.body)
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

function TaskPanel({ areaId, areaName = 'This area', areas, allHabits, habits, selectedDate, dayBoundaryHour = 0, existingTask, onClose, onCreateTask, onUpdateTask, onDeleteTask, onCreateHabit }: {
  areaId: string; areaName?: string; areas: Area[]; allHabits: Habit[]; habits: Habit[]; selectedDate: string; dayBoundaryHour?: number; existingTask?: TrackingTask; onClose: () => void
  onCreateTask: (areaId: string, title: string, date?: string, habit?: Habit, options?: TaskOptions) => Promise<void>; onUpdateTask?: (task: TrackingTask, patch: Partial<TrackingTask>, applyFuture?: boolean) => Promise<void>; onDeleteTask?: (task: TrackingTask, deleteFuture?: boolean) => void; onCreateHabit: (habit: Habit) => Promise<Habit>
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
  const [showMore, setShowMore] = useState(Boolean(existingTask))
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [confirmSeriesScope, setConfirmSeriesScope] = useState<'stop_repeat' | 'delete' | null>(null)
  const areaHabits = (allHabits.length ? allHabits : habits).filter((habit) => habit.areaId === selectedArea)
  const selectedHabit = areaHabits.find((habit) => habit.id === selected)
  const hasChanges = () => {
    const originalRepeat = existingTask?.repeatRule?.type === 'daily' ? 'daily' : existingTask?.repeatRule?.type === 'weekdays' ? 'weekdays' : existingTask?.repeatRule?.type === 'days' ? 'custom' : 'none'
    const oldRepeatDays = existingTask?.repeatRule?.type === 'days' ? existingTask.repeatRule.days : []
    return existingTask
      ? title !== existingTask.title || note.trim() !== (existingTask.note ?? '') || time !== (existingTask.time ?? '') || selected !== (existingTask.habitId ?? '') || repeat !== originalRepeat || repeat === 'custom' && JSON.stringify(repeatDays) !== JSON.stringify(oldRepeatDays) || selectedArea !== existingTask.areaId || taskDate !== existingTask.date
      : Boolean(title.trim() || note.trim() || selected || time || repeat !== 'none' || taskDate !== selectedDate || selectedArea !== areaId)
  }
  const sheet = useSheetBehavior(() => {
    if (hasChanges()) {
      if (sheet.sheetRef.current) sheet.sheetRef.current.style.removeProperty('--drag-y')
      setConfirmDiscard(true)
      return
    }
    sheet.requestClose()
  }, onClose)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!title.trim()) return
    const repeatRule = repeat === 'daily' ? { type: 'daily' as const } : repeat === 'weekdays' ? { type: 'weekdays' as const } : repeat === 'custom' ? { type: 'days' as const, days: repeatDays } : undefined
    if (existingTask && onUpdateTask) {
      if (existingTask.repeatRule && !repeatRule) {
        setConfirmSeriesScope('stop_repeat')
        return
      }
      await onUpdateTask(existingTask, { title: title.trim(), note: note.trim() || undefined, time: time || undefined, repeatRule, habitId: selected || undefined, areaId: selectedArea, date: taskDate })
      sheet.requestClose()
      return
    }
    await onCreateTask(selectedArea, title.trim(), taskDate, selectedHabit, { ...(time ? { time } : {}), ...(repeatRule ? { repeatRule } : {}), ...(note.trim() ? { note: note.trim() } : {}) })
    sheet.requestClose()
  }
  const applySeriesChoice = async (applyFuture: boolean) => {
    if (!existingTask) return
    if (confirmSeriesScope === 'delete' && onDeleteTask) {
      onDeleteTask(existingTask, applyFuture)
      sheet.requestClose()
      return
    }
    if (confirmSeriesScope === 'stop_repeat' && onUpdateTask) {
      await onUpdateTask(existingTask, { title: title.trim(), note: note.trim() || undefined, time: time || undefined, repeatRule: undefined, habitId: selected || undefined, areaId: selectedArea, date: taskDate }, applyFuture)
      sheet.requestClose()
    }
  }
  const dismiss = () => {
    if (hasChanges()) { setConfirmDiscard(true); return }
    sheet.requestClose()
  }
  return createPortal(<div className={`task-sheet-backdrop ${sheet.closing ? 'is-closing' : ''}`} onMouseDown={(event) => { if (event.target === event.currentTarget) dismiss() }} onAnimationEnd={sheet.onBackdropAnimationEnd}><section ref={sheet.sheetRef} className="task-sheet" role="dialog" aria-modal="true" aria-label={existingTask ? 'Edit task' : 'New task'}><div className="sheet-handle" onPointerDown={sheet.onDragStart} onPointerMove={sheet.onDragMove} onPointerUp={sheet.onDragEnd} onPointerCancel={sheet.onDragEnd} /><div className="panel-heading sheet-drag-zone" onPointerDown={sheet.onDragStart} onPointerMove={sheet.onDragMove} onPointerUp={sheet.onDragEnd} onPointerCancel={sheet.onDragEnd}><div><h2>{existingTask ? 'Edit task' : 'New task'}</h2><p>{formatDate(taskDate, { weekday: 'short', month: 'short', day: 'numeric' })}</p></div><button className="icon-button" type="button" onClick={dismiss} aria-label="Close"><X size={19} /></button></div>
    {!creating && <form className="task-editor" onSubmit={(event) => void save(event)}>
      <label className="field"><span>Task name</span><input className="input" value={title} onChange={(event) => { setTitle(event.target.value); if (confirmDiscard) setConfirmDiscard(false) }} placeholder="What do you want to do?" autoFocus enterKeyHint="done" autoCapitalize="sentences" required /></label>
      <div className="field"><span>Day</span><div className="task-date-choices"><button className={`btn btn-xs ${taskDate === todayKey(dayBoundaryHour) ? 'btn-primary' : 'btn-ghost'}`} type="button" onClick={() => setTaskDate(todayKey(dayBoundaryHour))}>TODAY</button><button className={`btn btn-xs ${taskDate === shiftDate(todayKey(dayBoundaryHour), 1) ? 'btn-primary' : 'btn-ghost'}`} type="button" onClick={() => setTaskDate(shiftDate(todayKey(dayBoundaryHour), 1))}>TOMORROW</button><label className="task-date-pick">PICK<input type="date" value={taskDate} onChange={(event) => setTaskDate(event.target.value)} aria-label="Choose task date" /></label></div></div>
      {!existingTask && <button className="task-more-toggle" type="button" aria-expanded={showMore} onClick={() => setShowMore((value) => !value)}><span>MORE OPTIONS</span><ChevronDown size={15} className={showMore ? 'is-open' : ''} /></button>}
      {showMore && <div className="task-more-fields">
        <label className="field"><span>Area</span><select className="select" value={selectedArea} onChange={(event) => { setSelectedArea(event.target.value); setSelected('') }} aria-label="Task area">{areas.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}{areas.length === 0 && <option value={areaId}>{areaName}</option>}</select></label>
        <label className="field"><span>Counts toward</span><select className="select" value={selected} onChange={(event) => setSelected(event.target.value)}><option value="">No habit · stays out of Metrics</option>{areaHabits.map((habit) => <option key={habit.id} value={habit.id}>{habit.name}</option>)}</select><small>{selectedHabit ? 'This task will be included in this habit’s history.' : 'Plain tasks stay in Today only.'}</small></label>
        <div className="field-grid"><label className="field"><span>Time · optional</span><input className="input" type="time" value={time} onChange={(event) => setTime(event.target.value)} /><span className="task-time-choices"><button type="button" onClick={() => setTime('18:00')}>18:00</button><button type="button" onClick={() => { const soon = new Date(Date.now() + 60 * 60 * 1000); setTime(`${String(soon.getHours()).padStart(2, '0')}:${String(soon.getMinutes()).padStart(2, '0')}`) }}>+1H</button><button type="button" onClick={() => setTime('20:00')}>TONIGHT</button>{time && <button type="button" className="btn btn-ghost btn-xs" aria-label="Clear task time" onClick={() => setTime('')}>CLEAR</button>}</span></label><label className="field"><span>Repeat</span><select className="select" value={repeat} onChange={(event) => setRepeat(event.target.value as typeof repeat)}><option value="none">Does not repeat</option><option value="daily">Daily</option><option value="weekdays">Weekdays</option><option value="custom">Choose days</option></select></label></div>
        {repeat === 'custom' && <div className="repeat-days" role="group" aria-label="Repeat on days">{['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((day, index) => <button key={`${day}-${index}`} type="button" aria-pressed={repeatDays.includes(index)} onClick={() => setRepeatDays((days) => days.includes(index) ? days.filter((value) => value !== index) : [...days, index])}>{day}</button>)}</div>}
        <label className="field"><span>Note <small>optional</small></span><textarea className="textarea" rows={3} maxLength={TASK_NOTE_LIMIT} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Details to keep with this task. Start lines with - to make a list." /><small className="task-note-count">{note.length} / {TASK_NOTE_LIMIT}</small></label>
      </div>}
      {confirmSeriesScope ? <div className="task-discard-bar" role="alert"><span>{confirmSeriesScope === 'delete' ? 'Delete repeating task?' : 'Stop repeating task?'}</span><div className="inline-confirm"><button className="btn btn-ghost btn-sm" type="button" onClick={() => void applySeriesChoice(false)}>THIS DAY ONLY</button><button className="btn btn-sm inline-confirm-danger" type="button" onClick={() => void applySeriesChoice(true)}>THIS &amp; FUTURE</button></div></div> : confirmDiscard ? <div className="task-discard-bar" role="alert"><span>Discard changes?</span><div className="inline-confirm"><button className="btn btn-ghost btn-sm" type="button" onClick={() => setConfirmDiscard(false)}>KEEP EDITING</button><button className="btn btn-sm inline-confirm-danger" type="button" onClick={sheet.requestClose}>DISCARD</button></div></div> : <div className="task-sheet-actions"><button className="btn btn-primary btn-block" type="submit" disabled={!title.trim() || repeat === 'custom' && repeatDays.length === 0}>{existingTask ? 'SAVE CHANGES' : 'SAVE TASK'}</button>{!existingTask && <button className="btn btn-ghost" type="button" onClick={() => setCreating(true)}><Plus size={15} />CREATE A HABIT</button>}{existingTask && onDeleteTask && <button className="btn btn-ghost task-delete-action" type="button" onClick={() => existingTask.repeatRule ? setConfirmSeriesScope('delete') : onDeleteTask(existingTask)}>DELETE TASK</button>}</div>}
    </form>}
    {creating && <HabitEditor areaId={selectedArea} position={areaHabits.length} startsOn={taskDate} onCancel={() => setCreating(false)} submitLabel="Create habit & task" onSave={async (habit) => { const saved = await onCreateHabit(habit); await onCreateTask(selectedArea, title.trim() || saved.name, taskDate, saved); sheet.requestClose() }} />}
  </section></div>, document.body)
}

function AreaNote({ areaId, initialValue, onSave }: { areaId: string; initialValue: string; onSave: (areaId: string, content: string) => void }) {
  const [value, setValue] = useState(initialValue)
  const [open, setOpen] = useState(Boolean(initialValue))
  useEffect(() => setValue(initialValue), [initialValue])
  return <div className="area-note"><div className="area-note-head"><NotebookPen size={14} /><span>Area note</span><button onClick={() => { onSave(areaId, value); setOpen((state) => !state) }}>{open ? 'Save' : 'Add note'}</button></div>{open && <textarea className="textarea textarea-ghost" rows={2} value={value} onChange={(event) => setValue(event.target.value)} onBlur={() => onSave(areaId, value)} placeholder="Anything to remember about this area today?" />}</div>
}
