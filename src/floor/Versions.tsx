// Named snapshots of a section's layout, stored in MySQL (floor_plan_versions).
import { useCallback, useEffect, useState } from "react"
import { History, Loader2, RotateCcw, Save, Trash2, X } from "lucide-react"
import { deleteVersion, listVersions, loadVersion, saveVersion, type VersionInfo } from "./api"
import type { Draft } from "./model"
import { field } from "./Inspector"

export function Versions({ sectionId, sectionName, draft, onRestore, onClose }: {
  sectionId: string; sectionName: string; draft: Draft; onRestore: (d: Draft, name: string) => void; onClose: () => void
}) {
  const [list, setList] = useState<VersionInfo[] | null>(null)
  const [name, setName] = useState(() => `${sectionName} · ${new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`)
  const [busy, setBusy] = useState<string | null>(null), [err, setErr] = useState("")

  const refresh = useCallback(() => {
    listVersions(sectionId).then(setList).catch(e => { setErr(e.message); setList([]) })
  }, [sectionId])
  useEffect(() => { refresh() }, [refresh])

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key); setErr("")
    try { await fn() } catch (e) { setErr(e instanceof Error ? e.message : "Something went wrong") } finally { setBusy(null) }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-stone-950/40 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="pop flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-stone-900/10 bg-[#fbf8f3] shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-stone-900/10 px-5 py-4">
          <span className="grid size-9 place-items-center rounded-xl bg-stone-900 text-white"><History className="size-4" /></span>
          <div className="flex-1">
            <h2 className="font-bold text-stone-900">Saved versions</h2>
            <p className="text-xs text-stone-700">{sectionName}: keep snapshots of the layout and go back to one later.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-full hover:bg-stone-900/5"><X className="size-4" /></button>
        </div>
        <form className="flex gap-2 border-b border-stone-900/10 p-5" onSubmit={e => {
          e.preventDefault()
          if (name.trim()) void run("save", async () => { await saveVersion(sectionId, name.trim(), draft); refresh() })
        }}>
          <input className={field} value={name} maxLength={120} onChange={e => setName(e.target.value)} placeholder="Version name" />
          <button className="flex h-9 shrink-0 items-center gap-2 rounded-xl bg-stone-900 px-4 text-sm font-semibold text-white hover:bg-stone-800 disabled:opacity-50" disabled={!name.trim() || busy === "save"}>
            {busy === "save" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}Save current
          </button>
        </form>
        {err && <p className="mx-5 mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{err}</p>}
        <ul className="flex-1 divide-y divide-stone-900/[.06] overflow-y-auto px-2 py-2">
          {list === null ? <li className="flex justify-center p-8"><Loader2 className="size-5 animate-spin text-stone-600" /></li>
            : !list.length ? <li className="p-8 text-center text-sm text-stone-700">No versions yet. Save one before trying a big change.</li>
              : list.map(v => (
                <li key={v.id} className="flex items-center gap-3 rounded-xl px-3 py-3 hover:bg-stone-900/[.03]">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-stone-900">{v.name}</p>
                    <p className="text-xs text-stone-700">{new Date(v.created_at).toLocaleString()}{v.created_by_name ? ` · ${v.created_by_name}` : ""}</p>
                  </div>
                  <button className="flex h-8 items-center gap-1.5 rounded-lg border border-stone-900/10 bg-white px-3 text-xs font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                    disabled={!!busy} onClick={() => run(v.id, async () => {
                      const r = await loadVersion(v.id)
                      if (!r.snapshot?.items) throw new Error("This version could not be read")
                      onRestore({ items: r.snapshot.items, section: r.snapshot.section }, v.name)
                    })}>
                    {busy === v.id ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}Restore
                  </button>
                  <button className="grid size-8 place-items-center rounded-lg text-stone-600 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50" aria-label={`Delete ${v.name}`}
                    disabled={!!busy} onClick={() => confirm(`Delete version “${v.name}”?`) && run(`d${v.id}`, async () => { await deleteVersion(v.id); refresh() })}>
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
        </ul>
      </div>
    </div>
  )
}
