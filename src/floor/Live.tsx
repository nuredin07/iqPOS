// Live floor view (every role): the saved plan with real-time table status. Tapping a table opens
// its order in the POS (see Tables.tsx), so there is no second order system.
import { useRef, type ReactNode } from "react"
import { Maximize, Minus, Plus } from "lucide-react"
import { bounds, byZ, type Item, type SectionLook } from "./model"
import { FloorBase, FloorDefs, ItemShape, type TableInfo } from "./Shapes"
import { useViewport } from "./useViewport"

export function ZoomControls({ k, onIn, onOut, onFit, children }: { k: number; onIn: () => void; onOut: () => void; onFit: () => void; children?: ReactNode }) {
  const b = "grid size-9 place-items-center rounded-xl text-stone-700 transition hover:bg-stone-900/5 active:scale-95"
  return (
    <div className="flex items-center gap-0.5 rounded-2xl border border-stone-900/10 bg-white/90 p-1 shadow-lg shadow-stone-900/10 backdrop-blur">
      <button className={b} onClick={onOut} title="Zoom out (−)" aria-label="Zoom out"><Minus className="size-4" /></button>
      <button className="w-14 text-center text-xs font-semibold tabular-nums text-stone-600 hover:text-stone-900" onClick={onFit} title="Fit to screen (0)">{Math.round(k * 100)}%</button>
      <button className={b} onClick={onIn} title="Zoom in (+)" aria-label="Zoom in"><Plus className="size-4" /></button>
      <span className="mx-1 h-5 w-px bg-stone-900/10" />
      <button className={b} onClick={onFit} title="Fit to screen" aria-label="Fit to screen"><Maximize className="size-4" /></button>
      {children}
    </div>
  )
}

/** Read-only, pannable plan. Used for the live floor and the designer's preview mode. */
export function LiveCanvas({ section, sectionKey, items, info, selectedId, onPick, grid = false }: {
  section: SectionLook; sectionKey: string; items: Item[]; info: (it: Item) => TableInfo
  selectedId?: string | null; onPick?: (id: string | null) => void; grid?: boolean
}) {
  const svg = useRef<SVGSVGElement>(null)
  const vp = useViewport(svg, section.width, section.height, sectionKey)
  const down = useRef<{ x: number; y: number; id: string | null } | null>(null)
  const sorted = [...items].sort(byZ)
  const sel = items.find(i => i.id === selectedId)
  const sb = sel ? bounds(sel) : null

  return (
    <div className="relative size-full">
      <svg ref={svg} className="size-full touch-none select-none" style={{ cursor: "grab" }}
        onPointerDown={e => {
          if (vp.trackDown(e)) { down.current = null; return }
          const id = (e.target as Element).closest("[data-table]")?.getAttribute("data-table") ?? null
          down.current = { x: e.clientX, y: e.clientY, id }
          e.currentTarget.setPointerCapture(e.pointerId)
          vp.startPan(e)
        }}
        onPointerMove={e => { vp.trackMove(e) }}
        onPointerUp={e => {
          vp.trackUp(e)
          const d = down.current
          down.current = null
          if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6 && !vp.isPinching()) onPick?.(d.id)
        }}
        onPointerCancel={e => { vp.trackUp(e); down.current = null }}>
        <FloorDefs />
        <g data-world transform={`translate(${vp.view.x} ${vp.view.y}) scale(${vp.view.k})`}>
          <FloorBase section={section} grid={grid} />
          {sorted.map(it => {
            const ti = it.kind === "table" ? info(it) : undefined
            const tappable = it.kind === "table" && !ti?.locked
            return (
              <g key={it.id} data-table={tappable ? it.id : undefined} style={{ cursor: tappable ? "pointer" : ti?.locked ? "not-allowed" : undefined }}>
                <ItemShape it={it} floor={section.floor_color} info={ti} />
              </g>
            )
          })}
          {sb && (
            <rect data-ui x={sb.minX - 8} y={sb.minY - 8} width={sb.maxX - sb.minX + 16} height={sb.maxY - sb.minY + 16} rx={18}
              fill="none" stroke="#1c1917" strokeWidth={2.5 / vp.view.k} strokeDasharray={`${8 / vp.view.k} ${6 / vp.view.k}`} />
          )}
        </g>
      </svg>
      <div className="pointer-events-none absolute bottom-4 right-4 [&>*]:pointer-events-auto">
        <ZoomControls k={vp.view.k} onIn={() => vp.zoomAt(1.2)} onOut={() => vp.zoomAt(1 / 1.2)} onFit={vp.fit} />
      </div>
    </div>
  )
}
