import { useCallback, useEffect, useState, type FormEvent } from "react"
import { Check, Copy, Eye, EyeOff, KeyRound, LogOut, Pencil, Plus, Shield, Store, Trash2, X } from "lucide-react"
import { btn, btn2, card, chip, chipOn, input } from "./ui"

type Role = "owner" | "manager" | "waiter"
type Cafe = { id: string; name: string; slug: string; active: boolean; owners: number; managers: number; waiters: number }
type Member = { id: string; name: string; role: Role; active: boolean; pin: string | null }

// Own client (not utils/api) so an admin 401 never triggers the staff logout handler.
async function call<T = unknown>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`/api/admin${path}`, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data?.error ?? `Request failed (${res.status})`), { status: res.status })
  return data as T
}

const roleLabel: Record<Role, string> = { owner: "Owner", manager: "Manager", waiter: "Waiter" }
const toSlug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 41)

export default function Admin() {
  const [state, setState] = useState<"loading" | "out" | "in">("loading")
  const [pinReveal, setPinReveal] = useState(false)

  useEffect(() => {
    call<{ pinReveal: boolean }>("/session")
      .then((r) => { setPinReveal(r.pinReveal); setState("in") })
      .catch(() => setState("out"))
  }, [])

  return (
    <div className="min-h-screen bg-[#07060f] bg-[radial-gradient(60rem_40rem_at_85%_-10%,rgba(124,92,255,.18),transparent_60%)] text-violet-50 [color-scheme:dark]">
      {state === "loading" ? null : state === "out" ? (
        <AdminLogin onIn={(r) => { setPinReveal(r); setState("in") }} />
      ) : (
        <Panel pinReveal={pinReveal} onOut={async () => { await call("/logout", "POST").catch(() => {}); setState("out") }} onExpired={() => setState("out")} />
      )}
    </div>
  )
}

function AdminLogin({ onIn }: { onIn: (pinReveal: boolean) => void }) {
  const [pw, setPw] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr("")
    try { onIn((await call<{ pinReveal: boolean }>("/login", "POST", { password: pw })).pinReveal) }
    catch (x) { setErr((x as Error).message); setPw("") }
    finally { setBusy(false) }
  }
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className={`${card} pop w-full max-w-xs space-y-4 p-6 text-center`}>
        <div className="mx-auto grid size-14 place-items-center rounded-full bg-gradient-to-br from-violet-400 via-indigo-600 to-fuchsia-700 shadow-[0_0_30px_-4px_rgba(139,92,246,.9)]">
          <Shield className="size-6 text-white" />
        </div>
        <div>
          <h1 className="text-lg font-semibold text-white">Admin panel</h1>
          <p className="text-sm text-violet-200/60">Manage cafés, staff and PINs</p>
        </div>
        <input className={`${input} w-full`} type="password" autoFocus autoComplete="current-password" placeholder="Admin password" value={pw} onChange={(e) => setPw(e.target.value)} />
        {err && <p className="text-sm text-rose-300">{err}</p>}
        <button className={`${btn} w-full`} disabled={!pw || busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </div>
  )
}

function Panel({ pinReveal, onOut, onExpired }: { pinReveal: boolean; onOut: () => void; onExpired: () => void }) {
  const [cafes, setCafes] = useState<Cafe[]>([])
  const [sel, setSel] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [err, setErr] = useState("")

  const guard = useCallback((e: unknown) => {
    if ((e as { status?: number }).status === 401) onExpired()
    else setErr((e as Error).message)
  }, [onExpired])

  const load = useCallback(() => call<Cafe[]>("/cafes").then((list) => {
    setCafes(list)
    setSel((s) => s ?? list[0]?.id ?? null)
  }, guard), [guard])
  useEffect(() => {
    call<Cafe[]>("/cafes").then((list) => {
      setCafes(list)
      setSel((s) => s ?? list[0]?.id ?? null)
    }, guard)
  }, [guard])

  const cafe = cafes.find((c) => c.id === sel)

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4 p-4 md:flex-row md:p-6">
      <aside className="space-y-3 md:w-72 md:shrink-0">
        <div className="flex items-center gap-2 px-1">
          <Shield className="size-5 text-violet-300" />
          <h1 className="flex-1 font-semibold text-white">Admin</h1>
          <button className={btn2} onClick={onOut}><LogOut className="size-4" />Sign out</button>
        </div>
        <div className={`${card} p-2`}>
          {cafes.map((c) => (
            <button key={c.id} onClick={() => { setSel(c.id); setAdding(false) }}
              className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition ${c.id === sel && !adding ? "bg-violet-500/25" : "hover:bg-white/5"}`}>
              <Store className="size-4 shrink-0 text-violet-300" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-white">{c.name}</span>
                <span className="block truncate font-mono text-xs text-violet-200/60">{c.slug}</span>
              </span>
              <span className="text-xs tabular-nums text-violet-200/50" title="Active owners · managers · waiters">{c.owners}·{c.managers}·{c.waiters}</span>
            </button>
          ))}
          {!cafes.length && <p className="px-3 py-4 text-sm text-violet-200/50">No cafés yet.</p>}
          <button className={`${btn2} mt-2 w-full`} onClick={() => setAdding(true)}><Plus className="size-4" />Add café</button>
        </div>
        {err && <p className="px-1 text-sm text-rose-300">{err} <button className="underline" onClick={() => setErr("")}>dismiss</button></p>}
      </aside>

      <main className="min-w-0 flex-1">
        {adding ? (
          <NewCafe onCancel={() => setAdding(false)} onCreated={async (id) => { setAdding(false); setSel(id); await load() }} onError={guard} />
        ) : cafe ? (
          <CafeDetail key={cafe.id} cafe={cafe} pinReveal={pinReveal} onChanged={load} onError={guard} />
        ) : null}
      </main>
    </div>
  )
}

function NewCafe({ onCancel, onCreated, onError }: { onCancel: () => void; onCreated: (id: string) => void; onError: (e: unknown) => void }) {
  const [name, setName] = useState(""), [slug, setSlug] = useState(""), [touched, setTouched] = useState(false), [busy, setBusy] = useState(false)
  const code = touched ? slug : toSlug(name)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true)
    try { onCreated((await call<{ id: string }>("/cafes", "POST", { name, slug: code })).id) }
    catch (x) { onError(x) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} className={`${card} page-in space-y-4 p-5`}>
      <h2 className="text-lg font-semibold text-white">New café</h2>
      <label className="block space-y-1">
        <span className="text-sm text-violet-200/70">Café name</span>
        <input className={`${input} w-full`} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Blue Moon Coffee" />
      </label>
      <label className="block space-y-1">
        <span className="text-sm text-violet-200/70">Business code: staff type this once on each device</span>
        <input className={`${input} w-full font-mono`} value={code} onChange={(e) => { setTouched(true); setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "")) }} placeholder="blue-moon" />
      </label>
      <div className="flex gap-2">
        <button className={btn} disabled={busy || !name.trim() || code.length < 2}>Create café</button>
        <button type="button" className={btn2} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}

function CopyCode({ code }: { code: string }) {
  const [done, setDone] = useState(false)
  return (
    <button className={btn2} title="Copy business code" onClick={async () => { await navigator.clipboard.writeText(code); setDone(true); setTimeout(() => setDone(false), 1200) }}>
      {done ? <Check className="size-4" /> : <Copy className="size-4" />}
    </button>
  )
}

function CafeDetail({ cafe, pinReveal, onChanged, onError }: { cafe: Cafe; pinReveal: boolean; onChanged: () => void; onError: (e: unknown) => void }) {
  const [staff, setStaff] = useState<Member[]>([])
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(cafe.name), [slug, setSlug] = useState(cafe.slug)
  const [showPins, setShowPins] = useState(false)

  const load = useCallback(() => call<Member[]>(`/cafes/${cafe.id}/staff`).then(setStaff, onError), [cafe.id, onError])
  useEffect(() => { call<Member[]>(`/cafes/${cafe.id}/staff`).then(setStaff, onError) }, [cafe.id, onError])

  const saveCafe = async () => {
    if (slug !== cafe.slug && !confirm(`Change the business code from "${cafe.slug}" to "${slug}"?\n\nDevices connected with the old code will have to reconnect with the new one.`)) return
    try {
      await call(`/cafes/${cafe.id}`, "PATCH", { ...(name !== cafe.name && { name }), ...(slug !== cafe.slug && { slug }) })
      setEditing(false); onChanged()
    } catch (e) { onError(e) }
  }

  const update = async (m: Member, patch: Partial<Pick<Member, "name" | "role" | "active">> & { pin?: string }) => {
    try { await call(`/cafes/${cafe.id}/staff/${m.id}`, "PATCH", patch); await load(); onChanged() } catch (e) { onError(e) }
  }
  const remove = async (m: Member) => {
    if (!confirm(`Delete ${m.name} from ${cafe.name}?

They are signed out and can't log in any more. Orders they took stay in the history.`)) return
    try { await call(`/cafes/${cafe.id}/staff/${m.id}`, "DELETE"); await load(); onChanged() } catch (e) { onError(e) }
  }

  return (
    <div className="page-in space-y-4">
      <section className={`${card} p-5`}>
        {editing ? (
          <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1"><span className="block text-xs text-violet-200/60">Name</span><input className={input} value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="space-y-1"><span className="block text-xs text-violet-200/60">Business code</span><input className={`${input} font-mono`} value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} /></label>
            <button className={btn} disabled={!name.trim() || slug.length < 2} onClick={saveCafe}>Save</button>
            <button className={btn2} onClick={() => { setEditing(false); setName(cafe.name); setSlug(cafe.slug) }}>Cancel</button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-4">
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-xl font-semibold text-white">{cafe.name}</h2>
              <p className="text-sm text-violet-200/60">{cafe.owners} owner{cafe.owners === 1 ? "" : "s"} · {cafe.managers} manager{cafe.managers === 1 ? "" : "s"} · {cafe.waiters} waiter{cafe.waiters === 1 ? "" : "s"}</p>
            </div>
            <div className="rounded-2xl border border-violet-400/30 bg-violet-500/10 px-4 py-2">
              <span className="block text-[11px] uppercase tracking-wider text-violet-200/60">Business code</span>
              <span className="font-mono text-lg text-white">{cafe.slug}</span>
            </div>
            <CopyCode code={cafe.slug} />
            <button className={btn2} onClick={() => setEditing(true)}><Pencil className="size-4" />Edit</button>
          </div>
        )}
      </section>

      <AddStaff cafeId={cafe.id} onAdded={async () => { await load(); onChanged() }} onError={onError} />

      <section className={card}>
        <div className="flex items-center gap-2 border-b border-white/10 px-5 py-3">
          <h3 className="flex-1 font-medium text-white">Staff</h3>
          {pinReveal && (
            <button className={btn2} onClick={() => setShowPins((v) => !v)}>
              {showPins ? <EyeOff className="size-4" /> : <Eye className="size-4" />}{showPins ? "Hide PINs" : "Show PINs"}
            </button>
          )}
        </div>
        {!pinReveal && (
          <p className="border-b border-white/10 px-5 py-2 text-xs text-amber-200/80">
            PIN viewing is off. Run <code className="font-mono">npm run admin:setup</code> (see README). You can still change PINs.
          </p>
        )}
        <div className="divide-y divide-white/5">
          {staff.map((m) => <StaffRow key={m.id} m={m} pinReveal={pinReveal} showPin={showPins} onUpdate={(p) => update(m, p)} onDelete={() => remove(m)} />)}
          {!staff.length && <p className="px-5 py-6 text-sm text-violet-200/50">No staff yet. Add the owner first.</p>}
        </div>
      </section>
    </div>
  )
}

function AddStaff({ cafeId, onAdded, onError }: { cafeId: string; onAdded: () => void; onError: (e: unknown) => void }) {
  const [name, setName] = useState(""), [role, setRole] = useState<Role>("waiter"), [pin, setPin] = useState(""), [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true)
    try { await call(`/cafes/${cafeId}/staff`, "POST", { name, role, pin }); setName(""); setPin(""); onAdded() }
    catch (x) { onError(x) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} className={`${card} flex flex-wrap items-center gap-2 p-4`}>
      <div className="flex gap-1">
        {(["owner", "manager", "waiter"] as Role[]).map((r) => (
          <button type="button" key={r} className={r === role ? chipOn : chip} onClick={() => setRole(r)}>{roleLabel[r]}</button>
        ))}
      </div>
      <input className={`${input} min-w-40 flex-1`} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <input className={`${input} w-28 font-mono tracking-widest`} inputMode="numeric" maxLength={4} placeholder="PIN" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
      <button className={btn} disabled={busy || !name.trim() || pin.length !== 4}><Plus className="size-4" />Add {roleLabel[role].toLowerCase()}</button>
    </form>
  )
}

function StaffRow({ m, pinReveal, showPin, onUpdate, onDelete }: { m: Member; pinReveal: boolean; showPin: boolean; onUpdate: (p: Partial<Pick<Member, "name" | "role" | "active">> & { pin?: string }) => Promise<void>; onDelete: () => void }) {
  const [pinEdit, setPinEdit] = useState<string | null>(null)
  const [nameEdit, setNameEdit] = useState<string | null>(null)

  const pinCell = !pinReveal ? "••••" : m.pin === null ? null : showPin ? m.pin : "••••"

  return (
    <div className={`flex flex-wrap items-center gap-3 px-5 py-3 ${m.active ? "" : "opacity-50"}`}>
      <div className="min-w-40 flex-1">
        {nameEdit !== null ? (
          <form className="flex gap-1" onSubmit={async (e) => { e.preventDefault(); if (nameEdit.trim()) await onUpdate({ name: nameEdit }); setNameEdit(null) }}>
            <input className={`${input} py-1`} autoFocus value={nameEdit} onChange={(e) => setNameEdit(e.target.value)} />
            <button className={btn2} title="Save"><Check className="size-4" /></button>
            <button type="button" className={btn2} title="Cancel" onClick={() => setNameEdit(null)}><X className="size-4" /></button>
          </form>
        ) : (
          <button className="group flex items-center gap-1.5 text-left font-medium text-white" onClick={() => setNameEdit(m.name)}>
            {m.name}<Pencil className="size-3 opacity-0 transition group-hover:opacity-60" />
            {!m.active && <span className="ml-1 text-xs font-normal text-rose-300">disabled</span>}
          </button>
        )}
      </div>

      <select className={`${input} py-1.5`} value={m.role} onChange={(e) => onUpdate({ role: e.target.value as Role })}>
        <option value="owner">Owner</option><option value="manager">Manager</option><option value="waiter">Waiter</option>
      </select>

      {pinEdit !== null ? (
        <form className="flex gap-1" onSubmit={async (e) => { e.preventDefault(); if (/^\d{4}$/.test(pinEdit)) { await onUpdate({ pin: pinEdit }); setPinEdit(null) } }}>
          <input className={`${input} w-20 py-1 font-mono tracking-widest`} autoFocus inputMode="numeric" maxLength={4} placeholder="New" value={pinEdit} onChange={(e) => setPinEdit(e.target.value.replace(/\D/g, ""))} />
          <button className={btn2} disabled={pinEdit.length !== 4} title="Save PIN"><Check className="size-4" /></button>
          <button type="button" className={btn2} title="Cancel" onClick={() => setPinEdit(null)}><X className="size-4" /></button>
        </form>
      ) : (
        <div className="flex items-center gap-1">
          {pinCell === null
            ? <span className="w-20 text-xs text-violet-200/50" title="Set before PIN viewing was enabled. Set a new PIN to make it viewable.">hidden</span>
            : <span className="w-20 font-mono text-lg tracking-[.3em] text-white">{pinCell}</span>}
          <button className={btn2} onClick={() => setPinEdit("")}><KeyRound className="size-4" />Change PIN</button>
        </div>
      )}

      <button className={btn2} onClick={() => onUpdate({ active: !m.active })}>{m.active ? "Disable" : "Enable"}</button>
      <button className={`${btn2} px-2.5 hover:border-rose-400/30 hover:bg-rose-500/15 hover:text-rose-300`} title={`Delete ${m.name}`} aria-label={`Delete ${m.name}`} onClick={onDelete}><Trash2 className="size-4" /></button>
    </div>
  )
}
