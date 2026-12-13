import type { AreaColor } from '../domain/types'

export function IconMark({ color }: { color: AreaColor }) {
  return <span className={`area-mark area-${color}`} aria-hidden="true" />
}

export function CadenceMark() {
  return <svg className="cadence-mark" viewBox="0 0 23 15" aria-hidden="true" shapeRendering="crispEdges">
    <path d="M0 6h3v3H0zm4-3h3v9H4zm12 1h3v7h-3zm4 2h3v3h-3z" fill="currentColor" />
    <path d="M8 0h3v15H8zm4 2h3v11h-3z" className="mark-peak" />
  </svg>
}
