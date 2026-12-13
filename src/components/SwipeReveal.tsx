import { useRef, useState, type ReactNode } from 'react'

export function SwipeReveal({ children, action, onAction, tone = 'neutral' }: { children: ReactNode; action: string; onAction: () => void; tone?: 'neutral' | 'danger' }) {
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
