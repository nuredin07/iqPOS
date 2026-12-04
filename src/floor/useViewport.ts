// Pan and zoom for a floor plan <svg>: wheel to zoom at the cursor, drag to pan, two-finger pinch on touch.
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent, type RefObject } from "react"

export type View = { x: number; y: number; k: number }
const MIN = 0.12, MAX = 5
const clamp = (k: number) => Math.min(MAX, Math.max(MIN, k))

export function useViewport(ref: RefObject<SVGSVGElement | null>, width: number, height: number, fitKey: string) {
  const [view, setViewState] = useState<View>({ x: 0, y: 0, k: 1 })
  const viewRef = useRef(view)
  const touched = useRef(false) // user zoomed/panned: stop auto-fitting on resize
  const setView = useCallback((v: View | ((v: View) => View)) => {
    setViewState(prev => {
      const next = typeof v === "function" ? v(prev) : v
      viewRef.current = next
      return next
    })
  }, [])

  const toWorld = useCallback((cx: number, cy: number) => {
    const r = ref.current!.getBoundingClientRect(), v = viewRef.current
    return { x: (cx - r.left - v.x) / v.k, y: (cy - r.top - v.y) / v.k }
  }, [ref])

  const fit = useCallback(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) return
    const pad = 48, W = width + 28, H = height + 28
    const k = clamp(Math.min((r.width - pad * 2) / W, (r.height - pad * 2) / H))
    setView({ k, x: (r.width - width * k) / 2, y: (r.height - height * k) / 2 })
    touched.current = false
  }, [ref, width, height, setView])

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const px = cx === undefined ? r.width / 2 : cx - r.left, py = cy === undefined ? r.height / 2 : cy - r.top
    touched.current = true
    setView(v => {
      const k = clamp(v.k * factor)
      const wx = (px - v.x) / v.k, wy = (py - v.y) / v.k
      return { k, x: px - wx * k, y: py - wy * k }
    })
  }, [ref, setView])

  // Fit when the section changes, and on resize until the user takes over.
  useEffect(() => { fit() }, [fit, fitKey])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => { if (!touched.current) fit() })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, fit])

  // Wheel zoom needs a non-passive listener to stop the page from scrolling.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))
      zoomAt(f, e.clientX, e.clientY)
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [ref, zoomAt])

  /* ----- Panning and pinch ----- */
  const pan = useRef<{ sx: number; sy: number; vx: number; vy: number } | null>(null)
  const touches = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ d: number; cx: number; cy: number } | null>(null)

  const startPan = useCallback((e: RPointerEvent) => {
    pan.current = { sx: e.clientX, sy: e.clientY, vx: viewRef.current.x, vy: viewRef.current.y }
    touched.current = true
  }, [])

  /** Call from pointerdown. Returns true while two fingers are down (a pinch owns the gesture). */
  const trackDown = useCallback((e: RPointerEvent) => {
    if (e.pointerType !== "touch") return false
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (touches.current.size === 2) {
      const [a, b] = [...touches.current.values()]
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }
      pan.current = null
      return true
    }
    return false
  }, [])

  /** Call from pointermove. Returns true if the move was used for panning or pinching. */
  const trackMove = useCallback((e: RPointerEvent) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinch.current && touches.current.size >= 2) {
      const [a, b] = [...touches.current.values()]
      const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2
      const p = pinch.current
      const r = ref.current!.getBoundingClientRect()
      touched.current = true
      setView(v => {
        const k = clamp(v.k * (d / p.d))
        const wx = (p.cx - r.left - v.x) / v.k, wy = (p.cy - r.top - v.y) / v.k
        return { k, x: cx - r.left - wx * k, y: cy - r.top - wy * k }
      })
      pinch.current = { d, cx, cy }
      return true
    }
    if (pan.current) {
      const p = pan.current
      setView(v => ({ ...v, x: p.vx + e.clientX - p.sx, y: p.vy + e.clientY - p.sy }))
      return true
    }
    return false
  }, [ref, setView])

  /** Call from pointerup/cancel. */
  const trackUp = useCallback((e: RPointerEvent) => {
    touches.current.delete(e.pointerId)
    if (touches.current.size < 2) pinch.current = null
    const was = !!pan.current
    pan.current = null
    return was
  }, [])

  const isPinching = () => !!pinch.current

  return { view, setView, toWorld, fit, zoomAt, startPan, trackDown, trackMove, trackUp, isPinching }
}
