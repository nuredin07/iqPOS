// Floor plan data model shared by the designer and the live floor view.
// World units are roughly centimetres; every item's x/y is its centre, rotation is in degrees.
import type { Chairs, Table, TableShape, TableStatus } from "../store"

export const OBJECT_KINDS = [
  "wall", "column", "door", "double-door", "window", "bar", "stool", "kitchen", "reception", "plant", "rug",
  "decor", "sofa", "bench", "chair", "stairs", "zone", "label", "restroom",
] as const
export type ObjectKind = (typeof OBJECT_KINDS)[number]
export type Kind = "table" | ObjectKind

export type Item = {
  id: string
  kind: Kind
  x: number
  y: number
  w: number
  h: number
  rotation: number
  locked: boolean
  z: number
  // Tables
  name?: string
  seats?: number
  shape?: TableShape
  chairs?: Chairs | null
  disabled?: boolean
  /** A table moved to another section stays in the draft until saved, but is hidden here. */
  sectionId?: string
  // Objects
  label?: string | null
  color?: string | null
}

export type Section = { id: string; name: string; sort_order: number; width: number; height: number; floor_color: string }
export type SectionLook = Pick<Section, "width" | "height" | "floor_color">
export type Draft = { items: Item[]; section: SectionLook }

export type ObjectRow = {
  id: string; section_id: string; kind: ObjectKind; label: string | null; pos_x: number; pos_y: number;
  width: number; height: number; rotation: number; color: string | null; locked: boolean; z_index: number; props: string | null
}

export const GRID = 20
export const DEFAULT_FLOOR = "#f3ead9"

/* ---------- Status colours (live view) ---------- */

export const STATUS: Record<TableStatus, { color: string; soft: string; label: string }> = {
  Available: { color: "#1f9d55", soft: "#dcf3e6", label: "Available" },
  Occupied: { color: "#e5484d", soft: "#fde2e2", label: "Occupied" },
  Reserved: { color: "#f08c00", soft: "#ffedd2", label: "Reserved" },
  "Bill requested": { color: "#3b74f0", soft: "#dfe9ff", label: "Bill requested" },
  Disabled: { color: "#9aa0a6", soft: "#eceef0", label: "Disabled" },
}
export const STATUS_ORDER: TableStatus[] = ["Available", "Occupied", "Reserved", "Bill requested", "Disabled"]

/* ---------- Catalog (left sidebar) ---------- */

export type Preset = {
  key: string
  group: string
  label: string
  kind: Kind
  w: number
  h: number
  shape?: TableShape
  seats?: number
  color?: string
  text?: string
}

export const GROUPS = ["Tables", "Seating", "Walls", "Doors & windows", "Bar", "Service", "Decor", "Other"] as const

export const PRESETS: Preset[] = [
  { key: "round-2", group: "Tables", label: "Round · 2", kind: "table", shape: "round", seats: 2, w: 70, h: 70 },
  { key: "round-4", group: "Tables", label: "Round · 4", kind: "table", shape: "round", seats: 4, w: 100, h: 100 },
  { key: "round-6", group: "Tables", label: "Round · 6", kind: "table", shape: "round", seats: 6, w: 130, h: 130 },
  { key: "round-8", group: "Tables", label: "Round · 8", kind: "table", shape: "round", seats: 8, w: 160, h: 160 },
  { key: "square-2", group: "Tables", label: "Square · 2", kind: "table", shape: "square", seats: 2, w: 70, h: 70 },
  { key: "square-4", group: "Tables", label: "Square · 4", kind: "table", shape: "square", seats: 4, w: 90, h: 90 },
  { key: "rect-4", group: "Tables", label: "Rectangle · 4", kind: "table", shape: "rect", seats: 4, w: 130, h: 80 },
  { key: "rect-6", group: "Tables", label: "Rectangle · 6", kind: "table", shape: "rect", seats: 6, w: 180, h: 90 },
  { key: "rect-8", group: "Tables", label: "Rectangle · 8", kind: "table", shape: "rect", seats: 8, w: 240, h: 90 },
  { key: "rect-12", group: "Tables", label: "Banquet · 12", kind: "table", shape: "rect", seats: 12, w: 360, h: 100 },

  { key: "chair", group: "Seating", label: "Chair", kind: "chair", w: 40, h: 40, color: "#6b4a33" },
  { key: "sofa", group: "Seating", label: "Sofa", kind: "sofa", w: 200, h: 80, color: "#7b5e8a" },
  { key: "bench", group: "Seating", label: "Bench", kind: "bench", w: 180, h: 45, color: "#8a6446" },
  { key: "booth", group: "Seating", label: "Booth sofa", kind: "sofa", w: 160, h: 70, color: "#9b4b3e" },

  { key: "wall", group: "Walls", label: "Wall", kind: "wall", w: 300, h: 14, color: "#2f2a26" },
  { key: "wall-short", group: "Walls", label: "Short wall", kind: "wall", w: 120, h: 14, color: "#2f2a26" },
  { key: "partition", group: "Walls", label: "Partition", kind: "wall", w: 200, h: 8, color: "#7a6a5c" },
  { key: "column", group: "Walls", label: "Column", kind: "column", w: 40, h: 40, color: "#3a3430" },

  { key: "door", group: "Doors & windows", label: "Door", kind: "door", w: 90, h: 14, color: "#4a3424" },
  { key: "double-door", group: "Doors & windows", label: "Double door", kind: "double-door", w: 160, h: 14, color: "#4a3424" },
  { key: "window", group: "Doors & windows", label: "Window", kind: "window", w: 140, h: 14, color: "#5d87b8" },

  { key: "bar", group: "Bar", label: "Bar counter", kind: "bar", w: 360, h: 70, color: "#5b3a29", text: "Bar" },
  { key: "bar-corner", group: "Bar", label: "Short counter", kind: "bar", w: 180, h: 70, color: "#5b3a29", text: "Bar" },
  { key: "stool", group: "Bar", label: "Bar stool", kind: "stool", w: 36, h: 36, color: "#3b2a1e" },

  { key: "kitchen", group: "Service", label: "Kitchen", kind: "kitchen", w: 320, h: 220, color: "#e7e2da", text: "Kitchen" },
  { key: "reception", group: "Service", label: "Reception", kind: "reception", w: 150, h: 60, color: "#7a5038", text: "Reception" },
  { key: "restroom", group: "Service", label: "Restroom", kind: "restroom", w: 160, h: 140, color: "#e6e9ee", text: "WC" },
  { key: "stairs", group: "Service", label: "Stairs", kind: "stairs", w: 120, h: 220, color: "#d9cbb5" },

  { key: "plant", group: "Decor", label: "Plant", kind: "plant", w: 56, h: 56, color: "#3f8f5a" },
  { key: "plant-big", group: "Decor", label: "Large plant", kind: "plant", w: 90, h: 90, color: "#2f7a4a" },
  { key: "rug", group: "Decor", label: "Rug", kind: "rug", w: 260, h: 170, color: "#c98f6b" },
  { key: "decor", group: "Decor", label: "Decoration", kind: "decor", w: 60, h: 60, color: "#c9a227" },

  { key: "zone", group: "Other", label: "Zone / area", kind: "zone", w: 400, h: 260, color: "#a78bfa", text: "Zone" },
  { key: "label", group: "Other", label: "Text label", kind: "label", w: 200, h: 44, color: "#3b2a1e", text: "Label" },
]

/** Default stacking per kind: floor areas below furniture, walls above, labels on top. */
export const BASE_Z: Record<Kind, number> = {
  zone: -30, rug: -20, kitchen: -10, restroom: -10, stairs: -10,
  table: 10, chair: 5, stool: 5, sofa: 5, bench: 5, bar: 5, reception: 5, plant: 6, decor: 6, column: 15,
  wall: 20, door: 21, "double-door": 21, window: 21, label: 30,
}

/** Items whose width and height stay equal when resized from a corner. */
export const keepsRatio = (it: Item) =>
  (it.kind === "table" && it.shape === "square") || ["column", "stool", "plant", "decor", "chair"].includes(it.kind)

export const isRoundish = (it: Item) => (it.kind === "table" && it.shape === "round") || ["stool", "plant", "decor"].includes(it.kind)

export const uid = () => crypto.randomUUID()

/* ---------- Table numbering ---------- */

const numberOf = (name = "") => {
  const m = name.match(/(\d+)\s*$/)
  return m ? Number(m[1]) : 0
}

/** Next free "Table N", looking at every table name (all sections, plus the draft). */
export function nextTableName(names: string[]) {
  return `Table ${Math.max(0, ...names.map(numberOf)) + 1}`
}

/* ---------- Chairs ---------- */

export const CHAIR_W = 34, CHAIR_D = 28, CHAIR_GAP = 6

export type Sides = { top: number; right: number; bottom: number; left: number }

/** Default arrangement of `seats` chairs around a square or rectangular table. */
export function autoSides(seats: number, w: number, h: number, shape: TableShape): Sides {
  const s = { top: 0, right: 0, bottom: 0, left: 0 }
  if (shape === "square") {
    const order: (keyof Sides)[] = ["top", "bottom", "left", "right"]
    for (let i = 0; i < seats; i++) s[order[i % 4]]++
    return s
  }
  const ends = seats >= 6 ? 2 : seats === 5 ? 1 : 0
  const sides = seats - ends
  const a = Math.ceil(sides / 2), b = Math.floor(sides / 2)
  const e1 = Math.ceil(ends / 2), e2 = Math.floor(ends / 2)
  return w >= h ? { top: a, bottom: b, left: e1, right: e2 } : { left: a, right: b, top: e1, bottom: e2 }
}

export const chairTotal = (it: Item) => {
  if (!it.chairs) return it.seats ?? 0
  if (it.shape === "round") return it.chairs.around ?? it.seats ?? 0
  return (it.chairs.top ?? 0) + (it.chairs.right ?? 0) + (it.chairs.bottom ?? 0) + (it.chairs.left ?? 0)
}

/** Chair centres and facing (degrees) in the table's local, unrotated frame. */
export function chairSpots(it: Item): { x: number; y: number; a: number }[] {
  const seats = it.seats ?? 0, w = it.w, h = it.h
  const out: { x: number; y: number; a: number }[] = []
  const off = CHAIR_GAP + CHAIR_D / 2
  if (it.shape === "round") {
    const n = Math.min(40, it.chairs?.around ?? seats)
    const rx = w / 2 + off, ry = h / 2 + off
    for (let i = 0; i < n; i++) {
      const t = -Math.PI / 2 + (i * 2 * Math.PI) / n
      out.push({ x: rx * Math.cos(t), y: ry * Math.sin(t), a: (t * 180) / Math.PI + 90 })
    }
    return out
  }
  const s: Sides = it.chairs
    ? { top: it.chairs.top ?? 0, right: it.chairs.right ?? 0, bottom: it.chairs.bottom ?? 0, left: it.chairs.left ?? 0 }
    : autoSides(seats, w, h, it.shape ?? "square")
  const along = (n: number, len: number) => Array.from({ length: n }, (_, i) => -len / 2 + (len * (i + 0.5)) / n)
  along(s.top, w).forEach(x => out.push({ x, y: -h / 2 - off, a: 0 }))
  along(s.right, h).forEach(y => out.push({ x: w / 2 + off, y, a: 90 }))
  along(s.bottom, w).forEach(x => out.push({ x: -x, y: h / 2 + off, a: 180 }))
  along(s.left, h).forEach(y => out.push({ x: -w / 2 - off, y: -y, a: 270 }))
  return out
}

/* ---------- Geometry ---------- */

export type Box = { minX: number; minY: number; maxX: number; maxY: number }

/** Axis-aligned bounds of an item after rotation (chairs included for tables). */
export function bounds(it: Item, withChairs = true): Box {
  const pad = it.kind === "table" && withChairs ? CHAIR_GAP + CHAIR_D : 0
  const hw = it.w / 2 + pad, hh = it.h / 2 + pad
  const r = (it.rotation * Math.PI) / 180, c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r))
  const ex = hw * c + hh * s, ey = hw * s + hh * c
  return { minX: it.x - ex, minY: it.y - ey, maxX: it.x + ex, maxY: it.y + ey }
}

export const union = (boxes: Box[]): Box | null =>
  boxes.length
    ? boxes.reduce((a, b) => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) }))
    : null

/** Rotates (x, y) by `deg` degrees around the origin. */
export const rot = (x: number, y: number, deg: number) => {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r)
  return { x: x * c - y * s, y: x * s + y * c }
}

export const snap = (v: number, step: number) => Math.round(v / step) * step
export const norm = (deg: number) => ((Math.round(deg * 10) / 10) % 360 + 360) % 360

/* ---------- Conversions ---------- */

export function tableToItem(t: Table): Item {
  const shape = t.shape ?? "square"
  const size = shape === "round" ? 100 : 90
  return {
    id: t.id, kind: "table", name: t.name, seats: t.seats, shape,
    x: t.x ?? 0, y: t.y ?? 0, w: t.w ?? (shape === "rect" ? 130 : size), h: t.h ?? (shape === "rect" ? 80 : size),
    rotation: t.rotation ?? 0, chairs: t.chairs ?? null, locked: !!t.locked, disabled: !!t.disabled,
    z: t.z || BASE_Z.table, sectionId: t.sectionId ?? undefined,
  }
}

export const objectToItem = (o: ObjectRow): Item => ({
  id: o.id, kind: o.kind, label: o.label, color: o.color, x: Number(o.pos_x), y: Number(o.pos_y),
  w: Number(o.width), h: Number(o.height), rotation: Number(o.rotation), locked: !!o.locked, z: Number(o.z_index),
})

/**
 * Items for one section: tables assigned to it (or to no/unknown section when it is the first one)
 * and its objects. Tables never placed are laid out in a tidy grid so nothing starts on top of each other.
 */
export function sectionItems(sectionId: string, sections: Section[], tables: Table[], objects: ObjectRow[]): Item[] {
  const known = new Set(sections.map(s => s.id))
  const first = sections[0]?.id
  const mine = tables.filter(t => (t.sectionId && known.has(t.sectionId) ? t.sectionId === sectionId : sectionId === first))
  const sec = sections.find(s => s.id === sectionId)
  const cols = Math.max(1, Math.floor(((sec?.width ?? 1600) - 160) / 180))
  let n = 0
  const items = mine.map(t => {
    const it = tableToItem(t)
    if (t.x == null || t.y == null) {
      it.x = 160 + (n % cols) * 180
      it.y = 160 + Math.floor(n / cols) * 190
      n++
    }
    it.sectionId = sectionId
    return it
  })
  return [...objects.filter(o => o.section_id === sectionId).map(objectToItem), ...items]
}

export const byZ = (a: Item, b: Item) => a.z - b.z

export function makeItem(p: Preset, x: number, y: number, names: string[]): Item {
  const base: Item = { id: uid(), kind: p.kind, x, y, w: p.w, h: p.h, rotation: 0, locked: false, z: BASE_Z[p.kind] }
  if (p.kind === "table") return { ...base, name: nextTableName(names), seats: p.seats ?? 4, shape: p.shape ?? "square", chairs: null, disabled: false }
  return { ...base, color: p.color ?? null, label: p.text ?? null }
}
