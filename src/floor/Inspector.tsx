// Right-hand properties panel of the floor plan designer.
import { useState, type ReactNode } from "react"
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical,
  ArrowDownToLine, ArrowUpToLine, Circle, Copy, Hash, Lock, Minus, Plus, RectangleHorizontal, RotateCw, Square, Trash2, Unlock,
  StretchHorizontal, StretchVertical,
} from "lucide-react"
import type { Chairs, TableShape } from "../store"
import { autoSides, chairTotal, PRESETS, STATUS, type Item, type Section, type SectionLook } from "./model"
import type { TableInfo } from "./Shapes"

export const field = "h-9 w-full rounded-xl border border-stone-900/10 bg-white px-3 text-sm text-stone-900 shadow-sm shadow-stone-900/[.03] transition placeholder:text-stone-600 focus:border-amber-700/50 focus:outline-none focus:ring-2 focus:ring-amber-600/20 disabled:bg-stone-50 disabled:text-stone-600"
const lbl = "mb-1 block text-[11px] font-semibold uppercase tracking-wider text-stone-700"
const iconBtn = "grid size-9 place-items-center rounded-xl border border-stone-900/10 bg-white text-stone-700 shadow-sm shadow-stone-900/[.03] transition hover:bg-stone-50 active:scale-95 disabled:opacity-40"

/** Number input that commits on blur/Enter (one undo step per edit, not per keystroke). */
export function NumberField({ value, onCommit, min, max, step = 1, suffix, disabled, label }: {
  value: number; onCommit: (v: number) => void; min?: number; max?: number; step?: number; suffix?: string; disabled?: boolean; label?: string
}) {
  const [text, setText] = useState<string | null>(null)
  const shown = text ?? String(Math.round(value * 10) / 10)
  const commit = () => {
    if (text === null) return
    const n = Number(text)
    setText(null)
    if (!Number.isFinite(n)) return
    const v = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n))
    if (v !== value) onCommit(v)
  }
  return (
    <label className="relative block">
      {label && <span className={lbl}>{label}</span>}
      <input type="number" inputMode="decimal" className={`${field} ${suffix ? "pr-9" : ""} tabular-nums`} value={shown} step={step} min={min} max={max}
        disabled={disabled} onChange={e => setText(e.target.value)} onBlur={commit}
        onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { setText(null); (e.target as HTMLInputElement).blur() } }} />
      {suffix && <span className={`pointer-events-none absolute right-3 text-xs text-stone-600 ${label ? "bottom-2.5" : "top-1/2 -translate-y-1/2"}`}>{suffix}</span>}
    </label>
  )
}

function TextField({ value, onCommit, label, placeholder, maxLength = 60 }: { value: string; onCommit: (v: string) => void; label: string; placeholder?: string; maxLength?: number }) {
  const [text, setText] = useState<string | null>(null)
  return (
    <label className="block">
      <span className={lbl}>{label}</span>
      <input className={field} value={text ?? value} placeholder={placeholder} maxLength={maxLength} onChange={e => setText(e.target.value)}
        onBlur={() => { if (text !== null && text !== value) onCommit(text); setText(null) }}
        onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur() }} />
    </label>
  )
}

function Stepper({ value, onChange, min = 0, max = 60, label }: { value: number; onChange: (v: number) => void; min?: number; max?: number; label?: string }) {
  return (
    <div>
      {label && <span className={lbl}>{label}</span>}
      <div className="flex h-9 items-center rounded-xl border border-stone-900/10 bg-white shadow-sm shadow-stone-900/[.03]">
        <button className="grid h-full w-9 place-items-center text-stone-600 hover:text-stone-900 disabled:opacity-30" disabled={value <= min} onClick={() => onChange(value - 1)} aria-label="Less"><Minus className="size-3.5" /></button>
        <span className="flex-1 text-center text-sm font-semibold tabular-nums text-stone-900">{value}</span>
        <button className="grid h-full w-9 place-items-center text-stone-600 hover:text-stone-900 disabled:opacity-30" disabled={value >= max} onClick={() => onChange(value + 1)} aria-label="More"><Plus className="size-3.5" /></button>
      </div>
    </div>
  )
}

function Toggle({ on, onChange, children }: { on: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex w-full items-center justify-between gap-3 rounded-xl px-1 py-1.5 text-left text-sm text-stone-700">
      <span>{children}</span>
      <span className={`relative h-5 w-9 shrink-0 rounded-full transition ${on ? "bg-stone-900" : "bg-stone-300"}`}>
        <span className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-all ${on ? "left-[18px]" : "left-0.5"}`} />
      </span>
    </button>
  )
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-3 border-b border-stone-900/[.07] px-4 py-4 last:border-0">
    <h3 className="text-xs font-bold uppercase tracking-wider text-stone-900">{title}</h3>
    {children}
  </section>
)

const SWATCHES = ["#2f2a26", "#5b3a29", "#8a6446", "#c98f6b", "#e7e2da", "#3f8f5a", "#5d87b8", "#7b5e8a", "#9b4b3e", "#c9a227", "#a78bfa", "#f472b6"]
const FLOORS = ["#f3ead9", "#efe6d6", "#eae3d7", "#f5efe6", "#e8dcc7", "#e9e6e1", "#dde3e8"]

function ColorField({ value, onChange, palette = SWATCHES, label = "Colour" }: { value: string; onChange: (c: string) => void; palette?: string[]; label?: string }) {
  return (
    <div>
      <span className={lbl}>{label}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {palette.map(c => (
          <button key={c} title={c} onClick={() => onChange(c)} aria-label={`Colour ${c}`}
            className={`size-7 rounded-lg border transition hover:scale-110 ${value.toLowerCase() === c ? "border-stone-900 ring-2 ring-stone-900/20" : "border-stone-900/10"}`} style={{ background: c }} />
        ))}
        <label className="relative size-7 cursor-pointer overflow-hidden rounded-lg border border-dashed border-stone-900/25" title="Custom colour">
          <input type="color" value={value} onChange={e => onChange(e.target.value)} className="absolute -inset-2 size-12 cursor-pointer opacity-0" />
          <span className="grid size-full place-items-center text-xs text-stone-700">+</span>
        </label>
      </div>
    </div>
  )
}

const SHAPES: [TableShape, string, typeof Circle][] = [["round", "Round", Circle], ["square", "Square", Square], ["rect", "Rectangle", RectangleHorizontal]]
const HAS_LABEL = new Set(["bar", "kitchen", "reception", "zone", "label", "restroom"])
const kindName = (it: Item) => PRESETS.find(p => p.kind === it.kind)?.label ?? it.kind

export type InspectorActions = {
  update: (ids: string[], patch: (it: Item) => Partial<Item>) => void
  duplicate: () => void
  remove: () => void
  toggleLock: () => void
  front: () => void
  back: () => void
  align: (how: "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom") => void
  distribute: (axis: "x" | "y") => void
  renumber: () => void
  updateSection: (patch: Partial<SectionLook>) => void
}

export function Inspector({ selected, all, section, sectionId, sections, info, busy, actions }: {
  selected: Item[]; all: Item[]; section: SectionLook; sectionId: string; sections: Section[]
  info: (it: Item) => TableInfo; busy: Set<string>; actions: InspectorActions
}) {
  const one = selected.length === 1 ? selected[0] : null
  const up = (patch: (it: Item) => Partial<Item>) => actions.update(selected.map(s => s.id), patch)
  const tools = (
    <div className="flex flex-wrap gap-1.5">
      <button className={iconBtn} title="Duplicate (Ctrl+D)" onClick={actions.duplicate}><Copy className="size-4" /></button>
      <button className={iconBtn} title="Rotate 90°" onClick={() => up(it => ({ rotation: (it.rotation + 90) % 360 }))}><RotateCw className="size-4" /></button>
      <button className={iconBtn} title="Lock / unlock (L)" onClick={actions.toggleLock}>{selected.every(s => s.locked) ? <Unlock className="size-4" /> : <Lock className="size-4" />}</button>
      <button className={iconBtn} title="Bring to front" onClick={actions.front}><ArrowUpToLine className="size-4" /></button>
      <button className={iconBtn} title="Send to back" onClick={actions.back}><ArrowDownToLine className="size-4" /></button>
      <button className={`${iconBtn} ml-auto text-rose-600 hover:bg-rose-50`} title="Delete (Del)" onClick={actions.remove}><Trash2 className="size-4" /></button>
    </div>
  )

  if (!selected.length) {
    const tables = all.filter(i => i.kind === "table")
    return (
      <div>
        <Group title="Room">
          <div className="grid grid-cols-2 gap-2">
            <NumberField label="Width" suffix="cm" value={section.width} min={200} max={20000} step={20} onCommit={v => actions.updateSection({ width: Math.round(v) })} />
            <NumberField label="Depth" suffix="cm" value={section.height} min={200} max={20000} step={20} onCommit={v => actions.updateSection({ height: Math.round(v) })} />
          </div>
          <ColorField label="Floor" value={section.floor_color} palette={FLOORS} onChange={c => actions.updateSection({ floor_color: c })} />
        </Group>
        <Group title="This section">
          <dl className="grid grid-cols-3 gap-2 text-center">
            {[["Tables", tables.length], ["Seats", tables.reduce((a, t) => a + (t.seats ?? 0), 0)], ["Objects", all.length - tables.length]].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-stone-900/[.04] py-2"><dd className="text-lg font-bold tabular-nums text-stone-900">{v}</dd><dt className="text-[11px] text-stone-700">{k}</dt></div>
            ))}
          </dl>
          <button className="flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-stone-900/10 bg-white text-sm font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
            disabled={!tables.length} onClick={actions.renumber}><Hash className="size-4" />Renumber tables</button>
          <p className="text-xs leading-relaxed text-stone-700">Numbers tables left-to-right, top-to-bottom, after the highest number used in other sections.</p>
        </Group>
        <Group title="Shortcuts">
          <ul className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs text-stone-600">
            {[["Drag", "Move · hold Alt to skip snapping"], ["Shift+click", "Add to selection"], ["Space+drag", "Pan the view"], ["Wheel", "Zoom"],
              ["Ctrl+C / V", "Copy / paste"], ["Ctrl+D", "Duplicate"], ["Ctrl+Z / Y", "Undo / redo"], ["Del", "Delete"], ["Arrows", "Nudge (Shift = 20 cm)"],
              ["R / Shift+R", "Rotate 15°"], ["L", "Lock"], ["Ctrl+S", "Save"], ["P", "Preview"]].map(([k, v]) => (
              <li key={k} className="contents"><kbd className="rounded-md border border-stone-900/10 bg-white px-1.5 py-0.5 font-mono text-[10px] text-stone-700 shadow-sm">{k}</kbd><span className="self-center">{v}</span></li>
            ))}
          </ul>
        </Group>
      </div>
    )
  }

  if (!one) {
    const b = "grid h-9 place-items-center rounded-xl border border-stone-900/10 bg-white text-stone-700 hover:bg-stone-50"
    return (
      <div>
        <Group title={`${selected.length} items selected`}>{tools}</Group>
        <Group title="Align">
          <div className="grid grid-cols-6 gap-1.5">
            <button className={b} title="Align left" onClick={() => actions.align("left")}><AlignStartVertical className="size-4" /></button>
            <button className={b} title="Align centres" onClick={() => actions.align("hcenter")}><AlignCenterVertical className="size-4" /></button>
            <button className={b} title="Align right" onClick={() => actions.align("right")}><AlignEndVertical className="size-4" /></button>
            <button className={b} title="Align top" onClick={() => actions.align("top")}><AlignStartHorizontal className="size-4" /></button>
            <button className={b} title="Align middles" onClick={() => actions.align("vcenter")}><AlignCenterHorizontal className="size-4" /></button>
            <button className={b} title="Align bottom" onClick={() => actions.align("bottom")}><AlignEndHorizontal className="size-4" /></button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button className={`${b} flex gap-2 text-xs font-medium disabled:opacity-40`} disabled={selected.length < 3} onClick={() => actions.distribute("x")}><StretchVertical className="size-4" />Space evenly ↔</button>
            <button className={`${b} flex gap-2 text-xs font-medium disabled:opacity-40`} disabled={selected.length < 3} onClick={() => actions.distribute("y")}><StretchHorizontal className="size-4" />Space evenly ↕</button>
          </div>
        </Group>
        {selected.some(s => s.kind === "table") && (
          <Group title="Tables">
            <button className="flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-stone-900/10 bg-white text-sm font-medium text-stone-700 hover:bg-stone-50" onClick={actions.renumber}><Hash className="size-4" />Renumber selected tables</button>
          </Group>
        )}
      </div>
    )
  }

  const it = one
  const geometry = (
    <Group title="Size & position">
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Width" suffix="cm" value={it.w} min={it.kind === "table" ? 30 : 4} max={10000} disabled={it.locked}
          onCommit={v => up(x => x.kind === "table" && x.shape === "square" ? { w: v, h: v } : { w: v })} />
        <NumberField label={it.kind === "table" ? "Depth" : "Height"} suffix="cm" value={it.h} min={it.kind === "table" ? 30 : 4} max={10000} disabled={it.locked}
          onCommit={v => up(x => x.kind === "table" && x.shape === "square" ? { w: v, h: v } : { h: v })} />
        <NumberField label="X" value={it.x} disabled={it.locked} onCommit={v => up(() => ({ x: v }))} />
        <NumberField label="Y" value={it.y} disabled={it.locked} onCommit={v => up(() => ({ y: v }))} />
      </div>
      <div>
        <span className={lbl}>Rotation</span>
        <div className="flex gap-1.5">
          <div className="w-24 shrink-0"><NumberField value={it.rotation} suffix="°" min={-360} max={360} disabled={it.locked} onCommit={v => up(() => ({ rotation: ((v % 360) + 360) % 360 }))} /></div>
          {[0, 45, 90, 135].map(a => (
            <button key={a} disabled={it.locked} onClick={() => up(() => ({ rotation: a }))}
              className={`h-9 flex-1 rounded-xl border text-xs font-semibold transition disabled:opacity-40 ${Math.round(it.rotation) === a ? "border-stone-900 bg-stone-900 text-white" : "border-stone-900/10 bg-white text-stone-700 hover:bg-stone-50"}`}>{a}°</button>
          ))}
        </div>
      </div>
    </Group>
  )

  if (it.kind !== "table") {
    return (
      <div>
        <Group title={kindName(it)}>
          {HAS_LABEL.has(it.kind) && <TextField label="Label" value={it.label ?? ""} maxLength={120} onCommit={v => up(() => ({ label: v.trim() || null }))} />}
          <ColorField value={it.color ?? "#5b3a29"} onChange={c => up(() => ({ color: c }))} />
          <Toggle on={it.locked} onChange={actions.toggleLock}>Locked (can't be moved)</Toggle>
          {tools}
        </Group>
        {geometry}
      </div>
    )
  }

  const shape = it.shape ?? "square"
  const custom = !!it.chairs
  const sides: Chairs = it.chairs ?? (shape === "round" ? { around: it.seats } : autoSides(it.seats ?? 0, it.w, it.h, shape))
  const setChairs = (patch: Record<string, number>) => up(x => {
    const chairs = { ...(x.chairs ?? sides), ...patch }
    const seats = chairTotal({ ...x, chairs })
    return { chairs, seats: Math.max(1, seats) }
  })
  const dupName = all.some(o => o.kind === "table" && o.id !== it.id && (o.name ?? "").trim().toLowerCase() === (it.name ?? "").trim().toLowerCase())
  const st = info(it).status

  return (
    <div>
      <Group title="Table">
        <TextField label="Name / number" value={it.name ?? ""} placeholder="Table 1" onCommit={v => up(() => ({ name: v.trim() || it.name }))} />
        {dupName && <p className="-mt-1 text-xs font-medium text-amber-700">Another table here already has this name.</p>}
        <div>
          <span className={lbl}>Shape</span>
          <div className="grid grid-cols-3 gap-1.5">
            {SHAPES.map(([k, name, Icon]) => (
              <button key={k} disabled={it.locked} onClick={() => up(x => {
                if (k === x.shape) return {}
                const m = Math.max(x.w, x.h)
                return k === "rect" ? { shape: k, w: Math.max(x.w, x.h * 1.5), h: Math.min(x.w, x.h) } : { shape: k, w: m, h: m, chairs: null }
              })}
                className={`flex h-14 flex-col items-center justify-center gap-1 rounded-xl border text-[11px] font-semibold transition disabled:opacity-40 ${shape === k ? "border-stone-900 bg-stone-900 text-white" : "border-stone-900/10 bg-white text-stone-700 hover:bg-stone-50"}`}>
                <Icon className="size-4" />{name}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Stepper label="Capacity" value={it.seats ?? 1} min={1} max={60} onChange={v => up(() => ({ seats: v, chairs: null }))} />
          <label>
            <span className={lbl}>Section</span>
            <select className={field} value={it.sectionId ?? sectionId} onChange={e => up(() => ({ sectionId: e.target.value }))}>
              {sections.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </div>
      </Group>

      <Group title="Chairs">
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-stone-900/[.05] p-1">
          {[false, true].map(c => (
            <button key={String(c)} onClick={() => up(() => (c ? { chairs: shape === "round" ? { around: it.seats ?? 0 } : { ...autoSides(it.seats ?? 0, it.w, it.h, shape) } } : { chairs: null }))}
              className={`h-8 rounded-lg text-xs font-semibold transition ${custom === c ? "bg-white text-stone-900 shadow-sm" : "text-stone-700 hover:text-stone-800"}`}>{c ? "Custom" : "Automatic"}</button>
          ))}
        </div>
        {!custom ? <p className="text-xs leading-relaxed text-stone-700">{it.seats} chairs arranged around the table to match its capacity.</p>
          : shape === "round" ? <Stepper label="Chairs around" value={sides.around ?? 0} max={30} onChange={v => setChairs({ around: v })} />
            : (
              <div className="grid grid-cols-3 gap-2">
                <span />
                <Stepper label="Top" value={sides.top ?? 0} max={30} onChange={v => setChairs({ top: v })} />
                <span />
                <Stepper label="Left" value={sides.left ?? 0} max={30} onChange={v => setChairs({ left: v })} />
                <div className="grid place-items-center pt-4"><div className="h-6 w-10 rounded-md border-2 border-stone-700 bg-amber-200/60" /></div>
                <Stepper label="Right" value={sides.right ?? 0} max={30} onChange={v => setChairs({ right: v })} />
                <span />
                <Stepper label="Bottom" value={sides.bottom ?? 0} max={30} onChange={v => setChairs({ bottom: v })} />
                <span />
              </div>
            )}
        {custom && <p className="text-xs text-stone-700">Capacity follows the chairs: {chairTotal(it)}.</p>}
      </Group>

      <Group title="Status">
        <div className="flex items-center justify-between text-sm">
          <span className="text-stone-700">Right now</span>
          {st && <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold" style={{ background: STATUS[st].soft, color: STATUS[st].color }}>
            <span className="size-2 rounded-full" style={{ background: STATUS[st].color }} />{STATUS[st].label}</span>}
        </div>
        <Toggle on={!it.disabled} onChange={v => up(() => ({ disabled: !v }))}>In service (off = disabled, can't take orders)</Toggle>
        <Toggle on={it.locked} onChange={actions.toggleLock}>Locked (can't be moved)</Toggle>
        {busy.has(it.id) && <p className="text-xs text-stone-700">Has an open order, so it can't be deleted until the order is closed or moved.</p>}
        {tools}
      </Group>
      {geometry}
    </div>
  )
}
