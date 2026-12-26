// Light / dark theme, chosen per device. The class on <html> is set by a tiny script in index.html before
// the app loads (no flash of the wrong theme); the light colours live in index.css under html.light.
import { useSyncExternalStore } from "react"

export type Theme = "dark" | "light"
const KEY = "theme"
const listeners = new Set<() => void>()

export const getTheme = (): Theme => (localStorage.getItem(KEY) === "light" ? "light" : "dark")

export function setTheme(t: Theme) {
  localStorage.setItem(KEY, t)
  document.documentElement.classList.toggle("light", t === "light")
  document.documentElement.classList.toggle("dark", t === "dark")
  listeners.forEach((l) => l())
}

const subscribe = (cb: () => void) => {
  listeners.add(cb)
  // Another tab changed it.
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) setTheme(getTheme()) }
  window.addEventListener("storage", onStorage)
  return () => { listeners.delete(cb); window.removeEventListener("storage", onStorage) }
}

export const useTheme = () => useSyncExternalStore(subscribe, getTheme)
