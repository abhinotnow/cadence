import type { AreaColor, HabitSchedule, HabitTarget } from '../domain/types'

export type MemoryCategory = 'goal' | 'habit' | 'preference' | 'constraint' | 'routine_stage'
export type MemoryStatus = 'active' | 'superseded' | 'expired'
export type MemoryScope = 'global' | 'long_term' | 'short_term'

export type MemoryProvenance = {
  source: 'onboarding' | 'chat' | 'manual'
  turn_id?: string | null
}

export type MemoryItem = {
  id: string
  category: MemoryCategory
  subject_key: string
  content: string
  provenance: MemoryProvenance
  confidence: number
  scope: MemoryScope
  reinforcement_count: number
  last_accessed_at: string
  created_at: string
  valid_from: string
  valid_until: string | null
  status: MemoryStatus
  superseded_by: string | null
  shareable: boolean
}

export type MemoryCandidate = {
  category: MemoryCategory
  subject_key: string
  content: string
  scope: MemoryScope
  operation: 'add' | 'reinforce' | 'supersede'
  confidence: number
  valid_until?: string | null
}

export type WorkflowStage =
  | 'onboarding'
  | 'context_gathering'
  | 'plan_proposal'
  | 'awaiting_approval'
  | 'applied_or_revised'

export type ChatTurn = {
  role: 'user' | 'assistant'
  content: string
}

export type ProposalFeedback = {
  action_type: string
  outcome: 'approved' | 'modified' | 'rejected'
  time?: string | null
  reason?: string
}

export type ProposedAction =
  | { action_type: 'create_area'; name: string; color: AreaColor }
  | { action_type: 'archive_area'; area_id: string; archived_at: string }
  | {
      action_type: 'create_habit'
      area_id: string
      name: string
      tracking: 'check' | 'number'
      unit: string
      target: HabitTarget | null
      schedule: HabitSchedule
      starts_on: string
      note: string
    }
  | {
      action_type: 'update_habit'
      habit_id: string
      effective_from: string
      name?: string | null
      target?: HabitTarget | null
      schedule?: HabitSchedule | null
      note?: string | null
    }
  | { action_type: 'archive_habit'; habit_id: string; archived_at: string }
  | { action_type: 'skip_habit'; habit_id: string; date: string; reason: string }
  | {
      action_type: 'create_task'
      area_id: string
      habit_id?: string | null
      date: string
      title: string
      time?: string | null
      note?: string
    }
  | {
      action_type: 'reschedule_task'
      task_id: string
      new_date: string
      new_time?: string | null
    }

export type PendingActionStatus =
  | 'pending'
  | 'approved'
  | 'modified'
  | 'rejected'
  | 'validation_failed'

export type PendingAction = {
  id: string
  status: PendingActionStatus
  rationale: string
  validation_errors: string[]
  action: ProposedAction
}

export type CadenceSnapshot = {
  today: string
  areas: { id: string; name: string; color: AreaColor; archived_at?: string | null }[]
  habits: {
    id: string
    area_id: string
    name: string
    tracking: 'check' | 'number'
    unit: string
    target: HabitTarget | null
    schedule: HabitSchedule
    starts_on: string
    archived_at?: string | null
  }[]
  tasks: {
    id: string
    area_id: string
    habit_id?: string | null
    date: string
    title: string
    time?: string | null
    completed_at?: number | null
  }[]
  rest_day_enabled: boolean
  rest_day_weekday: number | null
  recent_logs: { habit_id: string; date: string; completed: boolean }[]
  proposal_feedback: ProposalFeedback[]
}

export type ChatRequest = {
  message: string
  turn_id: string
  cadence_snapshot: CadenceSnapshot
  memories: MemoryItem[]
  recent_turns: ChatTurn[]
  mode: 'chat' | 'onboarding'
  workflow_stage: WorkflowStage
}

export type ChatResponse = {
  reply: string
  abstained: boolean
  workflow_stage: WorkflowStage
  proposed_actions: PendingAction[]
  updated_memories: MemoryItem[]
}

export type TempoMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  abstained?: boolean
  failed?: boolean
  retryText?: string
  actions?: PendingAction[]
  createdAt: number
}

export type TempoThread = {
  id: string
  title: string
  messages: TempoMessage[]
  workflowStage: WorkflowStage
  updatedAt: number
}

export type TempoLocalState = {
  memories: MemoryItem[]
  messages: TempoMessage[]
  feedback: ProposalFeedback[]
  workflowStage: WorkflowStage
  threads?: TempoThread[]
  activeThreadId?: string | null
}

export type PrivacyInspectResponse = {
  mode: 'privacy'
  original_text: string
  sanitized_text: string
  framed_text: string
  regex_counts: Record<string, number>
  ner_counts: Record<string, number>
  total_counts: Record<string, number>
}

export type RetrievalRankedItem = {
  id: string
  subject_key: string
  category: string
  content: string
  scope: string
  bm25_score: number
  bm25_rank: number | null
  dense_score: number
  dense_rank: number | null
  rrf_score: number
  rrf_rank: number | null
  final_score: number
  final_rank: number
}

export type RetrievalInspectResponse = {
  mode: 'retrieval'
  query: string
  vault_size: number
  eligible_count: number
  filtered_out_count: number
  bm25_latency_ms: number
  hybrid_latency_ms: number
  items: RetrievalRankedItem[]
}

export type ActionsInspectResponse = {
  mode: 'actions'
  results: PendingAction[]
}

export type LifecycleInspectResponse = {
  mode: 'lifecycle'
  before: MemoryItem[]
  after: MemoryItem[]
  expired_ids: string[]
  mutated_ids: string[]
}

export type InspectPayload =
  | { mode: 'privacy'; text: string }
  | { mode: 'retrieval'; query: string; top_k?: number; memories?: MemoryItem[] }
  | { mode: 'actions'; actions: ProposedAction[]; snapshot?: CadenceSnapshot }
  | { mode: 'lifecycle'; existing: MemoryItem[]; candidates: MemoryCandidate[]; now?: string }
