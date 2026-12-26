
import { lazy, Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import {
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom"
import {
  Armchair,
  BarChart3,
  ClipboardList,
  CloudOff,
  CloudUpload,
  Lock,
  QrCode,
  ShoppingBag,
  UtensilsCrossed,
  Users,
  X,
  type LucideIcon,
} from "lucide-react"

import { api } from "./utils/api"
import { autoLockMinutes, dismissRefused, logout, refreshLive, useMe, useSyncStatus, type Role } from "./store"
import Login from "./Login"
import Tables from "./Tables"
import Pos from "./Pos"
import QrAlerts, { SoundToggle } from "./QrAlerts"
import ThemeToggle from "./ThemeToggle"
import { takeAfterLogin } from "./afterLogin"
// Less-used screens load on first visit, so the POS starts faster on tablets.
const Menu = lazy(() => import("./Menu"))
const Orders = lazy(() => import("./orders"))
const Qr = lazy(() => import("./Qr"))
const Staff = lazy(() => import("./Staff"))
const Customer = lazy(() => import("./Customer"))
const Admin = lazy(() => import("./Admin"))
const Reports = lazy(() => import("./Reports"))



const ALL: Role[] = ["owner", "manager", "waiter"]
const MGR: Role[] = ["owner", "manager"]

const links: [string, string, LucideIcon, Role[]][] = [
  ["/", "Tables", Armchair, ALL],
  ["/pos", "POS", ShoppingBag, ALL],
  ["/menu", "Menu", UtensilsCrossed, MGR],
  ["/orders", "Orders", ClipboardList, MGR],
  ["/reports", "Report", BarChart3, MGR],
  ["/qr", "QR codes", QrCode, MGR],
  ["/staff", "Staff", Users, ["owner"]],
]

function DatabaseTest() {
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState(
    "Checking MySQL connection..."
  )
  const [success, setSuccess] = useState(false)

  useEffect(() => {
    let cancelled = false

    async function testConnection() {
      setLoading(true)
      setSuccess(false)
      setMessage("Checking MySQL connection...")

      try {
        // Test the database through the API using the cafe_tables table.
        await api("/health")
        const data = await api<unknown[]>("/tables")

        if (!cancelled) {
          setSuccess(true)
          setMessage(
          `MySQL is working! Found ${data?.length ?? 0} café table(s).`
            )
        }
      } catch (err) {
        console.error("Database connection error:", err)

        if (!cancelled) {
          setMessage(
            err instanceof Error
              ? `Connection error: ${err.message}`
              : "An unexpected error occurred. Check the browser console."
          )
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    testConnection()

    return () => {
      cancelled = true
    }
  }, [])


  
  // Compact status line in the side menu (it used to be a large box above the floor plan).
  return (
    <div
      className="flex min-w-0 shrink-0 items-start gap-2 px-3 py-1 text-xs"
      title={`${message}${!loading && !success ? " — open the browser console (F12) for details." : ""}`}
    >
      <span
        className={`mt-1 size-2 shrink-0 rounded-full ${
          loading ? "animate-pulse bg-stone-500" : success ? "bg-sky-400" : "bg-rose-500"
        }`}
      />
      <span className={`min-w-0 ${loading || success ? "truncate text-violet-200/90" : "text-rose-300"}`}>
        {loading ? "Checking MySQL…" : success ? "MySQL connected" : message}
      </span>
    </div>
  )
}

const Only = ({
  roles,
  children,
}: {
  roles: Role[]
  children: ReactNode
}) => {
  const me = useMe()

  return me && roles.includes(me.role) ? (
    <>{children}</>
  ) : (
    <Navigate to="/" replace />
  )
}

// Re-render when the auto-lock setting changes (stored per device).
const subscribeLock = (cb: () => void) => {
  window.addEventListener("storage", cb)
  const t = window.setInterval(cb, 2000)
  return () => { window.removeEventListener("storage", cb); window.clearInterval(t) }
}

/** "All changes saved" / "3 changes waiting…", and any change the server refused. */
function SyncStatus() {
  const st = useSyncStatus()
  return (
    <>
      <div className="flex min-w-0 shrink-0 items-start gap-2 px-3 py-1 text-xs" title={st.error || undefined}>
        {st.failing
          ? <CloudOff className="mt-px size-3.5 shrink-0 text-amber-400" />
          : st.pending
            ? <CloudUpload className="mt-px size-3.5 shrink-0 animate-pulse text-sky-400" />
            : <span className="mt-1 size-2 shrink-0 rounded-full bg-sky-400" />}
        <span className={`min-w-0 ${st.failing ? "text-amber-300" : "text-violet-200/90"}`}>
          {st.failing
            ? `${st.pending} change${st.pending === 1 ? "" : "s"} not saved yet: ${st.error}. Retrying…`
            : st.pending ? `Saving ${st.pending} change${st.pending === 1 ? "" : "s"}…` : "All changes saved"}
        </span>
      </div>
      {st.refused && (
        <div role="alert" className="fixed bottom-4 left-1/2 z-[60] flex max-w-lg -translate-x-1/2 items-start gap-3 rounded-2xl border border-rose-400/40 bg-rose-950/95 px-4 py-3 text-sm text-rose-50 shadow-2xl">
          <span className="flex-1"><b>Not saved:</b> {st.refused}</span>
          <button onClick={dismissRefused} aria-label="Dismiss"><X className="size-4" /></button>
        </div>
      )}
    </>
  )
}

function Shell() {
  const me = useMe()
  const { pathname } = useLocation()
  const nav = useNavigate()

  const lockMin = useSyncExternalStore(subscribeLock, autoLockMinutes)
  const meId = me?.id
  useEffect(() => {
    if (!meId || !lockMin) return
    const ms = lockMin * 60_000

    let t = window.setTimeout(logout, ms)

    const reset = () => {
      window.clearTimeout(t)
      t = window.setTimeout(logout, ms)
    }

    window.addEventListener("pointerdown", reset)
    window.addEventListener("keydown", reset)

    return () => {
      window.clearTimeout(t)
      window.removeEventListener("pointerdown", reset)
      window.removeEventListener("keydown", reset)
    }
  }, [meId, lockMin])

  // Keep every screen current with MySQL: QR orders and other devices' changes show up within seconds.
  const signedIn = !!me
  useEffect(() => {
    if (!signedIn) return
    const tick = () => { if (document.visibilityState === "visible") void refreshLive() }
    tick()
    const t = window.setInterval(tick, 5000)
    document.addEventListener("visibilitychange", tick)
    window.addEventListener("focus", tick)
    return () => {
      window.clearInterval(t)
      document.removeEventListener("visibilitychange", tick)
      window.removeEventListener("focus", tick)
    }
  }, [signedIn])

  // Signed in after tapping a QR alert on the locked screen: go straight to that table.
  useEffect(() => {
    if (!meId) return
    const to = takeAfterLogin()
    if (to) nav(to, { replace: true })
  }, [meId, nav])

  // Alerts stay mounted (same position) through Lock and login, so they keep ringing on the PIN screen.
  if (!me) return <><Login /><QrAlerts signedIn={false} /></>

  return (
    // A fixed frame exactly the height of the screen: full-screen pages (Tables, POS, Menu) fill the space
    // left and never make the window scroll; longer pages scroll inside <main> only.
    <>
    <div className="flex h-dvh flex-col overflow-hidden pt-[env(safe-area-inset-top)] text-stone-900 md:flex-row">
      <nav className="relative flex shrink-0 items-center gap-1 overflow-x-auto border-b border-white/10 bg-[#0d0a1f] bg-[radial-gradient(120%_50%_at_0%_0%,rgba(139,92,246,.22),transparent_60%),radial-gradient(100%_40%_at_100%_100%,rgba(217,70,239,.12),transparent_60%)] p-2 text-violet-100 md:w-64 md:flex-col md:items-stretch md:overflow-y-auto md:border-b-0 md:border-r md:p-3 lg:w-72">
        {/* Brand header */}
        <div className="brand-head relative flex shrink-0 items-center gap-4 overflow-hidden px-1 md:-mx-3 md:-mt-3 md:mb-4 md:border-b md:border-white/10 md:bg-[radial-gradient(90%_120%_at_100%_0%,rgba(59,130,246,.25),transparent_60%),linear-gradient(135deg,#1c1240,#0d0a1f)] md:px-5 md:py-5">
          <div className="shrink-0 rounded-full bg-gradient-to-br from-sky-400 via-violet-500 to-fuchsia-500 p-[3px] shadow-[0_0_28px_-4px_rgba(139,92,246,.95)]">
            <img src="/iqpos-mark.png" alt="iqPOS" className="size-10 rounded-full ring-2 ring-[#0d0a1f] md:size-[72px]" />
          </div>
          <div className="hidden h-14 w-px shrink-0 bg-white/15 md:block" />
          <div className="hidden min-w-0 md:block">
            <div className="text-[28px] font-bold leading-none tracking-tight text-white">
              iq<span className="bg-gradient-to-r from-sky-400 via-violet-400 to-fuchsia-400 bg-clip-text text-transparent">POS</span>
            </div>
            <div className="mt-1.5 text-xs italic text-violet-200/70">Powered by Grafiq</div>
          </div>
        </div>

        <div className="hidden px-3 pb-2 text-xs font-semibold uppercase tracking-[.18em] text-violet-400 md:block">Menu</div>

        {links
          .filter((link) => link[3].includes(me.role))
          .map(([to, label, Icon]) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              className={({ isActive }) =>
                `group relative flex shrink-0 items-center gap-3 rounded-2xl border px-2 py-1.5 text-sm font-semibold transition-all md:mb-1 md:ml-3 md:gap-5 md:text-base ${
                  isActive
                    ? "border-violet-500/60 bg-gradient-to-r from-violet-600/45 via-violet-700/25 to-violet-900/20 text-white shadow-[0_0_24px_-8px_rgba(139,92,246,.9)]"
                    : "border-transparent text-violet-50/90 hover:bg-white/[.05] hover:text-white"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && <span className="absolute -left-4 top-1/2 hidden h-10 w-1.5 -translate-y-1/2 rounded-full bg-gradient-to-b from-violet-400 to-fuchsia-500 shadow-[0_0_10px_rgba(168,85,247,.9)] md:block" />}
                  <span className={`grid size-9 shrink-0 place-items-center rounded-xl transition-colors md:size-11 ${
                    isActive ? "bg-gradient-to-br from-sky-400 via-violet-500 to-fuchsia-500 text-white shadow-[0_0_16px_-2px_rgba(139,92,246,.9)]" : "bg-white/[.07] text-violet-100 group-hover:bg-white/10"
                  }`}>
                    <Icon className="size-5" strokeWidth={1.75} />
                  </span>
                  {label}
                </>
              )}
            </NavLink>
          ))}

        <div className="ml-auto flex shrink-0 items-center gap-2 md:ml-0 md:mt-auto md:flex-col md:items-stretch md:gap-2.5 md:pt-4">
          <div className="hidden rounded-xl border border-white/10 bg-black/20 py-1.5 md:block">
            <SyncStatus />
            <DatabaseTest />
          </div>

          {/* Signed-in person + lock */}
          <div className="flex items-center gap-2 md:rounded-2xl md:border md:border-white/10 md:bg-white/[.04] md:p-2">
            <div className="hidden size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-violet-500 to-fuchsia-600 text-sm font-bold text-white md:grid">
              {me.name.trim().split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase()}
            </div>
            <div className="hidden min-w-0 flex-1 md:block">
              <div className="truncate text-sm font-semibold text-white">{me.name}</div>
              <div className="text-xs capitalize text-violet-200/80">{me.role}</div>
            </div>
            <ThemeToggle />
            <SoundToggle />
            <button
              onClick={logout}
              title="Lock the screen — the next person signs in with their PIN"
              className="group flex shrink-0 items-center gap-2 rounded-xl border border-violet-300/25 bg-gradient-to-br from-violet-500/25 to-fuchsia-500/20 px-3 py-2 text-sm font-semibold text-white transition-all hover:border-fuchsia-300/50 hover:from-violet-500/45 hover:to-fuchsia-500/35 hover:shadow-[0_0_18px_-4px_rgba(217,70,239,.8)] active:scale-95"
            >
              <Lock className="size-4 transition-transform group-hover:-rotate-12" />
              Lock
            </button>
          </div>
        </div>
      </nav>

      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto p-3 md:p-4">
        <div key={pathname} className="page-in flex min-h-full flex-col md:h-full">
          <Suspense fallback={<div className="grid flex-1 place-items-center text-sm text-stone-500">Loading…</div>}>
            <Outlet />
          </Suspense>
        </div>
      </main>
    </div>
    <QrAlerts signedIn />
    </>
  )
}

export default function App() {
  return (
    <Suspense fallback={<div className="grid min-h-dvh place-items-center text-sm text-stone-500">Loading…</div>}>
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Tables />} />
        <Route path="pos" element={<Pos />} />

        <Route
          path="menu"
          element={
            <Only roles={MGR}>
              <Menu />
            </Only>
          }
        />

        <Route
          path="orders"
          element={
            <Only roles={MGR}>
              <Orders />
            </Only>
          }
        />

        <Route
          path="qr"
          element={
            <Only roles={MGR}>
              <Qr />
            </Only>
          }
        />

        <Route
          path="reports"
          element={
            <Only roles={MGR}>
              <Reports />
            </Only>
          }
        />

        <Route
          path="staff"
          element={
            <Only roles={["owner"]}>
              <Staff />
            </Only>
          }
        />
      </Route>

      <Route path="/t/:tableId" element={<Customer />} />
      <Route path="/admin" element={<Admin />} />
    </Routes>
    </Suspense>
  )
}
