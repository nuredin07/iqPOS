// Rings on every POS screen when a QR guest orders or asks for the bill, also while the screen is
// locked (the server knows the café from the device cookie set at the last login), and keeps a card
// on screen (and rings again) until someone taps it. Tapping "Open table" on a locked screen asks for
// the PIN first, then goes straight to the table. The sound is synthesised with Web Audio, so it
// needs no file and works offline. Browsers only allow sound after the first tap on the page; staff
// always tap to sign in, so it is unlocked by the time an order arrives.
import { useCallback, useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import { BellRing, KeyRound, Receipt, Volume2, VolumeX, X } from "lucide-react"
import { api } from "./utils/api"
import { refreshLive } from "./store"
import { playChime, setSoundOn, soundOn, useSoundOn } from "./chime"
import { setAfterLogin } from "./afterLogin"

type QrEvent = { seq: number; at: string; kind: "order" | "items" | "bill"; tableId: string; tableName: string; orderNo: number; items: number }

/* ---------- Alerts ---------- */

const POLL_MS = 4000
const REPEAT_MS = 20_000
const MAX_REPEATS = 3

export default function QrAlerts({ signedIn }: { signedIn: boolean }) {
  const nav = useNavigate()
  const sound = useSoundOn()
  const [alerts, setAlerts] = useState<QrEvent[]>([])
  /** Table waiting for the PIN (locked screen). */
  const [waiting, setWaiting] = useState<string | null>(null)
  const signedInRef = useRef(signedIn)
  useEffect(() => { signedInRef.current = signedIn }, [signedIn])
  // Signed in: the table the PIN was asked for is opened by App, so forget it here.
  const [wasSignedIn, setWasSignedIn] = useState(signedIn)
  if (wasSignedIn !== signedIn) { setWasSignedIn(signedIn); if (signedIn) setWaiting(null) }
  const seq = useRef<number | undefined>(undefined)
  const repeats = useRef(0)

  const ring = useCallback((kind: "order" | "bill") => { if (soundOn()) playChime(kind) }, [])

  // Poll the server for new QR activity.
  useEffect(() => {
    let stop = false
    const tick = async () => {
      try {
        const q = seq.current === undefined ? "" : `?since=${seq.current}`
        const r = await api<{ ok?: boolean; seq: number; events: QrEvent[] }>(`/qr-activity${q}`)
        if (stop || r.ok === false) return // this device has never been signed in
        // The server restarted (its counter is lower): start again from its current position.
        if (seq.current !== undefined && r.seq < seq.current) { seq.current = r.seq; return }
        seq.current = r.seq
        if (r.events.length) {
          setAlerts((a) => [...a, ...r.events].slice(-6))
          repeats.current = 0
          ring(r.events.some((e) => e.kind !== "bill") ? "order" : "bill")
          if (signedInRef.current) void refreshLive()
        }
      } catch { /* offline for a moment: try again on the next tick */ }
    }
    void tick()
    const t = window.setInterval(() => void tick(), POLL_MS)
    return () => { stop = true; window.clearInterval(t) }
  }, [ring])

  // Ring again while nobody has tapped the alert.
  useEffect(() => {
    if (!alerts.length) return
    const t = window.setInterval(() => {
      if (repeats.current >= MAX_REPEATS) return
      repeats.current++
      ring(alerts.some((e) => e.kind !== "bill") ? "order" : "bill")
    }, REPEAT_MS)
    return () => window.clearInterval(t)
  }, [alerts, ring])

  const dismiss = (s: number) => setAlerts((a) => a.filter((x) => x.seq !== s))
  const open = (e: QrEvent) => {
    dismiss(e.seq)
    const to = `/pos?table=${encodeURIComponent(e.tableId)}`
    if (signedIn) return nav(to)
    setAfterLogin(to)
    setWaiting(e.tableName)
  }

  if (!alerts.length && !waiting) return null
  return (
    <div className="fixed right-4 top-4 z-[70] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2" role="alert" aria-live="assertive">
      {alerts.map((e) => {
        const bill = e.kind === "bill"
        const Icon = bill ? Receipt : BellRing
        return (
          <div key={e.seq} className="pop flex items-start gap-3 rounded-2xl border border-fuchsia-300/40 bg-[#1a1236]/95 p-3.5 text-white shadow-[0_0_40px_-8px_rgba(217,70,239,.9)] backdrop-blur">
            <span className="grid size-11 shrink-0 animate-pulse place-items-center rounded-xl bg-gradient-to-br from-sky-400 via-violet-500 to-fuchsia-500 shadow-[0_0_16px_-2px_rgba(139,92,246,.9)]">
              <Icon className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold uppercase tracking-wider text-fuchsia-200">
                {bill ? "Bill requested" : e.kind === "order" ? "New QR order" : "More items ordered"}
              </div>
              <div className="truncate text-lg font-bold leading-tight">{e.tableName}</div>
              <div className="text-sm text-violet-100">
                {bill ? `Order #${e.orderNo} wants to pay` : `Order #${e.orderNo} · ${e.items} item${e.items === 1 ? "" : "s"}`}
                {" · "}{new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </div>
              <button
                onClick={() => open(e)}
                className="mt-2 rounded-lg bg-gradient-to-r from-violet-500 to-fuchsia-500 px-3 py-1.5 text-sm font-semibold text-white transition hover:brightness-110 active:scale-95"
              >
                {signedIn ? "Open table" : "Log in & open table"}
              </button>
            </div>
            <button onClick={() => dismiss(e.seq)} aria-label="Dismiss" className="rounded-lg p-1 text-violet-200 hover:bg-white/10 hover:text-white">
              <X className="size-4" />
            </button>
          </div>
        )
      })}
      {waiting && !signedIn && (
        <div className="pop flex items-center gap-3 rounded-2xl border border-violet-300/40 bg-[#1a1236]/95 p-3 text-sm text-white shadow-lg">
          <KeyRound className="size-5 shrink-0 text-fuchsia-300" />
          <span className="flex-1">Enter your PIN — <b>{waiting}</b> opens right after.</span>
          <button onClick={() => { setAfterLogin(null); setWaiting(null) }} aria-label="Cancel" className="rounded-lg p-1 text-violet-200 hover:bg-white/10"><X className="size-4" /></button>
        </div>
      )}
      {!sound && (
        <div className="rounded-xl border border-amber-300/40 bg-amber-950/90 px-3 py-2 text-xs text-amber-100">
          Sound is off on this device — turn it on with the speaker button in the side menu.
        </div>
      )}
    </div>
  )
}

/** Speaker button for the side menu: sound on/off for QR alerts on this device (plays a test chime when turned on). */
export function SoundToggle() {
  const on = useSoundOn()
  const Icon = on ? Volume2 : VolumeX
  return (
    <button
      onClick={() => { setSoundOn(!on); if (!on) playChime("order") }}
      title={on ? "QR order sound is on — tap to mute this device" : "QR order sound is off — tap to turn it on"}
      aria-label={on ? "Mute QR order sound" : "Turn on QR order sound"}
      className={`grid size-9 shrink-0 place-items-center rounded-xl border transition active:scale-95 ${
        on ? "border-violet-300/25 bg-white/[.06] text-violet-100 hover:bg-white/10" : "border-amber-300/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
      }`}
    >
      <Icon className="size-4" />
    </button>
  )
}
