// Left sidebar: everything that can be placed. Drag onto the canvas, or tap to drop it in the middle of the view.
import { memo, useState } from "react"
import { ChevronDown, Search } from "lucide-react"
import { bounds, GROUPS, makeItem, PRESETS, type Preset } from "./model"
import { ItemShape } from "./Shapes"

export const DRAG_TYPE = "application/x-floor-preset"

const Thumb = memo(function Thumb({ p }: { p: Preset }) {
  const it = makeItem(p, 0, 0, [])
  if (it.kind === "table") it.name = String(p.seats)
  const b = bounds(it), pad = 6
  const w = b.maxX - b.minX + pad * 2, h = b.maxY - b.minY + pad * 2
  return (
    <svg viewBox={`${b.minX - pad} ${b.minY - pad} ${w} ${h}`} className="h-12 w-full" aria-hidden>
      <ItemShape it={it} floor="#f3ead9" />
    </svg>
  )
})

export function Palette({ onAdd }: { onAdd: (p: Preset) => void }) {
  const [q, setQ] = useState(""), [closed, setClosed] = useState<Set<string>>(new Set())
  const query = q.trim().toLowerCase()
  const list = PRESETS.filter(p => !query || p.label.toLowerCase().includes(query) || p.group.toLowerCase().includes(query))
  return (
    <div className="flex h-full flex-col">
      <div className="p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-stone-600" />
          <input className="h-9 w-full rounded-xl border border-stone-900/10 bg-white pl-9 pr-3 text-sm text-stone-900 placeholder:text-stone-600 focus:border-amber-700/50 focus:outline-none focus:ring-2 focus:ring-amber-600/20"
            placeholder="Search items" value={q} onChange={e => setQ(e.target.value)} />
        </div>
      </div>
      <div className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
        {GROUPS.map(g => {
          const items = list.filter(p => p.group === g)
          if (!items.length) return null
          const open = query ? true : !closed.has(g)
          return (
            <section key={g}>
              <button className="flex w-full items-center justify-between rounded-lg px-1 py-2 text-[11px] font-bold uppercase tracking-wider text-stone-700 hover:text-stone-800"
                onClick={() => setClosed(c => { const n = new Set(c); if (n.has(g)) n.delete(g); else n.add(g); return n })}>
                {g}<ChevronDown className={`size-3.5 transition ${open ? "" : "-rotate-90"}`} />
              </button>
              {open && (
                <div className="grid grid-cols-2 gap-2 pb-2">
                  {items.map(p => (
                    <button key={p.key} draggable title={`${p.label} — drag onto the plan or tap to add`}
                      onDragStart={e => { e.dataTransfer.setData(DRAG_TYPE, p.key); e.dataTransfer.effectAllowed = "copy" }}
                      onClick={() => onAdd(p)}
                      className="group flex cursor-grab flex-col items-center gap-1 rounded-xl border border-stone-900/[.08] bg-white p-2 shadow-sm shadow-stone-900/[.03] transition hover:-translate-y-0.5 hover:border-amber-700/30 hover:shadow-md active:cursor-grabbing active:scale-95">
                      <Thumb p={p} />
                      <span className="w-full truncate text-center text-[11px] font-medium text-stone-600 group-hover:text-stone-900">{p.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )
        })}
        {!list.length && <p className="py-8 text-center text-sm text-stone-600">Nothing matches “{q}”.</p>}
      </div>
    </div>
  )
}
