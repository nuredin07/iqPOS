// "Move to…" picker: the real floor plan (or a list) with live table status. Tap a table to move the order there.
import { useEffect, useMemo, useState, type CSSProperties } from "react"
import { ArrowRightLeft, List, Loader2, Map as MapIcon, X } from "lucide-react"
import { openOrderOf, orderLabel, servedByOther, tableStatus, useMe, useStore, type Order } from "./store"
import { loadFloor, type FloorData } from "./floor/api"
import { LiveCanvas } from "./floor/Live"
import { sectionItems, STATUS } from "./floor/model"
import { useTableInfo } from "./floor/status"
import { card } from "./ui"

export function MovePicker({ order, mgr, onMove, onClose }: {
  order: Order; mgr: boolean; onMove: (tableId: string) => void; onClose: () => void
}) {
  const s = useStore()
  const [floor, setFloor] = useState<FloorData | null>(null), [failed, setFailed] = useState(false)
  const [view, setView] = useState<"floor" | "list">("floor")
  const [sectionId, setSectionId] = useState("")
  const [note, setNote] = useState("")
  const info = useTableInfo(null), me = useMe()

  useEffect(() => {
    let live = true
    loadFloor().then(d => { if (live) setFloor(d) }, () => { if (live) { setFailed(true); setView("list") } })
    return () => { live = false }
  }, [])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", esc)
    return () => window.removeEventListener("keydown", esc)
  }, [onClose])

  const sections = useMemo(() => floor?.sections ?? [], [floor])
  // Open on the section of the table the order is on.
  const fromSection = s.tables.find(t => t.id === order.tableId)?.sectionId
  const current = sections.find(x => x.id === sectionId) ?? sections.find(x => x.id === fromSection) ?? sections[0]
  const items = useMemo(() => (current && floor ? sectionItems(current.id, sections, s.tables, floor.objects) : []), [current, floor, sections, s.tables])

  const pick = (id: string | null) => {
    const t = id ? s.tables.find(x => x.id === id) : undefined
    if (!t) return
    if (t.id === order.tableId) return setNote(`The order is already on ${t.name}. Tap a different table.`)
    if (t.disabled) return setNote(`${t.name} is switched off.`)
    const other = openOrderOf(s, t.id)
    if (other) {
      if (!mgr) return setNote(`${t.name} already has an open order. Only a manager or owner can merge two bills.`)
      if (!confirm(`${t.name} already has an open order.\n\nMerge ${orderLabel(s, order)} into it? The two bills become one.`)) return
    }
    onMove(t.id)
  }

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/65 p-3 backdrop-blur-sm" onClick={onClose}>
      <div className={`${card} pop flex h-[90vh] w-full max-w-6xl flex-col overflow-hidden`} onClick={e => e.stopPropagation()}>
        <div className="flex flex-wrap items-center gap-3 border-b border-white/10 px-5 py-4">
          <span className="grid size-10 place-items-center rounded-xl bg-sky-400/20 text-sky-200"><ArrowRightLeft className="size-5" /></span>
          <div className="mr-auto min-w-0">
            <h2 className="text-lg font-semibold text-white">Move {orderLabel(s, order)} to…</h2>
            <p className="text-sm text-violet-100/90">Tap the new table. {order.tableId ? "The current table becomes free." : ""}</p>
          </div>
          {!failed && (
            <div className="flex rounded-xl bg-white/5 p-1">
              <button onClick={() => setView("floor")} className={`flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold ${view === "floor" ? "bg-violet-500/40 text-white" : "text-violet-100/90"}`}><MapIcon className="size-4" />Floor</button>
              <button onClick={() => setView("list")} className={`flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold ${view === "list" ? "bg-violet-500/40 text-white" : "text-violet-100/90"}`}><List className="size-4" />List</button>
            </div>
          )}
          <button className="grid size-9 place-items-center rounded-full bg-white/5 text-violet-100 hover:bg-white/10" onClick={onClose} aria-label="Close"><X className="size-4" /></button>
        </div>

        {view === "floor" && sections.length > 1 && (
          <div className="flex gap-1.5 overflow-x-auto border-b border-white/10 px-4 py-2">
            {sections.map(sec => (
              <button key={sec.id} onClick={() => setSectionId(sec.id)}
                className={`h-9 shrink-0 rounded-xl px-4 text-sm font-semibold transition ${sec.id === current?.id ? "bg-white text-[#110e24]" : "text-violet-100 hover:bg-white/10"}`}>{sec.name}</button>
            ))}
          </div>
        )}

        {note && (
          <div className="flex items-center gap-2 border-b border-amber-400/20 bg-amber-400/10 px-5 py-2 text-sm text-amber-100">
            <span className="flex-1">{note}</span>
            <button onClick={() => setNote("")} aria-label="Dismiss"><X className="size-4" /></button>
          </div>
        )}

        <div className="relative min-h-0 flex-1">
          {view === "floor" ? (
            current ? (
              <div className="absolute inset-0 bg-[#f6f1ea]">
                <LiveCanvas section={{ width: current.width, height: current.height, floor_color: current.floor_color }} sectionKey={`move-${current.id}`}
                  items={items} info={info} selectedId={order.tableId} onPick={pick} />
              </div>
            ) : (
              <div className="grid h-full place-items-center"><Loader2 className="size-7 animate-spin text-violet-300" /></div>
            )
          ) : (
            <div className="grid h-full content-start gap-3 overflow-y-auto p-4 sm:grid-cols-3 lg:grid-cols-5">
              {s.tables.map(t => {
                const st = tableStatus(s, t), here = t.id === order.tableId
                const lockedBy = servedByOther(s, s.orders.find(o => o.status === "open" && o.tableId === t.id), me)
                return (
                  <button key={t.id} onClick={() => pick(t.id)} disabled={here || !!lockedBy}
                    className={`flex min-h-24 flex-col items-start justify-between rounded-2xl border-2 bg-white/[.04] p-4 text-left transition hover:bg-white/[.08] disabled:opacity-50 ${here ? "border-violet-400" : "border-white/10 hover:border-white/30"}`}>
                    <span className="flex w-full items-center justify-between"><b className="text-lg text-white">{t.name}</b><span className="text-xs text-violet-100/90">{t.seats} seats</span></span>
                    <span className="status-pill inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold" style={{ background: `${STATUS[st].color}30`, "--pill-soft": STATUS[st].soft, "--pill-ink": STATUS[st].color } as CSSProperties}>
                      <span className="size-2 rounded-full" style={{ background: STATUS[st].color }} />{here ? "Current table" : lockedBy ? `🔒 ${lockedBy}` : st === "Occupied" || st === "Bill requested" ? "Busy · merge" : STATUS[st].label}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/10 px-5 py-3 text-xs text-violet-100/90">
          {(["Available", "Occupied", "Reserved", "Bill requested"] as const).map(k => (
            <span key={k} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: STATUS[k].color }} />{STATUS[k].label}</span>
          ))}
          <span className="ml-auto">{mgr ? "Busy tables: the bills are merged." : "Busy tables can only be merged by a manager."}</span>
        </div>
      </div>
    </div>
  )
}
