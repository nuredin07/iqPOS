import { useEffect, useState, type FormEvent } from "react"
import { Check, KeyRound, Loader2, Pencil, Power, Shield, Trash2, UserPlus, Users, X } from "lucide-react"
import { addStaff, autoLockMinutes, deleteStaff, reloadStaff, setAutoLockMinutes, setPin, toggleStaff, updateStaff, useMe, useStore, type Role } from "./store"
import { btn, btn2, card, chip, chipOn, input } from "./ui"

const ROLES: Role[] = ["owner", "manager", "waiter"]
const roleLabel: Record<Role, string> = { owner: "Owner", manager: "Manager", waiter: "Waiter" }
const roleBadge: Record<Role, string> = {
  owner: "border-amber-400/30 bg-amber-400/10 text-amber-200",
  manager: "border-sky-400/30 bg-sky-400/10 text-sky-200",
  waiter: "border-violet-400/30 bg-violet-500/10 text-violet-200",
}
const label = "mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-violet-200/50"
const pinInput = `${input} font-mono tracking-[.4em]`
const digits = (v: string) => v.replace(/\D/g, "").slice(0, 4)

type Feedback = { text: string; bad?: boolean } | null

export default function Staff() {
  const s = useStore(), me = useMe()!
  const [name, setName] = useState(""), [role, setRole] = useState<Role>("waiter"), [pin, setP] = useState("")
  const [adding, setAdding] = useState(false), [msg, setMsg] = useState<Feedback>(null)

  // Show the real list from MySQL as soon as the page opens.
  useEffect(() => { void reloadStaff() }, [])
  useEffect(() => {
    if (!msg) return
    const t = window.setTimeout(() => setMsg(null), msg.bad ? 7000 : 3500)
    return () => window.clearTimeout(t)
  }, [msg])

  const report = (err: string, ok: string) => setMsg(err ? { text: err, bad: true } : { text: ok })
  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim() || pin.length !== 4) return
    setAdding(true)
    const err = await addStaff(name.trim(), role, pin)
    setAdding(false)
    report(err, `${name.trim()} can now log in with their PIN.`)
    if (!err) { setName(""); setP("") }
  }

  // Deleted staff stay in the data only so old orders show their name; they are not part of the team.
  const team = s.staff.filter(u => !u.deleted)
  const active = team.filter(u => u.active).length
  const counts = ROLES.map(r => [r, team.filter(u => u.role === r && u.active).length] as const)
  const [lockMin, setLockMin] = useState(autoLockMinutes)

  return (
    <div className="mx-auto max-w-4xl space-y-5 text-violet-50">
      <header className={`${card} flex flex-wrap items-center justify-between gap-4 p-5`}>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Staff</h1>
          <p className="text-sm text-violet-200/50">Add employees, set their 4-digit PIN, and control who can log in.</p>
        </div>
        <div className="flex gap-2">
          <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-4 py-2.5">
            <Users className="size-4 text-violet-300" />
            <div className="leading-tight"><div className="text-lg font-semibold tabular-nums text-white">{active}</div><div className="text-[11px] uppercase tracking-wider text-violet-200/40">Active</div></div>
          </div>
          {counts.map(([r, n]) => (
            <div key={r} className="hidden items-center rounded-2xl border border-white/10 bg-white/5 px-4 py-2.5 sm:flex">
              <div className="leading-tight"><div className="text-lg font-semibold tabular-nums text-white">{n}</div><div className="text-[11px] uppercase tracking-wider text-violet-200/40">{roleLabel[r]}s</div></div>
            </div>
          ))}
        </div>
      </header>

      <form onSubmit={add} className={`${card} overflow-hidden`}>
        <div className="flex items-center gap-2 border-b border-white/10 px-5 py-3">
          <span className="grid size-7 place-items-center rounded-lg bg-violet-500/20 text-violet-200"><UserPlus className="size-4" /></span>
          <h2 className="font-semibold text-white">Add employee</h2>
        </div>
        <div className="grid gap-4 p-5 sm:grid-cols-[1fr_9rem]">
          <label>
            <span className={label}>Name</span>
            <input className={`${input} w-full`} placeholder="e.g. Ana" value={name} maxLength={80} onChange={e => setName(e.target.value)} />
          </label>
          <label>
            <span className={label}>PIN</span>
            <input className={`${pinInput} w-full`} inputMode="numeric" autoComplete="off" placeholder="••••" value={pin} onChange={e => setP(digits(e.target.value))} />
          </label>
          <div className="sm:col-span-2">
            <span className={label}>Role</span>
            <div className="flex flex-wrap items-center gap-2">
              {ROLES.map(r => <button type="button" key={r} className={r === role ? chipOn : chip} onClick={() => setRole(r)}>{roleLabel[r]}</button>)}
              <span className="text-xs text-violet-200/40">
                {role === "owner" ? "Full access, including staff, floor plan and menu." : role === "manager" ? "Menu, orders, refunds and QR codes." : "Tables and the POS."}
              </span>
              <button className={`${btn} ml-auto`} disabled={adding || !name.trim() || pin.length !== 4}>
                {adding ? <Loader2 className="size-4 animate-spin" /> : <UserPlus className="size-4" />}Add employee
              </button>
            </div>
          </div>
        </div>
      </form>

      {msg && (
        <p role="status" className={`pop rounded-2xl border p-3 text-sm ${msg.bad ? "border-rose-400/30 bg-rose-500/10 text-rose-200" : "border-sky-400/30 bg-sky-400/10 text-sky-200"}`}>{msg.text}</p>
      )}

      <section className={`${card} overflow-hidden`}>
        <div className="divide-y divide-white/5">
          {team.map(u => <StaffRow key={u.id} u={u} self={u.id === me.id} onResult={report} />)}
          {!team.length && <p className="flex items-center gap-2 p-6 text-sm text-violet-200/50"><Loader2 className="size-4 animate-spin" />Loading staff…</p>}
        </div>
      </section>

      <section className={`${card} flex flex-wrap items-center gap-3 p-5`}>
        <div className="mr-auto">
          <h2 className="font-semibold text-white">This device: lock after</h2>
          <p className="text-sm text-violet-200/80">How long this screen can be left unused before it asks for a PIN again.</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[[2, "2 min"], [5, "5 min"], [10, "10 min"], [30, "30 min"], [0, "Never"]].map(([m, l]) => (
            <button key={m} className={lockMin === m ? chipOn : chip} onClick={() => { setAutoLockMinutes(Number(m)); setLockMin(Number(m)) }}>{l}</button>
          ))}
        </div>
      </section>

      <p className="flex items-start gap-1.5 text-xs text-violet-200/80">
        <Shield className="mt-px size-3.5 shrink-0" />
        Each active employee needs a different PIN. Changes are saved straight to the database and also appear in the admin panel. Disabled or deleted staff are signed out immediately.
      </p>
    </div>
  )
}

function StaffRow({ u, self, onResult }: {
  u: { id: string; name: string; role: Role; active: boolean }; self: boolean; onResult: (err: string, ok: string) => void
}) {
  const [pinEdit, setPinEdit] = useState<string | null>(null), [nameEdit, setNameEdit] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<string>, ok: string) => {
    setBusy(true)
    const err = await fn()
    setBusy(false)
    onResult(err, ok)
    return !err
  }

  return (
    <div className={`flex flex-wrap items-center gap-3 px-4 py-3 transition ${u.active ? "" : "opacity-55"}`}>
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-violet-500/40 to-indigo-600/40 font-semibold text-white">{u.name.trim()[0]?.toUpperCase() ?? "?"}</span>

      <div className="min-w-40 flex-1">
        {nameEdit !== null ? (
          <form className="flex gap-1" onSubmit={async e => { e.preventDefault(); if (nameEdit.trim() && (await run(() => updateStaff(u.id, { name: nameEdit.trim() }), "Name updated"))) setNameEdit(null) }}>
            <input className={`${input} w-full py-1.5`} autoFocus maxLength={80} value={nameEdit} onChange={e => setNameEdit(e.target.value)} />
            <button className={`${btn2} px-2.5`} title="Save" disabled={busy || !nameEdit.trim()}><Check className="size-4" /></button>
            <button type="button" className={`${btn2} px-2.5`} title="Cancel" onClick={() => setNameEdit(null)}><X className="size-4" /></button>
          </form>
        ) : (
          <button className="group flex items-center gap-1.5 text-left font-medium text-white" onClick={() => setNameEdit(u.name)}>
            {u.name}{self && <span className="text-xs font-normal text-violet-200/50">(you)</span>}
            <Pencil className="size-3 opacity-0 transition group-hover:opacity-60" />
          </button>
        )}
        <span className={`text-xs ${u.active ? "text-violet-200/40" : "text-rose-300"}`}>{u.active ? "Can log in" : "Disabled"}</span>
      </div>

      <select className={`${input} rounded-full border py-1.5 text-xs font-medium ${roleBadge[u.role]}`} value={u.role} disabled={self || busy}
        title={self ? "You can't change your own role" : "Role"}
        onChange={e => void run(() => updateStaff(u.id, { role: e.target.value as Role }), `${u.name} is now ${roleLabel[e.target.value as Role].toLowerCase()}`)}>
        {ROLES.map(r => <option key={r} value={r}>{roleLabel[r]}</option>)}
      </select>

      {pinEdit !== null ? (
        <form className="flex gap-1" onSubmit={async e => { e.preventDefault(); if (pinEdit.length === 4 && (await run(() => setPin(u.id, pinEdit), `New PIN saved for ${u.name}`))) setPinEdit(null) }}>
          <input className={`${pinInput} w-24 py-1.5`} autoFocus inputMode="numeric" autoComplete="off" placeholder="New" value={pinEdit} onChange={e => setPinEdit(digits(e.target.value))} />
          <button className={`${btn2} px-2.5`} disabled={busy || pinEdit.length !== 4} title="Save PIN">{busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}</button>
          <button type="button" className={`${btn2} px-2.5`} title="Cancel" onClick={() => setPinEdit(null)}><X className="size-4" /></button>
        </form>
      ) : (
        <button className={btn2} disabled={busy} onClick={() => setPinEdit("")}><KeyRound className="size-4" />Change PIN</button>
      )}

      <button className={btn2} disabled={self || busy} title={self ? "You can't disable yourself" : undefined}
        onClick={() => void run(() => toggleStaff(u.id), u.active ? `${u.name} can no longer log in` : `${u.name} can log in again`)}>
        <Power className="size-4" />{u.active ? "Disable" : "Enable"}
      </button>

      <button className="grid size-9 place-items-center rounded-xl text-violet-200/50 transition hover:bg-rose-500/15 hover:text-rose-300 disabled:pointer-events-none disabled:opacity-30"
        disabled={self || busy} title={self ? "You can't delete yourself" : `Delete ${u.name}`} aria-label={`Delete ${u.name}`}
        onClick={() => confirm(`Delete ${u.name}?\n\nThey will be signed out and can't log in any more. Orders they took stay in the history.`) && void run(() => deleteStaff(u.id), `${u.name} was deleted`)}>
        <Trash2 className="size-4" />
      </button>
    </div>
  )
}
