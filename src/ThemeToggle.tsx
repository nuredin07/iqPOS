import { Moon, Sun } from "lucide-react"
import { setTheme, useTheme } from "./theme"

/** Sun / moon button: switches this device between the dark and the light theme. */
export default function ThemeToggle({ className = "" }: { className?: string }) {
  const theme = useTheme()
  const light = theme === "light"
  const Icon = light ? Moon : Sun
  return (
    <button
      onClick={() => setTheme(light ? "dark" : "light")}
      title={light ? "Switch to dark mode" : "Switch to light mode"}
      aria-label={light ? "Switch to dark mode" : "Switch to light mode"}
      className={`grid size-9 shrink-0 place-items-center rounded-xl border border-violet-300/25 bg-white/[.06] text-violet-100 transition hover:bg-white/10 active:scale-95 ${className}`}
    >
      <Icon className="size-4" />
    </button>
  )
}
