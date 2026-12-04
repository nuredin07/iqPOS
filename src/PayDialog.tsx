// Payment window: the bill (with discount) on the left, how the guest pays on the right.
import { useEffect, useState } from "react"
import { Banknote, Check, CreditCard, Percent, Receipt, Tag, X } from "lucide-react"
import { discountOf, money, orderLabel, setDiscount, subtotal, total, useStore, type Order } from "./store"
import { btn, card } from "./ui"

/** A few sensible "the guest hands over…" amounts just above what is owed. */
function cashSuggestions(due: number) {
  const out = new Set<number>()
  for (const step of [50, 100, 500, 1000]) {
    const v = Math.ceil(due / step) * step
    if (v > due) out.add(v)
  }
  return [...out].sort((a, b) => a - b).slice(0, 3)
}

export function PayDialog({ order, picked, charge, mgr, onClose, onPay }: {
  order: Order
  /** Items being paid separately (from the split window), or empty for the whole bill */
  picked: string[]
  /** Amount to take now */
  charge: number
  mgr: boolean
  onClose: () => void
  onPay: (method: "cash" | "card", tendered: number) => void
}) {
  const s = useStore()
  const [method, setMethod] = useState<"cash" | "card">("cash")
  const [received, setReceived] = useState("")
  const [discOpen, setDiscOpen] = useState(false)
  const [dType, setDType] = useState<"pct" | "amt">("pct"), [dVal, setDVal] = useState("")

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", esc)
    return () => window.removeEventListener("keydown", esc)
  }, [onClose])

  const got = received === "" ? charge : Number(received)
  const valid = Number.isFinite(got) && got > 0
  const change = method === "cash" && got > charge ? got - charge : 0
  const part = method === "cash" && valid && got < charge
  const alreadyPaid = order.payments.reduce((a, p) => a + p.amount, 0)
  const d = discountOf(order)
  const selection = picked.length ? order.items.filter(i => picked.includes(i.id)) : []
  const applyDiscount = (type: "pct" | "amt", value: number) => {
    if (!(value > 0)) return
    setDiscount(order.id, { type, value: type === "pct" ? Math.min(100, value) : value })
    setDVal(""); setDiscOpen(false); setReceived("")
  }

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/65 p-3 backdrop-blur-sm" onClick={onClose}>
      <div className={`${card} pop flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden`} onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <span className="grid size-10 place-items-center rounded-xl bg-fuchsia-500/25 text-fuchsia-100"><Receipt className="size-5" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-white">Payment · {orderLabel(s, order)}</h2>
            <p className="text-sm text-violet-100/90">Order #{order.no}{picked.length ? ` · paying ${selection.reduce((a, i) => a + i.qty, 0)} selected item(s)` : charge < (total(order) - alreadyPaid) ? " · paying one share" : ""}</p>
          </div>
          <button className="grid size-9 place-items-center rounded-full bg-white/5 text-violet-100 hover:bg-white/10" onClick={onClose} aria-label="Close"><X className="size-4" /></button>
        </div>

        <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[1fr_1.05fr] md:overflow-hidden">
          {/* Bill */}
          <section className="flex min-h-0 flex-col border-white/10 md:border-r">
            <ul className="min-h-0 flex-1 divide-y divide-white/5 overflow-y-auto px-5 py-2">
              {order.items.map(i => {
                const inSel = !picked.length || picked.includes(i.id)
                return (
                  <li key={i.id} className={`flex gap-3 py-2.5 text-[15px] ${i.paid ? "text-violet-200/55 line-through" : inSel ? "text-white" : "text-violet-200/60"}`}>
                    <span className="w-7 shrink-0 font-semibold tabular-nums text-violet-300">{i.qty}×</span>
                    <span className="min-w-0 flex-1">{i.name}{i.mods.length > 0 && <span className="block text-xs text-sky-300">+ {i.mods.join(", ")}</span>}</span>
                    <span className="shrink-0 tabular-nums">{money(i.price * i.qty)}</span>
                  </li>
                )
              })}
            </ul>

            <div className="space-y-1.5 border-t border-white/10 px-5 py-4 text-[15px]">
              <div className="flex justify-between text-violet-100/90"><span>Subtotal</span><span className="tabular-nums">{money(subtotal(order))}</span></div>
              {d > 0 && (
                <div className="flex items-center justify-between text-sky-300">
                  <span className="flex items-center gap-2"><Tag className="size-4" />Discount{order.discount?.type === "pct" ? ` ${order.discount.value}%` : ""}
                    {mgr && <button className="rounded-md px-1.5 text-xs text-violet-100 underline-offset-2 hover:text-rose-300 hover:underline" onClick={() => { setDiscount(order.id); setReceived("") }}>Remove</button>}
                  </span>
                  <span className="tabular-nums">−{money(d)}</span>
                </div>
              )}
              <div className="flex justify-between font-semibold text-white"><span>Total</span><span className="tabular-nums">{money(total(order))}</span></div>
              {alreadyPaid > 0 && <div className="flex justify-between text-violet-100/90"><span>Already paid</span><span className="tabular-nums">−{money(alreadyPaid)}</span></div>}

              {mgr && (discOpen ? (
                <div className="pop mt-3 space-y-2.5 rounded-2xl border border-white/10 bg-black/20 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-white">Discount</span>
                    <div className="flex rounded-lg bg-white/5 p-0.5">
                      {(["pct", "amt"] as const).map(t => (
                        <button key={t} onClick={() => setDType(t)} className={`h-8 rounded-md px-3 text-xs font-semibold ${dType === t ? "bg-violet-500/50 text-white" : "text-violet-100/90"}`}>{t === "pct" ? "%" : "ден"}</button>
                      ))}
                    </div>
                  </div>
                  {dType === "pct" && (
                    <div className="grid grid-cols-5 gap-1.5">
                      {[5, 10, 15, 20, 50].map(v => (
                        <button key={v} onClick={() => applyDiscount("pct", v)} className="h-9 rounded-lg border border-white/10 bg-white/5 text-sm font-semibold text-white hover:border-violet-400/50 hover:bg-violet-500/20">{v}%</button>
                      ))}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <input autoFocus className="h-10 w-full rounded-xl border border-white/10 bg-[#0a0818]/80 px-3 pr-10 text-[15px] font-semibold text-white placeholder:text-violet-200/55 focus:border-violet-400 focus:outline-none"
                        type="number" inputMode="decimal" min={0} placeholder={dType === "pct" ? "Other %" : "Amount"} value={dVal}
                        onChange={e => setDVal(e.target.value)} onKeyDown={e => e.key === "Enter" && applyDiscount(dType, Number(dVal))} />
                      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-semibold text-violet-100">{dType === "pct" ? "%" : "ден"}</span>
                    </div>
                    <button className={`${btn} h-10 px-4`} disabled={!(Number(dVal) > 0)} onClick={() => applyDiscount(dType, Number(dVal))}>Apply</button>
                    <button className="grid size-10 place-items-center rounded-xl text-violet-100 hover:bg-white/10" onClick={() => setDiscOpen(false)} aria-label="Cancel"><X className="size-4" /></button>
                  </div>
                </div>
              ) : (
                <button className="mt-2 flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 text-sm font-semibold text-violet-100 transition hover:border-violet-400/60 hover:bg-violet-500/10 hover:text-white"
                  onClick={() => setDiscOpen(true)}><Percent className="size-4" />{d > 0 ? "Change discount" : "Add discount"}</button>
              ))}
            </div>

            <div className="flex items-baseline justify-between border-t border-white/10 bg-white/[.03] px-5 py-4">
              <span className="text-sm font-semibold uppercase tracking-wider text-violet-100">Amount due</span>
              <span className="text-3xl font-bold tabular-nums text-white">{money(charge)}</span>
            </div>
          </section>

          {/* Payment */}
          <section className="flex flex-col gap-5 p-5">
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-violet-100">Payment method</p>
              <div className="grid grid-cols-2 gap-3">
                {([["cash", "Cash", Banknote], ["card", "Card", CreditCard]] as const).map(([m, l, Icon]) => (
                  <button key={m} onClick={() => { setMethod(m); setReceived("") }}
                    className={`flex h-20 flex-col items-center justify-center gap-1.5 rounded-2xl border-2 text-base font-semibold transition ${method === m ? "border-violet-400 bg-violet-500/25 text-white shadow-[0_0_24px_-8px_rgba(139,92,246,.9)]" : "border-white/10 bg-white/[.04] text-violet-100 hover:border-white/25"}`}>
                    <Icon className="size-6" />{l}
                  </button>
                ))}
              </div>
            </div>

            {method === "cash" ? (
              <div className="space-y-3">
                <label className="block">
                  <span className="mb-2 block text-xs font-semibold uppercase tracking-wider text-violet-100">Amount received</span>
                  <div className="relative">
                    <input autoFocus className="h-14 w-full rounded-2xl border border-white/15 bg-[#0a0818]/80 px-4 pr-14 text-right text-2xl font-bold tabular-nums text-white placeholder:text-violet-200/50 focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-400/25"
                      type="number" inputMode="decimal" min={0} placeholder={String(charge)} value={received} onChange={e => setReceived(e.target.value)}
                      onKeyDown={e => e.key === "Enter" && valid && onPay(method, got)} />
                    <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-sm font-semibold text-violet-100">ден</span>
                  </div>
                </label>
                <div className="grid grid-cols-4 gap-2">
                  <button onClick={() => setReceived(String(charge))} className={`h-11 rounded-xl border text-sm font-semibold transition ${received === "" || Number(received) === charge ? "border-violet-400/60 bg-violet-500/25 text-white" : "border-white/10 bg-white/5 text-violet-50 hover:bg-white/10"}`}>Exact</button>
                  {cashSuggestions(charge).map(v => (
                    <button key={v} onClick={() => setReceived(String(v))} className={`h-11 rounded-xl border text-sm font-semibold tabular-nums transition ${Number(received) === v ? "border-violet-400/60 bg-violet-500/25 text-white" : "border-white/10 bg-white/5 text-violet-50 hover:bg-white/10"}`}>{v.toLocaleString("en-US")}</button>
                  ))}
                </div>
                <div className={`flex items-center justify-between rounded-2xl px-4 py-3 ${change > 0 ? "bg-sky-400/15 text-sky-100" : part ? "bg-amber-400/10 text-amber-100" : "bg-white/5 text-violet-100"}`}>
                  <span className="text-sm font-semibold">{part ? "Still owed after this" : "Change to give back"}</span>
                  <span className="text-2xl font-bold tabular-nums">{money(part ? charge - got : change)}</span>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-white/10 bg-white/[.04] p-4 text-sm leading-relaxed text-violet-50">
                <p className="font-semibold text-white">Take {money(charge)} on the card terminal.</p>
                <p className="mt-1 text-violet-100/90">When the terminal approves the payment, confirm it here. This app records the payment; it does not charge the card itself.</p>
              </div>
            )}

            <button className={`${btn} mt-auto h-14 w-full rounded-2xl text-lg`} disabled={!valid} onClick={() => onPay(method, method === "card" ? charge : got)}>
              <Check className="size-6" strokeWidth={3} />
              {part ? `Take ${money(got)} (part payment)` : `Charge ${money(charge)}`}
            </button>
          </section>
        </div>
      </div>
    </div>
  )
}
