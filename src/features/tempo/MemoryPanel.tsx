import { useMemo, useState, type FormEvent } from 'react'
import { Lock, Plus, Trash2 } from 'lucide-react'
import { newId } from '../../data/database'
import type { MemoryCategory, MemoryItem, MemoryScope } from '../../tempo/types'

type FilterKey = 'all' | 'active' | 'private' | 'superseded' | 'expired'

const CATEGORIES: MemoryCategory[] = ['goal', 'habit', 'preference', 'constraint', 'routine_stage']
const SCOPES: MemoryScope[] = ['global', 'long_term', 'short_term']

export function MemoryPanel({
  memories,
  encrypted,
  onSaveMemory,
  onDeleteMemory,
  onToggleShareable,
  onSeedSample,
}: {
  memories: MemoryItem[]
  encrypted: boolean
  onSaveMemory: (item: MemoryItem) => void
  onDeleteMemory: (id: string) => void
  onToggleShareable: (id: string) => void
  onSeedSample: () => void
}) {
  const [filter, setFilter] = useState<FilterKey>('all')
  const [adding, setAdding] = useState(false)
  const [category, setCategory] = useState<MemoryCategory>('preference')
  const [scope, setScope] = useState<MemoryScope>('long_term')
  const [subjectKey, setSubjectKey] = useState('')
  const [content, setContent] = useState('')
  const [shareable, setShareable] = useState(true)

  const filtered = useMemo(() => {
    return memories.filter((m) => {
      if (filter === 'active') return m.status === 'active'
      if (filter === 'private') return !m.shareable
      if (filter === 'superseded') return m.status === 'superseded'
      if (filter === 'expired') return m.status === 'expired'
      return true
    })
  }, [memories, filter])

  const submitNew = (event: FormEvent) => {
    event.preventDefault()
    const key = subjectKey.trim().toLowerCase().replace(/\s+/g, '_')
    const text = content.trim()
    if (!key || !text) return
    const now = new Date().toISOString()
    onSaveMemory({
      id: newId(),
      category,
      subject_key: key,
      content: text,
      provenance: { source: 'manual', turn_id: null },
      confidence: 1.0,
      scope,
      reinforcement_count: 1,
      last_accessed_at: now,
      created_at: now,
      valid_from: now,
      valid_until: null,
      status: 'active',
      superseded_by: null,
      shareable,
    })
    setSubjectKey('')
    setContent('')
    setShareable(true)
    setAdding(false)
  }

  return (
    <section className="tempo-chat-shell">
      <div className="tempo-memory-toolbar">
        <div className="tempo-filter-row" role="tablist" aria-label="Filter memories">
          {(['all', 'active', 'private', 'superseded', 'expired'] as FilterKey[]).map((key) => (
            <button
              key={key}
              type="button"
              className={`btn ${filter === key ? 'is-active' : ''}`}
              onClick={() => setFilter(key)}
            >
              {key}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {encrypted && (
            <span className="tempo-chip is-sage">
              <Lock size={10} /> AES-256 VAULT
            </span>
          )}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setAdding((v) => !v)}>
            <Plus size={14} /> Add memory
          </button>
        </div>
      </div>

      {adding && (
        <form className="tempo-memory-form" onSubmit={submitNew}>
          <div className="tempo-memory-form-grid">
            <label className="field">
              <span>Subject key</span>
              <input
                className="input input-sm"
                placeholder="workout_time"
                value={subjectKey}
                onChange={(e) => setSubjectKey(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Category</span>
              <select className="select select-sm" value={category} onChange={(e) => setCategory(e.target.value as MemoryCategory)}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Scope</span>
              <select className="select select-sm" value={scope} onChange={(e) => setScope(e.target.value as MemoryScope)}>
                {SCOPES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </div>
          <label className="field">
            <span>Content</span>
            <textarea
              className="textarea"
              rows={2}
              placeholder="Prefers 18:00 evening workouts after work"
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </label>
          <div className="tempo-memory-foot">
            <label className="tempo-share-control">
              <input type="checkbox" className="tempo-switch" checked={shareable} onChange={(e) => setShareable(e.target.checked)} />
              <span>{shareable ? 'Shareable with Tempo' : 'Private — device only'}</span>
            </label>
            <div className="tempo-proposal-buttons">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding(false)}>Cancel</button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={!subjectKey.trim() || !content.trim()}>Save</button>
            </div>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="tempo-empty">
          <p style={{ marginBottom: 10 }}>
            No memories match <strong>{filter}</strong> yet. Add one manually, chat with Tempo, or load sample memories.
          </p>
          {memories.length === 0 && (
            <button type="button" className="btn btn-sm" onClick={onSeedSample}>
              Load 6 sample memories
            </button>
          )}
        </div>
      ) : (
        <div className="tempo-memory-list">
          {filtered.map((mem) => (
            <article key={mem.id} className={`tempo-memory-card ${mem.status !== 'active' ? 'is-muted' : ''}`}>
              <div className="tempo-memory-top">
                <div className="tempo-memory-badges">
                  <span className="tempo-chip">{mem.category}</span>
                  <span className="tempo-chip">{mem.scope}</span>
                  <span className={`tempo-chip ${mem.status === 'active' ? 'is-sage' : 'is-warn'}`}>{mem.status}</span>
                  {!mem.shareable && <span className="tempo-chip is-danger">PRIVATE</span>}
                </div>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Delete ${mem.subject_key}`}
                  onClick={() => onDeleteMemory(mem.id)}
                >
                  <Trash2 size={15} />
                </button>
              </div>
              <div className="tempo-memory-content">
                <strong>{mem.subject_key}:</strong> {mem.content}
              </div>
              <div className="tempo-memory-foot">
                <span>
                  src:{mem.provenance.source} · conf:{mem.confidence.toFixed(2)} · ×{mem.reinforcement_count}
                  {mem.valid_until ? ` · until ${mem.valid_until.slice(0, 10)}` : ''}
                </span>
                <label className="tempo-share-control">
                  <input
                    type="checkbox"
                    className="tempo-switch"
                    checked={mem.shareable}
                    onChange={() => onToggleShareable(mem.id)}
                    aria-label={`Toggle shareable for ${mem.subject_key}`}
                  />
                  <span>{mem.shareable ? 'SHAREABLE' : 'DEVICE ONLY'}</span>
                </label>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
