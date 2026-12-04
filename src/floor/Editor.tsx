// Floor plan designer (owner only). Edits a local draft of one section with undo/redo,
// then saves the whole section to MySQL in one transaction.
import { useEffect, useMemo, useReducer, useRef, useState, type PointerEvent as RPointerEvent } from "react"
import {
  Check, Download, Eye, EyeOff, FileImage, FileText, Grid3x3, Hand, History, Loader2, Magnet, Maximize2, Minimize2,
  MousePointer2, PanelLeft, PanelRight, Redo2, RotateCcw, Save, Undo2,
} from "lucide-react"
import { saveLayout } from "./api"
import { exportPdf, exportPng } from "./exporter"
import { Inspector, type InspectorActions } from "./Inspector"
import { LiveCanvas, ZoomControls } from "./Live"
import { useTableInfo } from "./status"
import {
  bounds, byZ, CHAIR_D, CHAIR_GAP, GRID, isRoundish, keepsRatio, makeItem, nextTableName, norm, PRESETS, rot, snap, union, uid,
  type Box, type Draft, type Item, type Preset, type Section,
} from "./model"
import { DRAG_TYPE, Palette } from "./Palette"
import { FloorBase, FloorDefs, ItemShape } from "./Shapes"
import { useViewport } from "./useViewport"
import { Versions } from "./Versions"

/* ---------- History ---------- */

type H = { past: Draft[]; present: Draft; future: Draft[] }
type A = { t: "commit" | "replace" | "reset"; d: Draft } | { t: "checkpoint"; before: Draft } | { t: "undo" } | { t: "redo" }
const LIMIT = 100

function history(h: H, a: A): H {
  switch (a.t) {
    case "commit": return a.d === h.present ? h : { past: [...h.past.slice(-LIMIT), h.present], present: a.d, future: [] }
    case "replace": return { ...h, present: a.d }
    case "reset": return { past: [], present: a.d, future: [] }
    case "checkpoint": return { past: [...h.past.slice(-LIMIT), a.before], present: h.present, future: [] }
    case "undo": return h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h
    case "redo": return h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h
  }
}

/* ---------- Pointer gestures ---------- */

type P = { x: number; y: number }
type Drag =
  | { mode: "pan" }
  | { mode: "move"; id: string; p0: P; starts: Map<string, P>; before: Draft; moved: boolean; collapse: boolean }
  | { mode: "resize"; handle: string; start: Item; before: Draft }
  | { mode: "rotate"; start: Item; before: Draft }
  | { mode: "marquee"; p0: P; base: string[] }

const ACCENT = "#c2410c"
const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const
const HANDLE_ANGLE: Record<string, number> = { e: 0, se: 45, s: 90, sw: 135, w: 180, nw: 225, n: 270, ne: 315 }
const CURSORS = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"]
const handleCursor = (h: string, rotation: number) => CURSORS[Math.floor((((HANDLE_ANGLE[h] + rotation + 22.5) % 180) + 180) % 180 / 45) % 4]

/** Snaps a moving box to the edges/centres of other boxes. Returns the correction and the guide lines to draw. */
function alignTo(box: Box, others: Box[], tol: number) {
  const xs = [box.minX, (box.minX + box.maxX) / 2, box.maxX], ys = [box.minY, (box.minY + box.maxY) / 2, box.maxY]
  let bx: { d: number; at: number } | null = null, by: { d: number; at: number } | null = null
  for (const o of others) {
    for (const ox of [o.minX, (o.minX + o.maxX) / 2, o.maxX]) for (const x of xs) {
      const d = ox - x
      if (Math.abs(d) <= tol && (!bx || Math.abs(d) < Math.abs(bx.d))) bx = { d, at: ox }
    }
    for (const oy of [o.minY, (o.minY + o.maxY) / 2, o.maxY]) for (const y of ys) {
      const d = oy - y
      if (Math.abs(d) <= tol && (!by || Math.abs(d) < Math.abs(by.d))) by = { d, at: oy }
    }
  }
  return { dx: bx?.d ?? 0, dy: by?.d ?? 0, gx: bx ? [bx.at] : [], gy: by ? [by.at] : [] }
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))

/* ---------- Toolbar bits ---------- */

const tb = "grid size-9 place-items-center rounded-xl text-stone-600 transition hover:bg-stone-900/[.06] hover:text-stone-900 active:scale-95 disabled:pointer-events-none disabled:opacity-30"
const tbOn = "grid size-9 place-items-center rounded-xl bg-stone-900 text-white shadow-sm transition active:scale-95"
const Sep = () => <span className="mx-1 hidden h-6 w-px shrink-0 bg-stone-900/10 sm:block" />

export type EditorProps = {
  sectionId: string
  sectionName: string
  sections: Section[]
  initial: Draft
  /** Table names in other sections, for automatic numbering. */
  otherNames: string[]
  /** Tables with an open order: they can't be deleted. */
  busy: Set<string>
  onSaved: () => Promise<void>
  onDirty: (dirty: boolean) => void
}

export default function Editor({ sectionId, sectionName, sections, initial, otherNames, busy, onSaved, onDirty }: EditorProps) {
  const [h, dispatch] = useReducer(history, initial, d => ({ past: [], present: d, future: [] }))
  const doc = h.present
  const [baseline, setBaseline] = useState(() => JSON.stringify(initial))
  const docJson = useMemo(() => JSON.stringify(doc), [doc])
  const dirty = docJson !== baseline

  const [sel, setSel] = useState<string[]>([])
  const [grid, setGrid] = useState(true), [snapOn, setSnapOn] = useState(true), [preview, setPreview] = useState(false)
  const [hand, setHand] = useState(false), [space, setSpace] = useState(false), [panning, setPanning] = useState(false)
  const [guides, setGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] })
  const [marquee, setMarquee] = useState<Box | null>(null)
  const [toast, setToast] = useState<{ msg: string; bad?: boolean; id: number } | null>(null)
  const [saving, setSaving] = useState(false), [versions, setVersions] = useState(false), [exportMenu, setExportMenu] = useState(false)
  const [panels, setPanels] = useState(() => ({ left: window.innerWidth >= 1100, right: window.innerWidth >= 1280 }))
  const [full, setFull] = useState(false)

  const root = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null)
  const vp = useViewport(svg, doc.section.width, doc.section.height, sectionId)
  const drag = useRef<Drag | null>(null)
  const clip = useRef<Item[]>([]), pasteN = useRef(0), addN = useRef(0)
  const info = useTableInfo(null)

  const visible = useMemo(() => doc.items.filter(i => i.kind !== "table" || (i.sectionId ?? sectionId) === sectionId), [doc.items, sectionId])
  const selected = visible.filter(i => sel.includes(i.id))
  const tableNames = () => [...otherNames, ...doc.items.filter(i => i.kind === "table").map(i => i.name ?? "")]

  const flash = (msg: string, bad = false) => setToast({ msg, bad, id: Date.now() })
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), toast.bad ? 6000 : 3000)
    return () => window.clearTimeout(t)
  }, [toast])

  useEffect(() => { onDirty(dirty) }, [dirty, onDirty])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === root.current)
    document.addEventListener("fullscreenchange", on)
    return () => document.removeEventListener("fullscreenchange", on)
  }, [])

  /* ----- Mutations ----- */
  const setItems = (items: Item[], how: "commit" | "replace" = "commit") => dispatch({ t: how, d: { ...doc, items } })
  const update = (ids: string[], patch: (it: Item) => Partial<Item>) =>
    setItems(doc.items.map(i => (ids.includes(i.id) ? { ...i, ...patch(i) } : i)))

  const viewCenter = (): P => {
    const r = svg.current!.getBoundingClientRect()
    return vp.toWorld(r.left + r.width / 2, r.top + r.height / 2)
  }
  const place = (p: Preset, at?: P) => {
    let c = at
    if (!c) {
      const k = addN.current++ % 6
      const m = viewCenter()
      c = { x: m.x + k * 30, y: m.y + k * 30 }
    }
    const it = makeItem(p, snapOn ? snap(c.x, GRID / 2) : c.x, snapOn ? snap(c.y, GRID / 2) : c.y, tableNames())
    if (it.kind === "table") it.sectionId = sectionId
    setItems([...doc.items, it])
    setSel([it.id])
    if (preview) setPreview(false)
  }

  const paste = (src: Item[]) => {
    if (!src.length) return
    pasteN.current += 1
    const off = GRID * 2 * pasteN.current, names = tableNames()
    const fresh = src.map(i => {
      const n: Item = { ...i, id: uid(), x: i.x + off, y: i.y + off, locked: false }
      if (n.kind === "table") { n.name = nextTableName(names); names.push(n.name); n.sectionId = sectionId }
      return n
    })
    setItems([...doc.items, ...fresh])
    setSel(fresh.map(f => f.id))
  }
  const copy = () => {
    if (!selected.length) return
    clip.current = selected.map(i => ({ ...i }))
    pasteN.current = 0
    flash(`Copied ${selected.length} item${selected.length > 1 ? "s" : ""}`)
  }
  const duplicate = () => {
    const src = selected.map(i => ({ ...i }))
    pasteN.current = 0
    paste(src)
  }
  const remove = () => {
    if (!selected.length) return
    const blocked = selected.filter(i => i.kind === "table" && busy.has(i.id))
    const ids = selected.filter(i => !blocked.includes(i)).map(i => i.id)
    if (blocked.length) flash(`${blocked.map(b => b.name).join(", ")} ${blocked.length > 1 ? "have" : "has"} an open order. Close or move it before removing the table.`, true)
    if (!ids.length) return
    setItems(doc.items.filter(i => !ids.includes(i.id)))
    setSel(s => s.filter(id => !ids.includes(id)))
  }
  const toggleLock = () => {
    const lock = selected.some(i => !i.locked)
    update(selected.map(i => i.id), () => ({ locked: lock }))
  }
  const restack = (front: boolean) => {
    const zs = doc.items.map(i => i.z)
    const base = front ? Math.max(...zs) + 1 : Math.min(...zs) - selected.length
    const order = [...selected].sort(byZ).map(i => i.id)
    update(order, it => ({ z: base + order.indexOf(it.id) }))
  }
  const align: InspectorActions["align"] = how => {
    const boxes = new Map(selected.map(i => [i.id, bounds(i, false)]))
    const U = union([...boxes.values()])!
    update(selected.filter(i => !i.locked).map(i => i.id), it => {
      const b = boxes.get(it.id)!
      switch (how) {
        case "left": return { x: it.x + U.minX - b.minX }
        case "right": return { x: it.x + U.maxX - b.maxX }
        case "hcenter": return { x: it.x + (U.minX + U.maxX) / 2 - (b.minX + b.maxX) / 2 }
        case "top": return { y: it.y + U.minY - b.minY }
        case "bottom": return { y: it.y + U.maxY - b.maxY }
        case "vcenter": return { y: it.y + (U.minY + U.maxY) / 2 - (b.minY + b.maxY) / 2 }
      }
    })
  }
  const distribute = (axis: "x" | "y") => {
    const list = [...selected].sort((a, b) => a[axis] - b[axis])
    if (list.length < 3) return
    const first = list[0][axis], step = (list[list.length - 1][axis] - first) / (list.length - 1)
    const pos = new Map(list.map((i, n) => [i.id, first + step * n]))
    update(list.filter(i => !i.locked).map(i => i.id), it => ({ [axis]: pos.get(it.id)! }))
  }
  const renumber = () => {
    const target = (selected.some(i => i.kind === "table") ? selected : visible).filter(i => i.kind === "table")
    if (!target.length) return
    const ids = new Set(target.map(t => t.id))
    const others = [...otherNames, ...doc.items.filter(i => i.kind === "table" && !ids.has(i.id)).map(i => i.name ?? "")]
    const start = Number(nextTableName(others).replace(/\D/g, ""))
    const order = [...target].sort((a, b) => Math.round(a.y / 120) - Math.round(b.y / 120) || a.x - b.x).map(t => t.id)
    update(order, it => ({ name: `Table ${start + order.indexOf(it.id)}` }))
    flash(`Renumbered ${order.length} table${order.length > 1 ? "s" : ""} from ${start}`)
  }
  const nudge = (dx: number, dy: number) => {
    const ids = selected.filter(i => !i.locked).map(i => i.id)
    if (ids.length) update(ids, it => ({ x: it.x + dx, y: it.y + dy }))
  }

  const actions: InspectorActions = {
    update, duplicate, remove, toggleLock, front: () => restack(true), back: () => restack(false), align, distribute, renumber,
    updateSection: patch => dispatch({ t: "commit", d: { ...doc, section: { ...doc.section, ...patch } } }),
  }

  /* ----- Save ----- */
  const save = async () => {
    if (saving) return
    setSaving(true)
    try {
      await saveLayout(sectionId, doc)
      // Tables moved to another section now live there; drop them from this draft.
      const kept: Draft = { ...doc, items: doc.items.filter(i => i.kind !== "table" || (i.sectionId ?? sectionId) === sectionId) }
      dispatch({ t: "replace", d: kept })
      setBaseline(JSON.stringify(kept))
      setSel(s => s.filter(id => kept.items.some(i => i.id === id)))
      flash("Floor plan saved")
      await onSaved()
    } catch (e) {
      flash(e instanceof Error ? e.message : "Could not save the floor plan", true)
    } finally {
      setSaving(false)
    }
  }
  const discard = () => {
    if (!dirty || !confirm("Discard all unsaved changes to this section?")) return
    dispatch({ t: "reset", d: JSON.parse(baseline) as Draft })
    setSel([])
  }
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else root.current?.requestFullscreen().catch(() => flash("Full screen is not available here", true))
  }
  const doExport = async (kind: "png" | "pdf") => {
    setExportMenu(false)
    const el = svg.current
    if (!el) return flash("Leave preview mode to export", true)
    setSel([])
    try { await (kind === "png" ? exportPng : exportPdf)(el, doc.section, sectionName) } catch (e) { flash(e instanceof Error ? e.message : "Export failed", true) }
  }

  /* ----- Keyboard ----- */
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isTyping(e.target) || versions) return
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase()
      if (k === " ") { if (!space) setSpace(true); e.preventDefault(); return }
      if (mod && k === "z") { e.preventDefault(); dispatch({ t: e.shiftKey ? "redo" : "undo" }); return }
      if (mod && k === "y") { e.preventDefault(); dispatch({ t: "redo" }); return }
      if (mod && k === "s") { e.preventDefault(); void save(); return }
      if (preview) { if (k === "escape" || k === "p") setPreview(false); return }
      if (mod && k === "c") { copy(); return }
      if (mod && k === "x") { copy(); remove(); return }
      if (mod && k === "v") { e.preventDefault(); paste(clip.current); return }
      if (mod && k === "d") { e.preventDefault(); duplicate(); return }
      if (mod && k === "a") { e.preventDefault(); setSel(visible.map(i => i.id)); return }
      if (mod) return
      if (k === "delete" || k === "backspace") { e.preventDefault(); remove(); return }
      if (k === "escape") { setSel([]); return }
      const step = e.shiftKey ? GRID : 1
      if (k === "arrowleft") { e.preventDefault(); nudge(-step, 0) }
      else if (k === "arrowright") { e.preventDefault(); nudge(step, 0) }
      else if (k === "arrowup") { e.preventDefault(); nudge(0, -step) }
      else if (k === "arrowdown") { e.preventDefault(); nudge(0, step) }
      else if (k === "r" && selected.length) update(selected.filter(i => !i.locked).map(i => i.id), it => ({ rotation: norm(it.rotation + (e.shiftKey ? -15 : 15)) }))
      else if (k === "l" && selected.length) toggleLock()
      else if (k === "p") { setSel([]); setPreview(true) }
      else if (k === "g") setGrid(g => !g)
      else if (k === "h") setHand(x => !x)
      else if (k === "v") setHand(false)
      else if (k === "+" || k === "=") vp.zoomAt(1.2)
      else if (k === "-") vp.zoomAt(1 / 1.2)
      else if (k === "0") vp.fit()
    }
    const up = (e: KeyboardEvent) => { if (e.key === " ") setSpace(false) }
    window.addEventListener("keydown", down)
    window.addEventListener("keyup", up)
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up) }
  })

  /* ----- Pointer ----- */
  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (vp.trackDown(e)) { drag.current = null; setMarquee(null); return }
    if (e.button === 2) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const t = e.target as Element
    const handle = t.closest("[data-handle]")?.getAttribute("data-handle")
    const id = t.closest("[data-id]")?.getAttribute("data-id") ?? null
    const p = vp.toWorld(e.clientX, e.clientY)

    if (e.button === 1 || space || hand) { vp.startPan(e); drag.current = { mode: "pan" }; setPanning(true); return }

    if (handle && selected.length === 1 && !selected[0].locked) {
      drag.current = handle === "rot" ? { mode: "rotate", start: selected[0], before: doc } : { mode: "resize", handle, start: selected[0], before: doc }
      return
    }
    if (id) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) { setSel(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id])); drag.current = null; return }
      const already = sel.includes(id)
      const next = already ? sel : [id]
      if (!already) setSel(next)
      const starts = new Map(doc.items.filter(i => next.includes(i.id) && !i.locked).map(i => [i.id, { x: i.x, y: i.y }]))
      drag.current = { mode: "move", id, p0: p, starts, before: doc, moved: false, collapse: already && sel.length > 1 }
      return
    }
    if (e.pointerType === "touch") { vp.startPan(e); drag.current = { mode: "pan" }; setSel([]); return }
    drag.current = { mode: "marquee", p0: p, base: e.shiftKey ? sel : [] }
    if (!e.shiftKey) setSel([])
  }

  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    if (vp.trackMove(e)) return
    const d = drag.current
    if (!d || d.mode === "pan") return
    const p = vp.toWorld(e.clientX, e.clientY), free = e.altKey, k = vp.view.k

    if (d.mode === "marquee") {
      const box = { minX: Math.min(d.p0.x, p.x), minY: Math.min(d.p0.y, p.y), maxX: Math.max(d.p0.x, p.x), maxY: Math.max(d.p0.y, p.y) }
      setMarquee(box)
      const hit = visible.filter(i => { const b = bounds(i, false); return b.maxX >= box.minX && b.minX <= box.maxX && b.maxY >= box.minY && b.minY <= box.maxY }).map(i => i.id)
      setSel([...new Set([...d.base, ...hit])])
      return
    }

    if (d.mode === "move") {
      let dx = p.x - d.p0.x, dy = p.y - d.p0.y
      if (!d.moved && Math.hypot(dx, dy) * k < 3) return
      d.moved = true
      const lead = doc.items.find(i => i.id === d.id)
      const s0 = d.starts.get(d.id)
      if (!lead || !s0 || !d.starts.size) return
      let box = bounds({ ...lead, x: s0.x + dx, y: s0.y + dy }, false)
      if (snapOn && !free) {
        const sx = snap(box.minX, GRID) - box.minX, sy = snap(box.minY, GRID) - box.minY
        dx += sx; dy += sy
        box = { minX: box.minX + sx, maxX: box.maxX + sx, minY: box.minY + sy, maxY: box.maxY + sy }
      }
      let g = { gx: [] as number[], gy: [] as number[] }
      if (!free) {
        const others = visible.filter(i => !d.starts.has(i.id)).map(i => bounds(i, false))
        others.push({ minX: 0, minY: 0, maxX: doc.section.width, maxY: doc.section.height })
        const a = alignTo(box, others, 6 / k)
        dx += a.dx; dy += a.dy
        g = a
      }
      setGuides({ x: g.gx, y: g.gy })
      setItems(doc.items.map(i => { const s = d.starts.get(i.id); return s ? { ...i, x: s.x + dx, y: s.y + dy } : i }), "replace")
      return
    }

    const s = d.start
    if (d.mode === "rotate") {
      let a = (Math.atan2(p.y - s.y, p.x - s.x) * 180) / Math.PI + 90
      if (!free) a = snap(a, 15)
      setItems(doc.items.map(i => (i.id === s.id ? { ...i, rotation: norm(a) } : i)), "replace")
      return
    }

    // Resize in the item's own (unrotated) frame, keeping the opposite edge in place.
    const loc = rot(p.x - s.x, p.y - s.y, -s.rotation), hd = d.handle
    let l = -s.w / 2, r = s.w / 2, t = -s.h / 2, b = s.h / 2
    if (hd.includes("e")) r = loc.x
    if (hd.includes("w")) l = loc.x
    if (hd.includes("s")) b = loc.y
    if (hd.includes("n")) t = loc.y
    const min = s.kind === "table" ? 30 : 4
    let w = Math.max(min, r - l), hh = Math.max(min, b - t)
    if (snapOn && !free) { w = Math.max(min, snap(w, GRID / 2)); hh = Math.max(min, snap(hh, GRID / 2)) }
    if (keepsRatio(s) || (isRoundish(s) && hd.length === 2)) { const m = Math.max(w, hh); w = m; hh = m }
    if (hd.includes("e")) r = l + w; else if (hd.includes("w")) l = r - w; else { l = -w / 2; r = w / 2 }
    if (hd.includes("s")) b = t + hh; else if (hd.includes("n")) t = b - hh; else { t = -hh / 2; b = hh / 2 }
    const c = rot((l + r) / 2, (t + b) / 2, s.rotation)
    setItems(doc.items.map(i => (i.id === s.id ? { ...i, w, h: hh, x: s.x + c.x, y: s.y + c.y } : i)), "replace")
  }

  const onUp = (e: RPointerEvent<SVGSVGElement>) => {
    vp.trackUp(e)
    const d = drag.current
    drag.current = null
    setPanning(false)
    setGuides({ x: [], y: [] })
    setMarquee(null)
    if (!d) return
    if (d.mode === "move" && !d.moved) { if (d.collapse) setSel([d.id]); return }
    if ((d.mode === "move" || d.mode === "resize" || d.mode === "rotate") && d.before !== doc) dispatch({ t: "checkpoint", before: d.before })
  }

  /* ----- Render ----- */
  const k = vp.view.k
  const one = selected.length === 1 ? selected[0] : null
  const groupBox = selected.length > 1 ? union(selected.map(i => bounds(i))) : null
  const cursor = panning ? "grabbing" : space || hand ? "grab" : "default"
  const W = doc.section.width, Hh = doc.section.height

  const canvas = (
    <svg ref={svg} className="size-full touch-none select-none" style={{ cursor }}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onContextMenu={e => e.preventDefault()}
      onDragOver={e => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy" } }}
      onDrop={e => {
        const p = PRESETS.find(x => x.key === e.dataTransfer.getData(DRAG_TYPE))
        if (!p) return
        e.preventDefault()
        place(p, vp.toWorld(e.clientX, e.clientY))
      }}>
      <FloorDefs />
      <g data-world transform={`translate(${vp.view.x} ${vp.view.y}) scale(${k})`}>
        <FloorBase section={doc.section} grid={grid} />
        {[...visible].sort(byZ).map(it => {
          const hw = Math.max(it.w, 18 / k) / 2, hh = Math.max(it.h, 18 / k) / 2
          return (
            <g key={it.id} data-id={it.id} style={{ cursor: space || hand ? undefined : it.locked ? "pointer" : "move" }}>
              <ItemShape it={it} floor={doc.section.floor_color} />
              <rect data-ui transform={`translate(${it.x} ${it.y}) rotate(${it.rotation})`} x={-hw} y={-hh} width={hw * 2} height={hh * 2} fill="transparent" />
            </g>
          )
        })}

        <g data-ui pointerEvents="none">
          {guides.x.map((x, i) => <line key={`gx${i}`} x1={x} y1={-40} x2={x} y2={Hh + 40} stroke="#db2777" strokeWidth={1.25 / k} />)}
          {guides.y.map((y, i) => <line key={`gy${i}`} x1={-40} y1={y} x2={W + 40} y2={y} stroke="#db2777" strokeWidth={1.25 / k} />)}
          {selected.map(it => (
            <rect key={it.id} transform={`translate(${it.x} ${it.y}) rotate(${it.rotation})`} x={-it.w / 2 - 3 / k} y={-it.h / 2 - 3 / k}
              width={it.w + 6 / k} height={it.h + 6 / k} rx={4 / k} fill="none" stroke={it.locked ? "#78716c" : ACCENT} strokeWidth={2 / k}
              strokeDasharray={it.locked ? `${5 / k} ${4 / k}` : undefined} />
          ))}
          {groupBox && <rect x={groupBox.minX - 8 / k} y={groupBox.minY - 8 / k} width={groupBox.maxX - groupBox.minX + 16 / k} height={groupBox.maxY - groupBox.minY + 16 / k}
            fill="none" stroke={ACCENT} strokeOpacity={0.6} strokeWidth={1.25 / k} strokeDasharray={`${6 / k} ${5 / k}`} rx={8 / k} />}
          {marquee && <rect x={marquee.minX} y={marquee.minY} width={marquee.maxX - marquee.minX} height={marquee.maxY - marquee.minY}
            fill={ACCENT} fillOpacity={0.07} stroke={ACCENT} strokeWidth={1 / k} strokeDasharray={`${4 / k} ${3 / k}`} />}
        </g>

        {one && !one.locked && (() => {
          const s = 10 / k, chairPad = one.kind === "table" ? CHAIR_GAP + CHAIR_D : 0
          const list = HANDLES.filter(hd => {
            if (keepsRatio(one)) return hd.length === 2
            if ((hd === "n" || hd === "s") && one.w * k < 28) return false
            if ((hd === "e" || hd === "w") && one.h * k < 28) return false
            if (hd.length === 2 && Math.min(one.w, one.h) * k < 24) return false
            return true
          })
          const pos = (hd: string) => ({ x: hd.includes("e") ? one.w / 2 : hd.includes("w") ? -one.w / 2 : 0, y: hd.includes("s") ? one.h / 2 : hd.includes("n") ? -one.h / 2 : 0 })
          const ry = -one.h / 2 - chairPad - 26 / k
          return (
            <g data-ui transform={`translate(${one.x} ${one.y}) rotate(${one.rotation})`}>
              <line x1={0} y1={-one.h / 2} x2={0} y2={ry} stroke={ACCENT} strokeWidth={1.5 / k} />
              <g data-handle="rot" style={{ cursor: "grab" }}>
                <circle cy={ry} r={11 / k} fill="transparent" />
                <circle cy={ry} r={6.5 / k} fill="#fff" stroke={ACCENT} strokeWidth={2 / k} />
              </g>
              {list.map(hd => {
                const q = pos(hd)
                return <rect key={hd} data-handle={hd} x={q.x - s / 2} y={q.y - s / 2} width={s} height={s} rx={2.5 / k}
                  fill="#fff" stroke={ACCENT} strokeWidth={2 / k} style={{ cursor: handleCursor(hd, one.rotation) }} />
              })}
            </g>
          )
        })()}
      </g>
    </svg>
  )

  return (
    <div ref={root} className="relative flex size-full flex-col overflow-hidden bg-[#f6f1ea]">
      {/* Toolbar */}
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-stone-900/10 bg-white/80 px-2 py-1.5 backdrop-blur [scrollbar-width:none]">
        <button className={panels.left ? tbOn : tb} title="Items" onClick={() => setPanels(x => ({ ...x, left: !x.left }))} disabled={preview}><PanelLeft className="size-4" /></button>
        <Sep />
        <button className={tb} title="Undo (Ctrl+Z)" disabled={!h.past.length} onClick={() => dispatch({ t: "undo" })}><Undo2 className="size-4" /></button>
        <button className={tb} title="Redo (Ctrl+Y)" disabled={!h.future.length} onClick={() => dispatch({ t: "redo" })}><Redo2 className="size-4" /></button>
        <Sep />
        <button className={!hand ? tbOn : tb} title="Select (V)" onClick={() => setHand(false)} disabled={preview}><MousePointer2 className="size-4" /></button>
        <button className={hand ? tbOn : tb} title="Pan (H, or hold Space)" onClick={() => setHand(true)} disabled={preview}><Hand className="size-4" /></button>
        <Sep />
        <button className={grid ? tbOn : tb} title="Grid (G)" onClick={() => setGrid(g => !g)}><Grid3x3 className="size-4" /></button>
        <button className={snapOn ? tbOn : tb} title="Snap to grid (hold Alt to skip)" onClick={() => setSnapOn(s => !s)}><Magnet className="size-4" /></button>
        <button className={preview ? tbOn : tb} title="Preview with live status (P)" onClick={() => { setSel([]); setPreview(p => !p) }}>{preview ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button>
        <button className={tb} title="Full screen" onClick={toggleFull}>{full ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}</button>
        <div className="relative">
          <button className={exportMenu ? tbOn : tb} title="Export" onClick={() => setExportMenu(m => !m)}><Download className="size-4" /></button>
          {exportMenu && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setExportMenu(false)} />
              <div className="pop fixed z-40 mt-1 w-44 overflow-hidden rounded-2xl border border-stone-900/10 bg-white p-1 shadow-xl">
                <button className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm text-stone-700 hover:bg-stone-100" onClick={() => doExport("png")}><FileImage className="size-4" />Image (PNG)</button>
                <button className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm text-stone-700 hover:bg-stone-100" onClick={() => doExport("pdf")}><FileText className="size-4" />PDF (print)</button>
              </div>
            </>
          )}
        </div>
        <button className={tb} title="Saved versions" onClick={() => setVersions(true)}><History className="size-4" /></button>

        <div className="ml-auto flex shrink-0 items-center gap-2 pl-2">
          <span className={`hidden items-center gap-1.5 text-xs font-medium md:inline-flex ${dirty ? "text-amber-700" : "text-stone-600"}`}>
            <span className={`size-1.5 rounded-full ${dirty ? "bg-amber-600" : "bg-stone-300"}`} />{dirty ? "Unsaved changes" : "All changes saved"}
          </span>
          <button className={tb} title="Discard changes" disabled={!dirty || saving} onClick={discard}><RotateCcw className="size-4" /></button>
          <button onClick={() => void save()} disabled={!dirty || saving} title="Save (Ctrl+S)"
            className="flex h-9 items-center gap-2 rounded-xl bg-stone-900 px-4 text-sm font-semibold text-white shadow-md shadow-stone-900/20 transition hover:bg-stone-800 active:scale-95 disabled:bg-stone-900/30 disabled:shadow-none">
            {saving ? <Loader2 className="size-4 animate-spin" /> : dirty ? <Save className="size-4" /> : <Check className="size-4" />}{saving ? "Saving" : dirty ? "Save" : "Saved"}
          </button>
          <Sep />
          <button className={panels.right ? tbOn : tb} title="Properties" onClick={() => setPanels(x => ({ ...x, right: !x.right }))} disabled={preview}><PanelRight className="size-4" /></button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1">
        {panels.left && !preview && (
          <aside className="absolute inset-y-0 left-0 z-20 w-60 border-r border-stone-900/10 bg-[#fbf8f3]/95 shadow-xl backdrop-blur lg:static lg:shadow-none">
            <Palette onAdd={p => { place(p); if (window.innerWidth < 1024) setPanels(x => ({ ...x, left: false })) }} />
          </aside>
        )}

        <div className="relative min-w-0 flex-1">
          {preview
            ? <LiveCanvas section={doc.section} sectionKey={`${sectionId}-preview`} items={visible} info={info} />
            : (
              <>
                {canvas}
                <div className="pointer-events-none absolute bottom-4 right-4 [&>*]:pointer-events-auto">
                  <ZoomControls k={k} onIn={() => vp.zoomAt(1.2)} onOut={() => vp.zoomAt(1 / 1.2)} onFit={vp.fit} />
                </div>
                {!visible.length && (
                  <div className="pointer-events-none absolute inset-0 grid place-items-center p-6">
                    <div className="max-w-sm rounded-3xl border border-stone-900/10 bg-white/90 p-6 text-center shadow-xl backdrop-blur">
                      <p className="text-lg font-bold text-stone-900">Start your floor plan</p>
                      <p className="mt-1 text-sm text-stone-700">Drag tables, walls and the bar from the left panel onto the floor, or tap an item to drop it in the middle.</p>
                    </div>
                  </div>
                )}
              </>
            )}
          {preview && <div className="pointer-events-none absolute left-1/2 top-4 -translate-x-1/2 rounded-full bg-stone-900 px-4 py-1.5 text-xs font-semibold text-white shadow-lg">Preview · what your staff will see · press P to edit</div>}
          {toast && (
            <div key={toast.id} role="status" className={`pop absolute left-1/2 top-4 z-30 max-w-[90%] -translate-x-1/2 rounded-2xl px-4 py-2.5 text-sm font-medium shadow-xl ${toast.bad ? "bg-rose-600 text-white" : "bg-stone-900 text-white"}`}>{toast.msg}</div>
          )}
        </div>

        {panels.right && !preview && (
          <aside className="absolute inset-y-0 right-0 z-20 w-72 overflow-y-auto border-l border-stone-900/10 bg-[#fbf8f3]/95 shadow-xl backdrop-blur xl:static xl:shadow-none">
            <Inspector selected={selected} all={visible} section={doc.section} sectionId={sectionId} sections={sections} info={info} busy={busy} actions={actions} />
          </aside>
        )}
      </div>

      {versions && (
        <Versions sectionId={sectionId} sectionName={sectionName} draft={doc} onClose={() => setVersions(false)}
          onRestore={(d, name) => {
            dispatch({ t: "commit", d: { section: d.section ?? doc.section, items: d.items.map(i => (i.kind === "table" ? { ...i, sectionId } : i)) } })
            setSel([])
            setVersions(false)
            flash(`Restored “${name}”. Press Save to keep it.`)
          }} />
      )}
    </div>
  )
}
