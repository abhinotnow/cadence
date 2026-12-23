import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ChevronDown, Plus, RefreshCw, RotateCcw, Send, Trash2 } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { newId } from '../../data/database'
import type { AppData } from '../../domain/types'
import { buildCadenceSnapshot, checkTempoHealth, sendChatTurn } from '../../tempo/api'
import { buildSampleMemories } from '../../tempo/sampleData'
import {
  createThread,
  deriveThreadTitle,
  emptyTempoState,
  ensureThreads,
  loadTempoState,
  mergeUpdatedMemories,
  saveTempoState,
} from '../../tempo/store'
import type { MemoryItem, ProposedAction, TempoLocalState, TempoMessage, TempoThread } from '../../tempo/types'
import { MemoryPanel } from './MemoryPanel'
import { ProposalCard } from './ProposalCard'
import { TempoLab } from './TempoLab'
import '../../tempo/tempo.css'

type TempoTab = 'chat' | 'memory' | 'lab'

const STARTERS = [
  'Plan my week around my current habits',
  'I feel tired — help lighten today',
  'What should I prioritize this evening?',
]

export function TempoPage({
  data,
  onCondensedTitle,
  onApproveAction,
}: {
  data: AppData
  onCondensedTitle: (title: string) => void
  onApproveAction: (action: ProposedAction) => Promise<void>
}) {
  const [tab, setTab] = useState<TempoTab>('chat')
  const [state, setState] = useState<TempoLocalState>(emptyTempoState)
  const [encrypted, setEncrypted] = useState(false)
  const [online, setOnline] = useState<boolean>(false)
  const [checkingHealth, setCheckingHealth] = useState(false)
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const scrollEndRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    onCondensedTitle('TEMPO')
  }, [onCondensedTitle])

  const refreshHealth = useCallback(async () => {
    setCheckingHealth(true)
    const ok = await checkTempoHealth()
    setOnline(ok)
    setCheckingHealth(false)
  }, [])

  useEffect(() => {
    void loadTempoState().then(({ state: loaded, encrypted: isEnc }) => {
      setState(ensureThreads(loaded))
      setEncrypted(isEnc)
    })
    void refreshHealth()
    const onLocked = () => setState(emptyTempoState())
    window.addEventListener('cadence:live-vault-locked', onLocked)
    return () => window.removeEventListener('cadence:live-vault-locked', onLocked)
  }, [refreshHealth])

  const threads = useMemo(() => ensureThreads(state).threads ?? [], [state])
  const activeThread = useMemo<TempoThread>(() => {
    return threads.find((t) => t.id === state.activeThreadId) ?? threads[0] ?? createThread()
  }, [threads, state.activeThreadId])

  useEffect(() => {
    if (tab === 'chat') {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }
  }, [tab, activeThread.messages.length, sending])

  useEffect(() => {
    const el = composerRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(120, Math.max(44, el.scrollHeight))}px`
  }, [input])

  const persist = async (next: TempoLocalState) => {
    const normalized = ensureThreads(next)
    setState(normalized)
    const isEnc = await saveTempoState(normalized)
    setEncrypted(isEnc)
  }

  const updateActiveThread = async (
    updater: (thread: TempoThread) => TempoThread,
    patch?: Partial<TempoLocalState>,
  ) => {
    const base = ensureThreads(state)
    const nextThreads = (base.threads ?? []).map((t) =>
      t.id === activeThread.id ? updater(t) : t,
    )
    const updatedActive = nextThreads.find((t) => t.id === activeThread.id)
    await persist({
      ...base,
      ...patch,
      threads: nextThreads,
      messages: updatedActive?.messages ?? base.messages,
      workflowStage: updatedActive?.workflowStage ?? base.workflowStage,
    })
  }

  const handleNewChat = async () => {
    setMenuOpen(false)
    setInput('')
    const fresh = createThread()
    const base = ensureThreads(state)
    await persist({
      ...base,
      threads: [fresh, ...(base.threads ?? [])],
      activeThreadId: fresh.id,
      messages: [],
      workflowStage: 'context_gathering',
    })
    composerRef.current?.focus()
  }

  const handleSelectThread = async (id: string) => {
    setMenuOpen(false)
    const base = ensureThreads(state)
    const target = (base.threads ?? []).find((t) => t.id === id)
    if (!target) return
    await persist({
      ...base,
      activeThreadId: target.id,
      messages: target.messages,
      workflowStage: target.workflowStage,
    })
  }

  const handleDeleteThread = async (id: string) => {
    const base = ensureThreads(state)
    const remaining = (base.threads ?? []).filter((t) => t.id !== id)
    if (remaining.length === 0) {
      const fresh = createThread()
      await persist({
        ...base,
        threads: [fresh],
        activeThreadId: fresh.id,
        messages: [],
        workflowStage: 'context_gathering',
      })
      setMenuOpen(false)
      return
    }
    const nextActive =
      base.activeThreadId === id
        ? remaining[0]!
        : remaining.find((t) => t.id === base.activeThreadId) ?? remaining[0]!
    await persist({
      ...base,
      threads: remaining,
      activeThreadId: nextActive.id,
      messages: nextActive.messages,
      workflowStage: nextActive.workflowStage,
    })
  }

  const sendMessage = async (text: string, isRetry = false) => {
    const trimmed = text.trim()
    if (!trimmed || sending) return
    setInput('')
    setMenuOpen(false)

    const priorTurns = activeThread.messages
      .filter((m) => !m.failed)
      .slice(-6)
      .map((m) => {
        if (!m.actions?.length) return { role: m.role, content: m.content }
        const summary = m.actions
          .map((a) => {
            const label =
              'name' in a.action && a.action.name
                ? a.action.name
                : 'title' in a.action && a.action.title
                  ? a.action.title
                  : a.action.action_type
            return `${a.action.action_type} "${label}" (${a.status})`
          })
          .join(', ')
        return { role: m.role, content: `${m.content}\n[Proposed actions: ${summary}]` }
      })

    const userMsg: TempoMessage = { id: newId(), role: 'user', content: trimmed, createdAt: Date.now() }
    const nextTitle = activeThread.messages.length === 0 ? deriveThreadTitle(trimmed) : activeThread.title
    const messagesWithUser = isRetry
      ? activeThread.messages.filter((m) => !m.failed)
      : [...activeThread.messages, userMsg]

    const base = ensureThreads(state)
    const nextThreadsWithUser = (base.threads ?? []).map((t) =>
      t.id === activeThread.id
        ? { ...t, title: nextTitle, messages: messagesWithUser, updatedAt: Date.now() }
        : t,
    )
    const pendingState: TempoLocalState = {
      ...base,
      threads: nextThreadsWithUser,
      messages: messagesWithUser,
    }
    await persist(pendingState)

    setSending(true)
    try {
      const response = await sendChatTurn({
        message: trimmed,
        turn_id: newId(),
        cadence_snapshot: buildCadenceSnapshot(data, state.feedback),
        memories: state.memories,
        recent_turns: priorTurns,
        mode: data.areas.length === 0 ? 'onboarding' : 'chat',
        workflow_stage: activeThread.workflowStage,
      })
      const isProviderError =
        response.abstained &&
        (!response.proposed_actions?.length) &&
        /rate-limited|provider error|authentication failed|network error|couldn't format|trouble structuring/i.test(response.reply)
      const assistantMsg: TempoMessage = {
        id: newId(),
        role: 'assistant',
        content: response.reply,
        abstained: response.abstained && !isProviderError,
        failed: isProviderError,
        retryText: isProviderError ? trimmed : undefined,
        actions: response.proposed_actions,
        createdAt: Date.now(),
      }
      const finalMessages = [...messagesWithUser, assistantMsg]
      await persist({
        ...pendingState,
        memories: mergeUpdatedMemories(pendingState.memories, response.updated_memories),
        threads: (pendingState.threads ?? []).map((t) =>
          t.id === activeThread.id
            ? { ...t, messages: finalMessages, workflowStage: response.workflow_stage, updatedAt: Date.now() }
            : t,
        ),
        messages: finalMessages,
        workflowStage: response.workflow_stage,
      })
      setOnline(true)
    } catch (cause) {
      const errMsg: TempoMessage = {
        id: newId(),
        role: 'assistant',
        content: cause instanceof Error ? cause.message : 'Could not reach Tempo backend.',
        failed: true,
        retryText: trimmed,
        createdAt: Date.now(),
      }
      const failedMessages = [...messagesWithUser, errMsg]
      await persist({
        ...pendingState,
        threads: (pendingState.threads ?? []).map((t) =>
          t.id === activeThread.id ? { ...t, messages: failedMessages, updatedAt: Date.now() } : t,
        ),
        messages: failedMessages,
      })
      void refreshHealth()
    } finally {
      setSending(false)
    }
  }

  const handleApprove = async (msgId: string, actionId: string, action: ProposedAction, modified: boolean) => {
    await onApproveAction(action)
    const time =
      action.action_type === 'create_task'
        ? action.time
        : action.action_type === 'reschedule_task'
          ? action.new_time
          : null
    await updateActiveThread(
      (t) => ({
        ...t,
        messages: t.messages.map((m) =>
          m.id === msgId
            ? {
                ...m,
                actions: m.actions?.map((a) =>
                  a.id === actionId
                    ? { ...a, action, status: modified ? ('modified' as const) : ('approved' as const) }
                    : a,
                ),
              }
            : m,
        ),
      }),
      {
        feedback: [
          ...state.feedback,
          { action_type: action.action_type, outcome: modified ? 'modified' : 'approved', time: time ?? null, reason: '' },
        ],
      },
    )
  }

  const handleReject = async (msgId: string, actionId: string, actionType: string, reason: string, time?: string | null) => {
    await updateActiveThread(
      (t) => ({
        ...t,
        messages: t.messages.map((m) =>
          m.id === msgId
            ? { ...m, actions: m.actions?.map((a) => (a.id === actionId ? { ...a, status: 'rejected' as const } : a)) }
            : m,
        ),
      }),
      {
        feedback: [...state.feedback, { action_type: actionType, outcome: 'rejected', time: time ?? null, reason }],
      },
    )
  }

  const handleSaveMemory = async (item: MemoryItem) => {
    await persist({ ...state, memories: [item, ...state.memories] })
  }

  const handleDeleteMemory = async (id: string) => {
    await persist({ ...state, memories: state.memories.filter((m) => m.id !== id) })
  }

  const handleToggleShareable = async (id: string) => {
    await persist({
      ...state,
      memories: state.memories.map((m) => (m.id === id ? { ...m, shareable: !m.shareable } : m)),
    })
  }

  const handleSeedSample = async () => {
    await persist({ ...state, memories: [...buildSampleMemories(), ...state.memories] })
  }

  const submitForm = (event?: FormEvent) => {
    event?.preventDefault()
    void sendMessage(input)
  }

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      submitForm()
    }
  }

  return (
    <div className="tempo-page">
      <header className="tempo-header">
        <div>
          <div className="tempo-title-row">
            <h1>Tempo</h1>
          </div>
        </div>
        <div className="tempo-proposal-buttons">
          <button type="button" className="icon-button" aria-label="Check Tempo backend status" onClick={() => void refreshHealth()}>
            <RefreshCw size={15} className={checkingHealth ? 'animate-spin' : ''} />
          </button>
        </div>
      </header>

      <nav className="tempo-subtabs" role="tablist" aria-label="Tempo sections">
        <button type="button" className={`btn ${tab === 'chat' ? 'is-active' : ''}`} onClick={() => setTab('chat')}>
          CHAT
        </button>
        <button type="button" className={`btn ${tab === 'memory' ? 'is-active' : ''}`} onClick={() => setTab('memory')}>
          MEMORY ({state.memories.length})
        </button>
        <button type="button" className={`btn ${tab === 'lab' ? 'is-active' : ''}`} onClick={() => setTab('lab')}>
          LAB
        </button>
      </nav>

      {tab === 'chat' && (
        <section className="tempo-chat-frame">
          <div className="tempo-thread-bar">
            <button
              type="button"
              className="btn btn-sm tempo-thread-select-btn"
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
            >
              <span>{activeThread.title}</span>
              <ChevronDown size={14} />
            </button>
            <button type="button" className="btn btn-sm" onClick={() => void handleNewChat()}>
              <Plus size={14} /> New
            </button>

            {menuOpen && (
              <div className="tempo-thread-menu" role="menu">
                {threads.map((t) => (
                  <div key={t.id} className={`tempo-thread-option ${t.id === activeThread.id ? 'is-active' : ''}`}>
                    <button type="button" className="tempo-thread-option-btn" onClick={() => void handleSelectThread(t.id)}>
                      <strong>{t.title}</strong>
                      <small>{t.messages.length} msg{t.messages.length === 1 ? '' : 's'}</small>
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Delete chat ${t.title}`}
                      onClick={() => void handleDeleteThread(t.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="tempo-chat-viewport">
            {!online && (
              <div className="tempo-banner">
                <div>
                  <strong>{checkingHealth ? 'Waking Tempo backend…' : 'Tempo backend unreachable'}</strong>
                  <p>Free-tier hosting can take ~30–50s to wake from sleep. Cadence Core and your Memory tab still work offline.</p>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => setTab('memory')}>Memory</button>
              </div>
            )}

            {activeThread.messages.length === 0 ? (
              <div className="tempo-empty" style={{ marginBlock: 'auto' }}>
                <p style={{ marginBottom: 12 }}>Ask Tempo to plan your day, adjust habits, or talk through a routine.</p>
                <div className="tempo-starters" style={{ justifyContent: 'center' }}>
                  {STARTERS.map((s) => (
                    <button key={s} type="button" className="btn btn-sm" disabled={!online || sending} onClick={() => void sendMessage(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="tempo-thread">
                {activeThread.messages.map((msg) => (
                  <div key={msg.id} className={`tempo-msg ${msg.role === 'user' ? 'is-user' : 'is-assistant'}`}>
                    <div className="tempo-msg-head">
                      <span className="tempo-msg-role">{msg.role === 'user' ? 'You' : 'Tempo'}</span>
                      {msg.abstained && !msg.failed && <span className="tempo-chip is-warn">NEED CONTEXT</span>}
                      {msg.failed && <span className="tempo-chip is-danger">ERROR</span>}
                    </div>
                    {msg.role === 'assistant' ? (
                      <div className="tempo-msg-body tempo-msg-md">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                      </div>
                    ) : (
                      <div className="tempo-msg-body">{msg.content}</div>
                    )}
                    {msg.failed && msg.retryText && (
                      <div style={{ marginTop: 8 }}>
                        <button type="button" className="btn btn-xs" disabled={sending || !online} onClick={() => void sendMessage(msg.retryText!, true)}>
                          <RotateCcw size={12} /> Retry
                        </button>
                      </div>
                    )}
                    {msg.actions && msg.actions.length > 0 && (
                      <div className="tempo-actions-list">
                        {msg.actions.map((act) => (
                          <ProposalCard
                            key={act.id}
                            item={act}
                            onApprove={(updated, modified) => void handleApprove(msg.id, act.id, updated, modified)}
                            onReject={(type, reason, time) => void handleReject(msg.id, act.id, type, reason, time)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {sending && (
                  <div className="tempo-msg is-assistant">
                    <div className="tempo-msg-head">
                      <span className="tempo-msg-role">Tempo</span>
                    </div>
                    <span className="tempo-thinking" aria-label="Tempo is thinking">
                      <i style={{ '--bar-h': '10px', '--bar-delay': '0ms' } as React.CSSProperties} />
                      <i style={{ '--bar-h': '18px', '--bar-delay': '90ms' } as React.CSSProperties} />
                      <i style={{ '--bar-h': '14px', '--bar-delay': '180ms' } as React.CSSProperties} />
                      <i style={{ '--bar-h': '9px', '--bar-delay': '270ms' } as React.CSSProperties} />
                    </span>
                  </div>
                )}
              </div>
            )}
            <div ref={scrollEndRef} />
          </div>

          <form className="tempo-composer" onSubmit={submitForm}>
            <textarea
              ref={composerRef}
              className="textarea"
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onComposerKeyDown}
              placeholder={online ? 'Ask Tempo… (Enter to send, Shift+Enter for newline)' : 'Start FastAPI backend to chat…'}
              disabled={!online || sending}
            />
            <button type="submit" className="btn btn-primary" disabled={!online || sending || !input.trim()}>
              <Send size={15} />
            </button>
          </form>
        </section>
      )}

      {tab === 'memory' && (
        <MemoryPanel
          memories={state.memories}
          encrypted={encrypted}
          onSaveMemory={(item) => void handleSaveMemory(item)}
          onDeleteMemory={(id) => void handleDeleteMemory(id)}
          onToggleShareable={(id) => void handleToggleShareable(id)}
          onSeedSample={() => void handleSeedSample()}
        />
      )}

      {tab === 'lab' && <TempoLab backendOnline={online} userMemories={state.memories} />}
    </div>
  )
}
