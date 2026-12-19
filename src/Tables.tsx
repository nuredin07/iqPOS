import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react"
import { useNavigate } from "react-router-dom"
import { AlertTriangle, LayoutGrid, List, Loader2, Map as MapIcon, PencilRuler, Pencil, Plus, Trash2, X } from "lucide-react"
import { ApiError } from "./utils/api"
import {
  money, openOrderOf, reloadTables, servedByOther, staffName, tableStatus, total, useMe, useStore, type TableStatus,
} from "./store"
import { createSection, deleteSection, loadFloor, renameSection, type FloorData } from "./floor/api"
import Editor from "./floor/Editor"
import { LiveCanvas } from "./floor/Live"
import { minutesSince, useNow, useTableInfo } from "./floor/status"
import { sectionItems, STATUS, STATUS_ORDER, type Draft } from "./floor/model"

type Mode = "floor" | "list" | "design"
const FLOOR_MS = 30000
const SECTION_KEY = "floor-section"

export default function Tables() {
  const s = useStore(), me = useMe()!, owner = me.role === "owner", now = useNow()
  const [floor, setFloor] = useState<FloorData | null>(null)
  const [floorErr, setFloorErr] = useState<{ msg: string; migrate: boolean } | null>(null)
  const [sectionId, setSectionId] = useState(() => localStorage.getItem(SECTION_KEY) ?? "")
  const [mode, setMode] = useState<Mode>("floor")
  const [focus, setFocus] = useState<TableStatus | null>(null)
  const [dirty, setDirty] = useState(false)
  const [editing, setEditing] = useState<{ id: string | "new"; name: string } | null>(null)
  const [busyMsg, setBusyMsg] = useState("")

  const reloadFloor = useCallback(async () => {
    try {
      setFloor(await loadFloor())
      setFloorErr(null)
    } catch (e) {
      setFloorErr({ msg: e instanceof Error ? e.message : "Could not load the floor plan", migrate: e instanceof ApiError && e.status === 503 })
    }
  }, [])

  // Plan (sections/objects) changes rarely; statuses come from orders and refresh often.
  useEffect(() => {
    let live = true
    const load = () => loadFloor().then(
      d => { if (live) { setFloor(d); setFloorErr(null) } },
      e => { if (live) setFloorErr({ msg: e instanceof Error ? e.message : "Could not load the floor plan", migrate: e instanceof ApiError && e.status === 503 }) })
    void load()
    const t = window.setInterval(() => { if (mode !== "design") void load() }, FLOOR_MS)
    return () => { live = false; window.clearInterval(t) }
  }, [mode])
  // Order/table status polling for every screen lives in the app shell (App.tsx).

  const sections = useMemo(() => floor?.sections ?? [], [floor])
  const current = sections.find(x => x.id === sectionId) ?? sections[0]
  useEffect(() => { if (current) localStorage.setItem(SECTION_KEY, current.id) }, [current])

  const items = useMemo(() => (current && floor ? sectionItems(current.id, sections, s.tables, floor.objects) : []), [current, floor, sections, s.tables])
  const tablesHere = items.filter(i => i.kind === "table")
  const info = useTableInfo(focus)
  const busy = useMemo(() => new Set(s.orders.filter(o => o.status === "open" && o.tableId).map(o => o.tableId!)), [s.orders])
  const countsFor = (ids: Set<string>) => {
    const c = Object.fromEntries(STATUS_ORDER.map(k => [k, 0])) as Record<TableStatus, number>
    s.tables.forEach(t => { if (ids.has(t.id)) c[tableStatus(s, t)]++ })
    return c
  }
  const counts = countsFor(new Set(tablesHere.map(t => t.id)))
  const seatsTaken = tablesHere.filter(t => busy.has(t.id)).reduce((a, t) => a + (t.seats ?? 0), 0)
  const seatsAll = tablesHere.reduce((a, t) => a + (t.seats ?? 0), 0)

  const nav = useNavigate()
  const openTable = (id: string | null) => {
    const t = id ? s.tables.find(x => x.id === id) : undefined
    if (!t) return
    if (t.disabled) { setBusyMsg(`${t.name} is switched off. The owner can turn it back on in Design.`); return }
    if (servedByOther(s, openOrderOf(s, t.id), me)) return // another waiter's table
    nav(`/pos?table=${encodeURIComponent(t.id)}`)
  }

  const leaveEditor = () => !dirty || confirm("You have unsaved changes in the floor plan. Leave without saving?")
  const switchSection = (id: string) => {
    if (id === current?.id) return
    if (mode === "design" && !leaveEditor()) return
    setDirty(false); setSectionId(id)
  }
  const switchMode = (m: Mode) => {
    if (m === mode) return
    if (mode === "design" && !leaveEditor()) return
    setDirty(false); setMode(m)
  }

  const sectionAction = async (fn: () => Promise<unknown>) => {
    setBusyMsg("")
    try { await fn(); await reloadFloor(); await reloadTables() } catch (e) { setBusyMsg(e instanceof Error ? e.message : "Something went wrong") }
  }
  const commitSectionName = () => {
    if (!editing) return
    const name = editing.name.trim()
    const ed = editing
    setEditing(null)
    if (!name) return
    if (ed.id === "new") void sectionAction(async () => { const sec = await createSection(name); setSectionId(sec.id); setDirty(false) })
    else if (name !== sections.find(x => x.id === ed.id)?.name) void sectionAction(() => renameSection(ed.id, name))
  }

  const draft: Draft | null = current ? { items, section: { width: current.width, height: current.height, floor_color: current.floor_color } } : null
  const otherNames = s.tables.filter(t => !tablesHere.some(i => i.id === t.id)).map(t => t.name)
  const onSaved = useCallback(async () => { await Promise.all([reloadFloor(), reloadTables()]) }, [reloadFloor])
  const showList = mode === "list" || (!!floorErr && mode === "floor")

  const modeBtn = (m: Mode, label: string, Icon: typeof List) => (
    <button key={m} onClick={() => switchMode(m)}
      className={`flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${mode === m ? "bg-white text-stone-900 shadow-sm" : "text-stone-700 hover:text-stone-900"}`}>
      <Icon className="size-3.5" /><span className="hidden sm:inline">{label}</span>
    </button>
  )

  return (
    <div className="flex min-h-[560px] flex-1 flex-col overflow-hidden rounded-3xl border border-stone-900/10 bg-[#fbf8f3] text-stone-900 shadow-[0_20px_60px_-30px_rgba(41,28,18,.45)] md:min-h-0">
      {/* Header: sections + mode */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-stone-900/10 px-3 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {sections.map(sec => {
            const active = sec.id === current?.id
            const ids = new Set(sectionItems(sec.id, sections, s.tables, []).map(i => i.id))
            const open = [...ids].filter(id => busy.has(id)).length
            if (editing?.id === sec.id) return (
              <input key={sec.id} autoFocus value={editing.name} maxLength={80} onChange={e => setEditing({ ...editing, name: e.target.value })}
                onBlur={commitSectionName} onKeyDown={e => { if (e.key === "Enter") commitSectionName(); if (e.key === "Escape") setEditing(null) }}
                className="h-9 w-44 shrink-0 rounded-xl border border-amber-700/40 bg-white px-3 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-amber-600/20" />
            )
            return (
              <div key={sec.id} className={`group flex h-9 shrink-0 items-center rounded-xl transition ${active ? "bg-stone-900 text-white shadow-md shadow-stone-900/20" : "text-stone-600 hover:bg-stone-900/5"}`}>
                <button className="flex h-full items-center gap-2 pl-3.5 pr-3 text-sm font-semibold" onClick={() => switchSection(sec.id)}
                  onDoubleClick={() => owner && mode === "design" && setEditing({ id: sec.id, name: sec.name })}>
                  {sec.name}
                  {open > 0 && <span className={`rounded-full px-1.5 text-[10px] font-bold tabular-nums ${active ? "bg-white/20" : "bg-rose-100 text-rose-600"}`}>{open}</span>}
                </button>
                {owner && mode === "design" && active && (
                  <span className="flex items-center pr-1.5">
                    <button title="Rename section" className="grid size-6 place-items-center rounded-md text-white/70 hover:bg-white/10 hover:text-white" onClick={() => setEditing({ id: sec.id, name: sec.name })}><Pencil className="size-3" /></button>
                    {sections.length > 1 && (
                      <button title="Delete section" className="grid size-6 place-items-center rounded-md text-white/70 hover:bg-rose-500/80 hover:text-white"
                        onClick={() => confirm(`Delete “${sec.name}” with all its tables and objects? This can't be undone.`) && void sectionAction(async () => { await deleteSection(sec.id); setSectionId(""); setDirty(false) })}>
                        <Trash2 className="size-3" />
                      </button>
                    )}
                  </span>
                )}
              </div>
            )
          })}
          {owner && mode === "design" && (editing?.id === "new" ? (
            <input autoFocus placeholder="Section name" value={editing.name} maxLength={80} onChange={e => setEditing({ ...editing, name: e.target.value })}
              onBlur={commitSectionName} onKeyDown={e => { if (e.key === "Enter") commitSectionName(); if (e.key === "Escape") setEditing(null) }}
              className="h-9 w-44 shrink-0 rounded-xl border border-amber-700/40 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-amber-600/20" />
          ) : (
            <button className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-dashed border-stone-900/20 px-3 text-sm font-medium text-stone-700 hover:border-stone-900/40 hover:text-stone-900"
              onClick={() => { if (leaveEditor()) setEditing({ id: "new", name: "" }) }}><Plus className="size-4" />Section</button>
          ))}
          {!sections.length && !floorErr && <span className="flex items-center gap-2 px-2 text-sm text-stone-600"><Loader2 className="size-4 animate-spin" />Loading floor plan…</span>}
        </div>
        <div className="flex shrink-0 items-center gap-1 rounded-xl bg-stone-900/[.06] p-1">
          {modeBtn("floor", "Floor", MapIcon)}
          {modeBtn("list", "List", List)}
          {owner && !floorErr && modeBtn("design", "Design", PencilRuler)}
        </div>
      </div>

      {busyMsg && (
        <div className="flex items-center gap-2 border-b border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          <AlertTriangle className="size-4 shrink-0" /><span className="flex-1">{busyMsg}</span>
          <button onClick={() => setBusyMsg("")} aria-label="Dismiss"><X className="size-4" /></button>
        </div>
      )}
      {floorErr && mode !== "design" && (
        <div className="flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>{floorErr.migrate
            ? <>The floor plan needs a one-time database update{owner ? <> — run <code className="rounded bg-amber-100 px-1 font-mono text-xs">npm run db:migrate</code> on the server</> : ", ask the owner"}. Tables are shown as a list until then.</>
            : <>Couldn't load the floor plan ({floorErr.msg}). Showing the list instead.</>}</span>
        </div>
      )}

      {/* Legend */}
      {mode !== "design" && (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-stone-900/[.07] px-3 py-2 [scrollbar-width:none]">
          {STATUS_ORDER.filter(k => k !== "Disabled" || counts.Disabled).map(k => (
            <button key={k} onClick={() => setFocus(f => (f === k ? null : k))}
              className={`flex h-8 shrink-0 items-center gap-2 rounded-full border px-3 text-xs font-semibold transition ${focus === k ? "border-stone-900 bg-white shadow-sm" : focus ? "border-transparent opacity-50 hover:opacity-100" : "border-transparent hover:bg-white"}`}>
              <span className="size-2.5 rounded-full" style={{ background: STATUS[k].color }} />
              <span className="text-stone-700">{STATUS[k].label}</span>
              <span className="tabular-nums text-stone-600">{counts[k]}</span>
            </button>
          ))}
          <span className="ml-auto hidden shrink-0 pl-3 text-xs font-medium text-stone-700 md:block">
            {tablesHere.filter(t => busy.has(t.id)).length}/{tablesHere.length} tables in use · {seatsTaken}/{seatsAll} seats
          </span>
        </div>
      )}

      {/* Body */}
      <div className="relative flex min-h-0 flex-1">
        {mode === "design" && owner && current && draft ? (
          <Editor key={current.id} sectionId={current.id} sectionName={current.name} sections={sections} initial={draft}
            otherNames={otherNames} busy={busy} onSaved={onSaved} onDirty={setDirty} />
        ) : showList ? (
          <div className="min-w-0 flex-1 overflow-y-auto p-4">
            {(() => {
              const list = (floorErr ? s.tables : tablesHere.map(i => s.tables.find(t => t.id === i.id)!).filter(Boolean))
                .filter(t => !focus || tableStatus(s, t) === focus)
              if (!list.length) return <p className="py-16 text-center text-sm text-stone-700">{focus ? `No ${STATUS[focus].label.toLowerCase()} tables here.` : "No tables in this section yet."}</p>
              return (
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
                  {list.map(t => {
                    const st = tableStatus(s, t), o = openOrderOf(s, t.id), lockedBy = servedByOther(s, o, me)
                    return (
                      <div key={t.id} {...(lockedBy ? { "aria-disabled": true } : { role: "button", tabIndex: 0, onClick: () => openTable(t.id), onKeyDown: (e: KeyboardEvent) => e.key === "Enter" && openTable(t.id) })}
                        className={`space-y-2 rounded-2xl border bg-white p-4 shadow-sm transition border-stone-900/10 ${lockedBy ? "cursor-not-allowed opacity-50 grayscale" : "cursor-pointer hover:-translate-y-0.5 hover:shadow-md"}`}
                        style={{ borderLeft: `4px solid ${STATUS[st].color}` }}>
                        <div className="flex items-center justify-between"><b className="text-stone-900">{t.name}</b><span className="text-xs text-stone-700">{t.seats} seats</span></div>
                        <span className="inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold" style={{ background: STATUS[st].soft, color: STATUS[st].color }}>{STATUS[st].label}</span>
                        {o && <p className="text-sm text-stone-700"><span className="font-semibold text-stone-900">{money(total(o))}</span> · {minutesSince(o.createdAt, now)} min<br /><span className="text-stone-700">{lockedBy ? `🔒 Served by ${lockedBy}` : staffName(s, o.by)}</span></p>}
                      </div>
                    )
                  })}
                </div>
              )
            })()}
          </div>
        ) : current && draft ? (
          <div className="relative min-w-0 flex-1">
            <LiveCanvas section={draft.section} sectionKey={current.id} items={items} info={info} onPick={openTable} />
            {!tablesHere.length && (
              <div className="pointer-events-none absolute inset-0 grid place-items-center p-6">
                <div className="max-w-xs rounded-3xl border border-stone-900/10 bg-white/90 p-6 text-center shadow-xl backdrop-blur">
                  <LayoutGrid className="mx-auto mb-2 size-7 text-stone-600" />
                  <p className="font-bold text-stone-900">No tables in {current.name}</p>
                  <p className="mt-1 text-sm text-stone-700">{owner ? "Open Design to add tables and arrange the room." : "The owner hasn't placed any tables here yet."}</p>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="grid flex-1 place-items-center"><Loader2 className="size-6 animate-spin text-stone-600" /></div>
        )}

      </div>
    </div>
  )
}
