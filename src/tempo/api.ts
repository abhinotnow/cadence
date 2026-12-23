import type { AppData } from '../domain/types'
import { todayKey } from '../domain/dates'
import type {
  ActionsInspectResponse,
  CadenceSnapshot,
  ChatRequest,
  ChatResponse,
  InspectPayload,
  LifecycleInspectResponse,
  PrivacyInspectResponse,
  ProposalFeedback,
  RetrievalInspectResponse,
} from './types'

const BASE_URL = (import.meta.env.VITE_TEMPO_API_URL as string | undefined)?.replace(/\/$/, '') || 'http://127.0.0.1:8000'

export async function checkTempoHealth(timeoutMs = 45000): Promise<boolean> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`${BASE_URL}/health`, { signal: controller.signal })
    return res.ok
  } catch {
    return false
  } finally {
    window.clearTimeout(timer)
  }
}

export function buildCadenceSnapshot(data: AppData, feedback: ProposalFeedback[]): CadenceSnapshot {
  const today = todayKey(data.settings.dayBoundaryHour)
  return {
    today,
    areas: data.areas.map((a) => ({
      id: a.id,
      name: a.name,
      color: a.color,
      archived_at: a.archivedAt ?? null,
    })),
    habits: data.habits.map((h) => ({
      id: h.id,
      area_id: h.areaId,
      name: h.name,
      tracking: h.tracking,
      unit: h.unit,
      target: h.target,
      schedule: h.schedule,
      starts_on: h.startsOn,
      archived_at: h.archivedAt ?? null,
    })),
    tasks: data.tasks.map((t) => ({
      id: t.id,
      area_id: t.areaId,
      habit_id: t.habitId ?? null,
      date: t.date,
      title: t.title,
      time: t.time ?? null,
      completed_at: t.completedAt ?? null,
    })),
    rest_day_enabled: Boolean(data.settings.restDayEnabled),
    rest_day_weekday: data.settings.restDayWeekday ?? 0,
    recent_logs: data.logs.slice(-40).map((l) => ({
      habit_id: l.habitId,
      date: l.date,
      completed: Boolean(l.value),
    })),
    proposal_feedback: feedback.slice(-25),
  }
}

export async function sendChatTurn(request: ChatRequest): Promise<ChatResponse> {
  // Defense-in-depth client-side boundary: never transmit shareable=false memories.
  const sanitizedRequest: ChatRequest = {
    ...request,
    memories: request.memories.filter((m) => m.shareable),
  }
  const res = await fetch(`${BASE_URL}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sanitizedRequest),
  })
  if (!res.ok) {
    let detail = `Tempo API returned HTTP ${res.status}`
    try {
      const body = (await res.json()) as { detail?: string }
      if (body.detail) detail = body.detail
    } catch {
      // keep status fallback
    }
    throw new Error(detail)
  }
  return (await res.json()) as ChatResponse
}

export async function runInspect<
  T extends PrivacyInspectResponse | RetrievalInspectResponse | ActionsInspectResponse | LifecycleInspectResponse,
>(payload: InspectPayload): Promise<T> {
  const res = await fetch(`${BASE_URL}/debug/inspect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    let detail = `Inspect API returned HTTP ${res.status}`
    try {
      const body = (await res.json()) as { detail?: string }
      if (body.detail) detail = body.detail
    } catch {
      // keep status fallback
    }
    throw new Error(detail)
  }
  return (await res.json()) as T
}

export function getTempoBaseUrl(): string {
  return BASE_URL
}
