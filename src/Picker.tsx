import { useState } from "react"
import { Check, Minus, Plus, X } from "lucide-react"
import { ProductImage } from "./image"
import { groupsOf, money, type Group, type Line, type Product } from "./store"
import { btn, input } from "./ui"

export default function Picker({ p, onAdd, onClose, initialQty = 1 }: { p: Product; onAdd: (l: Line) => void; onClose: () => void; initialQty?: number }) {
  const groups = groupsOf(p)
  const [sel, setSel] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(groups.map(g => [g.name, g.required && !g.multi ? [g.opts[0].name] : []])))
  const [qty, setQty] = useState(initialQty), [note, setNote] = useState("")
  const toggle = (g: Group, o: string) => setSel(s => {
    const cur = s[g.name], has = cur.includes(o)
    return { ...s, [g.name]: g.multi ? (has ? cur.filter(x => x !== o) : [...cur, o]) : has && !g.required ? [] : [o] }
  })
  const picks = groups.flatMap(g => g.opts.filter(o => sel[g.name].includes(o.name)).map(o => ({ group: g.name, name: o.name, price: o.price })))
  const ok = groups.every(g => !g.required || sel[g.name].length > 0)
  const price = (p.price + picks.reduce((a, x) => a + x.price, 0)) * qty

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div className="pop flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-t-[2rem] border border-white/10 bg-[#100d22] text-violet-50 shadow-[0_-20px_80px_-20px_rgba(139,92,246,.6)] sm:rounded-[2rem]"
        onClick={e => e.stopPropagation()}>
        {p.image ? (
          <div className="relative h-48 shrink-0">
            <ProductImage p={p} className="size-full" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#100d22] via-transparent to-black/30" />
            <div className="absolute inset-x-0 top-2.5 mx-auto h-1 w-10 rounded-full bg-white/50 sm:hidden" />
          </div>
        ) : <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-white/20 sm:hidden" />}
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
          <div>
            <h2 className="text-xl font-semibold text-white">{p.name}</h2>
            <p className="text-sm text-sky-300">{money(p.price)}</p>
          </div>
          <button aria-label="Close" onClick={onClose} className="grid size-9 place-items-center rounded-full bg-white/5 text-violet-200/70 transition hover:bg-white/10 hover:text-white"><X className="size-4" /></button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-4">
          {groups.map(g => (
            <div key={g.name}>
              <div className="mb-2 flex items-center justify-between">
                <p className="font-medium text-white">{g.name}</p>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${g.required ? "bg-amber-400/15 text-amber-300" : "bg-white/5 text-violet-200/50"}`}>
                  {g.required ? "Required" : g.multi ? "Choose any" : "Optional"}
                </span>
              </div>
              <div className="overflow-hidden rounded-2xl border border-white/10 divide-y divide-white/5">
                {g.opts.map(o => {
                  const on = sel[g.name].includes(o.name)
                  return (
                    <button key={o.name} onClick={() => toggle(g, o.name)}
                      className={`flex w-full items-center gap-3 px-4 py-3 text-left text-sm transition active:bg-white/10 ${on ? "bg-violet-500/15" : "bg-white/[.02] hover:bg-white/5"}`}>
                      <span className={`grid size-5 shrink-0 place-items-center border transition ${g.multi ? "rounded-md" : "rounded-full"} ${on ? "border-violet-400 bg-violet-500 text-white" : "border-white/25"}`}>
                        {on && <Check className="size-3.5" strokeWidth={3} />}
                      </span>
                      <span className={`flex-1 ${on ? "text-white" : "text-violet-100/80"}`}>{o.name}</span>
                      {o.price !== 0 && <span className="text-sky-300">{o.price > 0 ? "+" : ""}{money(o.price)}</span>}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
          <div>
            <p className="mb-2 font-medium text-white">Note <span className="text-sm font-normal text-violet-200/40">(optional)</span></p>
            <input className={`${input} w-full`} placeholder="e.g. no sugar, extra hot" value={note} onChange={e => setNote(e.target.value)} />
          </div>
        </div>

        <div className="flex items-center gap-3 border-t border-white/10 bg-black/20 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="flex items-center rounded-full border border-white/10 bg-white/5">
            <button aria-label="Less" className="grid size-10 place-items-center rounded-full text-violet-100 transition hover:bg-white/10 disabled:opacity-30" disabled={qty <= 1} onClick={() => setQty(q => Math.max(1, q - 1))}><Minus className="size-4" /></button>
            <span className="w-6 text-center font-semibold tabular-nums">{qty}</span>
            <button aria-label="More" className="grid size-10 place-items-center rounded-full text-violet-100 transition hover:bg-white/10" onClick={() => setQty(q => q + 1)}><Plus className="size-4" /></button>
          </div>
          <button className={`${btn} h-11 flex-1 rounded-full text-base`} disabled={!ok} onClick={() => { onAdd({ p, qty, note, picks }); onClose() }}>Add · {money(price)}</button>
        </div>
      </div>
    </div>
  )
}
