// SVG drawing of the floor and everything on it. Uses presentation attributes only (no CSS classes)
// so an exported PNG/PDF looks exactly like the screen.
import { memo } from "react"
import type { TableStatus } from "../store"
import { CHAIR_D, CHAIR_W, chairSpots, GRID, STATUS, type Item, type SectionLook } from "./model"

export const FONT = "Inter, ui-sans-serif, system-ui, 'Segoe UI', Roboto, sans-serif"
const INK = "#2b2118"
const WOOD_EDGE = "#4a3424"

export function FloorDefs() {
  return (
    <defs>
      <linearGradient id="fp-wood" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#dcae7c" />
        <stop offset=".55" stopColor="#c69262" />
        <stop offset="1" stopColor="#ae7a4c" />
      </linearGradient>
      <linearGradient id="fp-wood-dark" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#7a5038" />
        <stop offset="1" stopColor="#5b3a29" />
      </linearGradient>
      <pattern id="fp-grain" width="60" height="9" patternUnits="userSpaceOnUse">
        <path d="M0 4.5 Q15 2.5 30 4.5 T60 4.5" fill="none" stroke="#8a5a34" strokeOpacity=".16" strokeWidth="1" />
      </pattern>
      <pattern id="fp-tiles" width="24" height="24" patternUnits="userSpaceOnUse">
        <rect width="24" height="24" fill="none" stroke="#000" strokeOpacity=".07" strokeWidth="1" />
      </pattern>
      <pattern id="fp-hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="10" stroke="#6b7280" strokeOpacity=".45" strokeWidth="3" />
      </pattern>
      <pattern id="fp-grid" width={GRID} height={GRID} patternUnits="userSpaceOnUse">
        <path d={`M ${GRID} 0 L 0 0 0 ${GRID}`} fill="none" stroke="#8b6b4a" strokeOpacity=".12" strokeWidth="1" />
      </pattern>
      <pattern id="fp-grid-major" width={GRID * 5} height={GRID * 5} patternUnits="userSpaceOnUse">
        <rect width={GRID * 5} height={GRID * 5} fill="url(#fp-grid)" />
        <path d={`M ${GRID * 5} 0 L 0 0 0 ${GRID * 5}`} fill="none" stroke="#8b6b4a" strokeOpacity=".22" strokeWidth="1.2" />
      </pattern>
      <filter id="fp-shadow" x="-30%" y="-30%" width="160%" height="160%">
        <feDropShadow dx="0" dy="4" stdDeviation="4" floodColor="#3b2a1e" floodOpacity=".28" />
      </filter>
      <filter id="fp-soft" x="-30%" y="-30%" width="160%" height="160%">
        <feDropShadow dx="0" dy="2" stdDeviation="2" floodColor="#3b2a1e" floodOpacity=".22" />
      </filter>
    </defs>
  )
}

/** The room: cream floor with a dark border and optional grid. */
export function FloorBase({ section, grid }: { section: SectionLook; grid: boolean }) {
  return (
    <g>
      <rect x={-14} y={-14} width={section.width + 28} height={section.height + 28} rx={22} fill="#2b2420" />
      <rect x={0} y={0} width={section.width} height={section.height} rx={12} fill={section.floor_color} />
      {grid && <rect x={0} y={0} width={section.width} height={section.height} rx={12} fill="url(#fp-grid-major)" />}
    </g>
  )
}

/** `locked`: another waiter serves this table, so it is greyed out and can't be tapped. */
export type TableInfo = { status?: TableStatus; line?: string; dim?: boolean; locked?: string }

function TableGlyph({ it, info }: { it: Item; info?: TableInfo }) {
  const st = info?.status ? STATUS[info.status] : null
  const round = it.shape === "round"
  const r = Math.min(14, Math.min(it.w, it.h) * 0.18)
  const shape = (pad: number, props: Record<string, unknown>) => round
    ? <ellipse rx={it.w / 2 + pad} ry={it.h / 2 + pad} {...props} />
    : <rect x={-it.w / 2 - pad} y={-it.h / 2 - pad} width={it.w + pad * 2} height={it.h + pad * 2} rx={r + pad} {...props} />
  const fs = Math.max(11, Math.min(22, Math.min(it.w, it.h) * 0.22))
  return (
    <g opacity={info?.dim ? 0.28 : it.disabled || info?.locked ? 0.45 : 1}>
      {chairSpots(it).map((c, i) => (
        <g key={i} transform={`translate(${c.x} ${c.y}) rotate(${c.a})`} filter="url(#fp-soft)">
          <rect x={-CHAIR_W / 2} y={-CHAIR_D / 2} width={CHAIR_W} height={CHAIR_D} rx={8}
            fill={st ? st.soft : "#8a6446"} stroke={st ? st.color : "#3b2a1e"} strokeWidth={2} />
          <rect x={-CHAIR_W / 2 + 3} y={-CHAIR_D / 2 + 1} width={CHAIR_W - 6} height={7} rx={3.5} fill={st ? st.color : "#5a3d2a"} />
        </g>
      ))}
      {st && shape(7, { fill: "none", stroke: st.color, strokeWidth: 4.5, strokeOpacity: 0.95 })}
      {shape(0, { fill: "url(#fp-wood)", stroke: WOOD_EDGE, strokeWidth: 2.5, filter: "url(#fp-shadow)" })}
      {shape(0, { fill: "url(#fp-grain)" })}
      {shape(-5, { fill: "none", stroke: "#fff", strokeOpacity: 0.22, strokeWidth: 1.5 })}
      {it.disabled && shape(0, { fill: "url(#fp-hatch)" })}
      <g transform={`rotate(${-it.rotation})`} fontFamily={FONT} textAnchor="middle" pointerEvents="none">
        <text y={info?.line ? -fs * 0.15 : fs * 0.35} fontSize={fs} fontWeight={700} fill={INK}>{it.name}</text>
        {info?.line && <text y={fs * 0.95} fontSize={Math.max(9, fs * 0.55)} fontWeight={600} fill={INK} fillOpacity={0.75}>{info.line}</text>}
      </g>
    </g>
  )
}

function Label({ text, w, h, color = INK, size }: { text?: string | null; w: number; h: number; color?: string; size?: number }) {
  if (!text) return null
  const fs = size ?? Math.max(10, Math.min(28, Math.min(h * 0.38, (w / Math.max(3, text.length)) * 1.5)))
  return <text y={fs * 0.35} fontFamily={FONT} fontSize={fs} fontWeight={700} fill={color} textAnchor="middle" letterSpacing={0.5} pointerEvents="none">{text}</text>
}

function ObjectGlyph({ it, floor }: { it: Item; floor: string }) {
  const { w, h } = it, x = -w / 2, y = -h / 2
  const c = it.color ?? "#5b3a29"
  switch (it.kind) {
    case "wall":
      return <rect x={x} y={y} width={w} height={h} rx={Math.min(3, h / 2)} fill={c} />
    case "column":
      return (
        <g filter="url(#fp-soft)">
          <rect x={x} y={y} width={w} height={h} rx={4} fill={c} />
          <rect x={x + w * 0.2} y={y + h * 0.2} width={w * 0.6} height={h * 0.6} rx={2} fill="#fff" fillOpacity={0.12} />
        </g>
      )
    case "door": {
      // Opening in the wall, the door leaf hinged on the left, and its swing.
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} fill={floor} />
          <rect x={x - 3} y={y} width={6} height={h} rx={1} fill={c} />
          <rect x={-x - 3} y={y} width={6} height={h} rx={1} fill={c} />
          <path d={`M ${-x} 0 A ${w} ${w} 0 0 0 ${x} ${-w}`} fill="none" stroke={c} strokeOpacity={0.55} strokeWidth={1.5} strokeDasharray="5 4" />
          <line x1={x} y1={0} x2={x} y2={-w} stroke={c} strokeWidth={4} strokeLinecap="round" />
        </g>
      )
    }
    case "double-door": {
      const half = w / 2
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} fill={floor} />
          <rect x={x - 3} y={y} width={6} height={h} rx={1} fill={c} />
          <rect x={-x - 3} y={y} width={6} height={h} rx={1} fill={c} />
          <path d={`M 0 0 A ${half} ${half} 0 0 0 ${x} ${-half}`} fill="none" stroke={c} strokeOpacity={0.55} strokeWidth={1.5} strokeDasharray="5 4" />
          <path d={`M 0 0 A ${half} ${half} 0 0 1 ${-x} ${-half}`} fill="none" stroke={c} strokeOpacity={0.55} strokeWidth={1.5} strokeDasharray="5 4" />
          <line x1={x} y1={0} x2={x} y2={-half} stroke={c} strokeWidth={4} strokeLinecap="round" />
          <line x1={-x} y1={0} x2={-x} y2={-half} stroke={c} strokeWidth={4} strokeLinecap="round" />
        </g>
      )
    }
    case "window":
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} fill="#e3eefb" stroke={c} strokeWidth={2} />
          <line x1={x} y1={0} x2={-x} y2={0} stroke={c} strokeWidth={1.5} />
          {Array.from({ length: Math.max(1, Math.floor(w / 60)) }, (_, i) => {
            const px = x + (w * (i + 1)) / (Math.max(1, Math.floor(w / 60)) + 1)
            return <line key={i} x1={px} y1={y} x2={px} y2={-y} stroke={c} strokeWidth={1.5} />
          })}
        </g>
      )
    case "bar":
      return (
        <g filter="url(#fp-shadow)">
          <rect x={x} y={y} width={w} height={h} rx={Math.min(18, h / 2)} fill={c} stroke="#2e1e14" strokeWidth={2.5} />
          <rect x={x + 7} y={y + 7} width={Math.max(0, w - 14)} height={Math.max(0, h * 0.42)} rx={Math.min(12, h / 3)} fill="#fff" fillOpacity={0.12} />
          <Label text={it.label} w={w} h={h} color="#f8eedf" />
        </g>
      )
    case "stool":
      return (
        <g filter="url(#fp-soft)">
          <circle r={Math.min(w, h) / 2} fill={c} stroke="#1e140d" strokeWidth={2} />
          <circle r={Math.min(w, h) / 2 - 6} fill="#fff" fillOpacity={0.12} />
        </g>
      )
    case "kitchen":
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} rx={10} fill={c} stroke="#5b4636" strokeWidth={2} strokeDasharray="10 6" />
          <rect x={x} y={y} width={w} height={h} rx={10} fill="url(#fp-tiles)" />
          <Label text={it.label} w={w} h={h} color="#5b4636" />
        </g>
      )
    case "restroom":
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} rx={10} fill={c} stroke="#4b5563" strokeWidth={2} />
          <rect x={x} y={y} width={w} height={h} rx={10} fill="url(#fp-tiles)" />
          <Label text={it.label} w={w} h={h} color="#374151" />
        </g>
      )
    case "reception":
      return (
        <g filter="url(#fp-shadow)">
          <rect x={x} y={y} width={w} height={h} rx={12} fill={c} stroke="#2e1e14" strokeWidth={2.5} />
          <rect x={x + 6} y={-y - 14} width={Math.max(0, w - 12)} height={8} rx={4} fill="#fff" fillOpacity={0.18} />
          <Label text={it.label} w={w} h={h} color="#f8eedf" />
        </g>
      )
    case "plant": {
      const r = Math.min(w, h) / 2
      return (
        <g filter="url(#fp-soft)">
          <circle r={r * 0.55} fill="#8a5a3c" stroke="#5a3a26" strokeWidth={2} />
          {Array.from({ length: 7 }, (_, i) => {
            const a = (i / 7) * Math.PI * 2
            return <ellipse key={i} cx={Math.cos(a) * r * 0.45} cy={Math.sin(a) * r * 0.45} rx={r * 0.42} ry={r * 0.26}
              transform={`rotate(${(a * 180) / Math.PI} ${Math.cos(a) * r * 0.45} ${Math.sin(a) * r * 0.45})`} fill={c} stroke="#1f5135" strokeWidth={1.2} />
          })}
          <circle r={r * 0.3} fill={c} stroke="#1f5135" strokeWidth={1.2} />
        </g>
      )
    }
    case "rug":
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} rx={10} fill={c} fillOpacity={0.55} />
          <rect x={x + 10} y={y + 10} width={Math.max(0, w - 20)} height={Math.max(0, h - 20)} rx={6} fill="none" stroke={c} strokeWidth={3} />
          <rect x={x + 18} y={y + 18} width={Math.max(0, w - 36)} height={Math.max(0, h - 36)} rx={4} fill="none" stroke="#fff" strokeOpacity={0.35} strokeWidth={1.5} />
        </g>
      )
    case "decor": {
      const r = Math.min(w, h) / 2
      return (
        <g filter="url(#fp-soft)">
          <circle r={r} fill={c} stroke="#5a4313" strokeWidth={2} />
          <path d={Array.from({ length: 10 }, (_, i) => {
            const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.3 : r * 0.68
            return `${i ? "L" : "M"} ${Math.cos(a) * rr} ${Math.sin(a) * rr}`
          }).join(" ") + " Z"} fill="#fff" fillOpacity={0.55} />
        </g>
      )
    }
    case "sofa": {
      const back = Math.min(h * 0.3, 22), arm = Math.min(w * 0.12, 20)
      const seatW = w - arm * 2, n = Math.max(1, Math.round(seatW / 70))
      return (
        <g filter="url(#fp-shadow)">
          <rect x={x} y={y} width={w} height={h} rx={14} fill={c} stroke="#2e1e14" strokeWidth={2} />
          <rect x={x + arm} y={y + back} width={seatW} height={h - back - 4} rx={8} fill="#fff" fillOpacity={0.14} />
          {Array.from({ length: n - 1 }, (_, i) => {
            const px = x + arm + (seatW * (i + 1)) / n
            return <line key={i} x1={px} y1={y + back + 4} x2={px} y2={-y - 8} stroke="#000" strokeOpacity={0.2} strokeWidth={1.5} />
          })}
        </g>
      )
    }
    case "bench":
      return (
        <g filter="url(#fp-soft)">
          <rect x={x} y={y} width={w} height={h} rx={6} fill={c} stroke="#3b2a1e" strokeWidth={2} />
          {Array.from({ length: 3 }, (_, i) => (
            <line key={i} x1={x + 6} y1={y + (h * (i + 1)) / 4} x2={-x - 6} y2={y + (h * (i + 1)) / 4} stroke="#000" strokeOpacity={0.18} strokeWidth={1.5} />
          ))}
        </g>
      )
    case "chair":
      return (
        <g filter="url(#fp-soft)">
          <rect x={x} y={y} width={w} height={h} rx={Math.min(w, h) * 0.25} fill={c} stroke="#3b2a1e" strokeWidth={2} />
          <rect x={x + 3} y={y + 1} width={Math.max(0, w - 6)} height={Math.max(4, h * 0.22)} rx={3} fill="#000" fillOpacity={0.25} />
        </g>
      )
    case "stairs": {
      const steps = Math.max(3, Math.floor(h / 22))
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} rx={6} fill={c} stroke="#5b4636" strokeWidth={2} />
          {Array.from({ length: steps - 1 }, (_, i) => (
            <line key={i} x1={x} y1={y + (h * (i + 1)) / steps} x2={-x} y2={y + (h * (i + 1)) / steps} stroke="#5b4636" strokeOpacity={0.6} strokeWidth={1.5} />
          ))}
          <path d={`M 0 ${-y - 14} L 0 ${y + 18} M -9 ${y + 30} L 0 ${y + 16} L 9 ${y + 30}`} fill="none" stroke="#5b4636" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )
    }
    case "zone":
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} rx={16} fill={c} fillOpacity={0.14} stroke={c} strokeWidth={2.5} strokeDasharray="12 8" />
          {it.label && <text x={x + 16} y={y + 28} fontFamily={FONT} fontSize={18} fontWeight={700} fill={c} pointerEvents="none">{it.label}</text>}
        </g>
      )
    case "label":
      return (
        <g>
          <rect x={x} y={y} width={w} height={h} fill="transparent" />
          <Label text={it.label} w={w * 1.6} h={h} color={c} size={Math.max(10, h * 0.55)} />
        </g>
      )
    default:
      return <rect x={x} y={y} width={w} height={h} fill={c} />
  }
}

/** One item placed on the plan. */
export const ItemShape = memo(function ItemShape({ it, floor, info }: { it: Item; floor: string; info?: TableInfo }) {
  return (
    <g transform={`translate(${it.x} ${it.y}) rotate(${it.rotation})`}>
      {it.kind === "table" ? <TableGlyph it={it} info={info} /> : <ObjectGlyph it={it} floor={floor} />}
    </g>
  )
})
