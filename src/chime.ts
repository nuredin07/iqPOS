// QR alert sound: on/off per device, and the chime itself (Web Audio, no sound file needed).
import { useSyncExternalStore } from "react"

/* ---------- Sound on/off (per device) ---------- */

const SOUND_KEY = "qr-sound"
const soundListeners = new Set<() => void>()
export const soundOn = () => localStorage.getItem(SOUND_KEY) !== "off"
export function setSoundOn(on: boolean) {
  localStorage.setItem(SOUND_KEY, on ? "on" : "off")
  soundListeners.forEach((l) => l())
}
const subscribeSound = (cb: () => void) => { soundListeners.add(cb); return () => { soundListeners.delete(cb) } }
export const useSoundOn = () => useSyncExternalStore(subscribeSound, soundOn)

/* ---------- The chime ---------- */

let ctx: AudioContext | null = null
function audio() {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    ctx = new AC()
  }
  if (ctx.state === "suspended") void ctx.resume()
  return ctx
}
// Unlock audio on the first tap or key press (browser autoplay rules).
if (typeof window !== "undefined") {
  const unlock = () => { audio() }
  window.addEventListener("pointerdown", unlock, { passive: true })
  window.addEventListener("keydown", unlock)
}

/** A loud, bright bell: each note is a fundamental plus overtones, compressed so it carries over café noise. */
export function playChime(kind: "order" | "bill" = "order") {
  const ac = audio()
  if (!ac) return
  const out = ac.createDynamicsCompressor()
  out.threshold.value = -18; out.knee.value = 6; out.ratio.value = 6
  const master = ac.createGain()
  master.gain.value = 1
  out.connect(master).connect(ac.destination)

  // Order: rising three-note "ding-ding-ding", twice. Bill: falling two-note "ding-dong", three times.
  const notes = kind === "order" ? [880, 1175, 1568, 0, 880, 1175, 1568] : [1319, 988, 0, 1319, 988, 0, 1319, 988]
  const step = kind === "order" ? 0.16 : 0.32
  const t0 = ac.currentTime + 0.02
  notes.forEach((f, i) => {
    if (!f) return
    const t = t0 + i * step
    for (const [mult, vol, type] of [[1, 0.9, "sine"], [2, 0.35, "triangle"], [3, 0.15, "sine"]] as const) {
      const o = ac.createOscillator(), g = ac.createGain()
      o.type = type
      o.frequency.value = f * mult
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(vol, t + 0.008)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9)
      o.connect(g).connect(out)
      o.start(t); o.stop(t + 0.95)
    }
  })
  navigator.vibrate?.(kind === "order" ? [250, 120, 250] : [400])
}
