import { useEffect, useMemo, useState } from "react"
import { flushSync } from "react-dom"
import { ChevronLeft, ChevronRight, ClipboardList, History, Loader2, Printer, RotateCcw, Search, X } from "lucide-react"
import {
  balance, discountOf, loadOrderEvents, loadOrderHistory, money, orderLabel, paid, refund, staffName, subtotal, total, useMe, useStore,
  type Order, type OrderEvent,
} from "./store"
import { ReceiptPaper } from "./Receipt"
import { btn, btn2, card, input } from "./ui"

type Filter = "all" | "open" | "paid" | "cancelled"
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
const dayRange = (day: string) => { const [y, m, d] = day.split("-").map(Number); return { from: new Date(y, m - 1, d), to: new Date(y, m - 1, d + 1) } }
const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
const STATUS_STYLE: Record<Order["status"], string> = {
  open: "bg-amber-400/15 text-amber-200",
  paid: "bg-sky-400/15 text-sky-200",
  cancelled: "bg-white/10 text-violet-100/80",
}

/** Human-readable line for one order history entry. */
function describe(e: OrderEvent): string {
  const d = (e.detail ?? {}) as Record<string, unknown>
  switch (e.type) {
    case "created": return `Order opened${d.table ? ` · ${d.table}` : ""}`
    case "items_removed": return `Removed ${(e.detail as { qty: number; name: string; mods?: string }[]).map(x => `${x.qty}× ${x.name}${x.mods ? ` (${x.mods})` : ""}`).join(", ")}`
    case "discount": return d.type ? `Discount set to ${d.type === "pct" ? `${d.value}%` : money(Number(d.value))}` : "Discount removed"
    case "moved": return `Moved from ${d.from} to ${d.to}`
    case "merged": return `Another bill merged in (${d.items} item${d.items === 1 ? "" : "s"})`
    case "cancelled": return `Order cancelled (${money(Number(d.total ?? 0))})`
    case "refund": return `Refund ${money(Number(d.amount))} ${d.method}${d.reason ? `: ${d.reason}` : ""}`
    case "deleted": return "Merged into another bill"
    case "payments_removed": return `${d.count} payment(s) removed`
    default: return e.type
  }
}

export default function Orders() {
  const s = useStore(), me = useMe()!
  const mgr = me.role !== "waiter"
  const [day, setDay] = useState(() => iso(new Date()))
  const [hist, setHist] = useState<Order[] | null>(null), [histErr, setHistErr] = useState("")
  const [f, setF] = useState<Filter>("all"), [q, setQ] = useState(""), [openId, setOpenId] = useState<string | null>(null)
  const [events, setEvents] = useState<OrderEvent[] | null>(null)
  const [refundOpen, setRefundOpen] = useState(false), [rAmt, setRAmt] = useState(""), [rMethod, setRMethod] = useState<"cash" | "card">("cash"), [rReason, setRReason] = useState(""), [rErr, setRErr] = useState("")
  const [printedAt, setPrintedAt] = useState(0)

  const isToday = day === iso(new Date())
  const { from, to } = dayRange(day)

  // Today comes from the live store (refreshed every few seconds); other days are fetched on demand.
  useEffect(() => {
    if (isToday) return
    let live = true
    const r = dayRange(day)
    loadOrderHistory(r.from, r.to).then(o => { if (live) { setHist(o); setHistErr("") } }, e => { if (live) setHistErr(e instanceof Error ? e.message : "Could not load orders") })
    return () => { live = false; setHist(null) }
  }, [day, isToday])

  const inDay = (t?: number) => t !== undefined && t >= from.getTime() && t < to.getTime()
  const dayOrders = useMemo(
    () => (isToday ? s.orders.filter(o => inDay(o.createdAt) || inDay(o.paidAt) || o.status === "open") : hist ?? []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isToday, s.orders, hist, day])
  const query = q.trim().toLowerCase()
  const list = [...dayOrders].reverse().filter(o => (f === "all" || o.status === f) &&
    (!query || String(o.no) === query.replace("#", "") || orderLabel(s, o).toLowerCase().includes(query) || staffName(s, o.by).toLowerCase().includes(query)))
  const sel = dayOrders.find(o => o.id === openId) ?? null

  const pays = dayOrders.flatMap(o => o.payments).filter(p => inDay(p.at))
  const collected = pays.reduce((a, p) => a + p.amount, 0)
  const refunds = -pays.filter(p => p.refund).reduce((a, p) => a + p.amount, 0)
  const paidCount = dayOrders.filter(o => o.status === "paid" && inDay(o.paidAt)).length

  useEffect(() => {
    if (!sel || !mgr) return
    let live = true
    loadOrderEvents(sel.id).then(e => { if (live) setEvents(e) }, () => { if (live) setEvents([]) })
    return () => { live = false; setEvents(null) }
  }, [sel?.id, mgr]) // eslint-disable-line react-hooks/exhaustive-deps

  const shift = (n: number) => { const d = dayRange(day).from; d.setDate(d.getDate() + n); setDay(iso(d)); setOpenId(null) }
  const lastPay = sel ? [...sel.payments].reverse().find(p => !p.refund) : undefined
  const print = () => { flushSync(() => setPrintedAt(Date.now())); window.print() }
  const doRefund = () => {
    if (!sel) return
    const err = refund(sel.id, Number(rAmt), rMethod, rReason, isToday ? undefined : sel)
    if (err) return setRErr(err)
    setRefundOpen(false); setRAmt(""); setRReason(""); setRErr("")
    if (!isToday) setHist(h => h && h.map(o => (o.id === sel.id ? { ...o, payments: [...o.payments, { id: "pending", method: rMethod, amount: -Number(rAmt), at: Date.now(), by: me.id, refund: true, reason: rReason }] } : o)))
  }

  return (
    <div className={`${card} flex min-h-[560px] flex-1 flex-col overflow-hidden text-violet-50 md:min-h-0`}>
      <header className="flex flex-wrap items-center gap-3 border-b border-white/10 px-5 py-4">
        <span className="grid size-10 place-items-center rounded-xl bg-violet-500/25 text-violet-100"><ClipboardList className="size-5" /></span>
        <div className="mr-auto">
          <h1 className="text-2xl font-bold tracking-tight text-white">Orders</h1>
          <p className="text-sm text-violet-100/90">{isToday ? "Today" : new Date(from).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })} · {dayOrders.length} orders</p>
        </div>
        <div className="flex items-center gap-1.5">
          <button className={`${btn2} px-2.5`} onClick={() => shift(-1)} aria-label="Previous day"><ChevronLeft className="size-4" /></button>
          <input type="date" className={`${input} h-10`} value={day} max={iso(new Date())} onChange={e => { if (e.target.value) { setDay(e.target.value); setOpenId(null) } }} />
          <button className={`${btn2} px-2.5`} onClick={() => shift(1)} disabled={isToday} aria-label="Next day"><ChevronRight className="size-4" /></button>
          {!isToday && <button className={btn2} onClick={() => { setDay(iso(new Date())); setOpenId(null) }}>Today</button>}
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3 border-b border-white/10 p-4 md:grid-cols-4">
        {[["Collected (net)", money(collected)], ["Refunded", money(refunds)], ["Paid orders", String(paidCount)], ["Average order", money(paidCount ? Math.round(collected / paidCount) : 0)]].map(([a, b]) => (
          <div key={a} className="rounded-2xl border border-white/10 bg-white/[.04] p-3"><p className="text-xs font-semibold uppercase tracking-wider text-violet-100/90">{a}</p><p className="text-xl font-bold tabular-nums text-white">{b}</p></div>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* List */}
        <section className="flex min-h-0 flex-col border-white/10 md:w-[26rem] md:border-r">
          <div className="space-y-2 border-b border-white/10 p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-violet-200/80" />
              <input className={`${input} w-full pl-9`} placeholder="Order #, table or waiter" value={q} onChange={e => setQ(e.target.value)} />
            </div>
            <div className="flex gap-1.5">
              {(["all", "open", "paid", "cancelled"] as Filter[]).map(x => (
                <button key={x} onClick={() => setF(x)} className={`h-8 flex-1 rounded-lg text-xs font-semibold capitalize ${f === x ? "bg-violet-500/40 text-white" : "bg-white/5 text-violet-50 hover:bg-white/10"}`}>{x}</button>
              ))}
            </div>
          </div>
          <ul className="min-h-0 flex-1 divide-y divide-white/5 overflow-y-auto">
            {!isToday && !hist && !histErr && <li className="flex justify-center p-8"><Loader2 className="size-5 animate-spin text-violet-300" /></li>}
            {histErr && <li className="p-4 text-sm text-rose-300">{histErr}</li>}
            {list.map(o => (
              <li key={o.id}>
                <button onClick={() => setOpenId(o.id)} className={`flex w-full items-center gap-3 px-4 py-3 text-left transition ${openId === o.id ? "bg-violet-500/20" : "hover:bg-white/5"}`}>
                  <span className="w-12 shrink-0 text-sm font-bold tabular-nums text-violet-300">#{o.no}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-white">{orderLabel(s, o)}</span>
                    <span className="block truncate text-xs text-violet-100/90">{time(o.createdAt)} · {staffName(s, o.by)} · {o.items.reduce((a, i) => a + i.qty, 0)} items</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-[15px] font-semibold tabular-nums text-white">{money(total(o))}</span>
                    <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${STATUS_STYLE[o.status]}`}>{o.status}</span>
                  </span>
                </button>
              </li>
            ))}
            {(isToday || hist) && !list.length && <li className="p-8 text-center text-sm text-violet-100/90">No orders{query || f !== "all" ? " match" : " on this day"}.</li>}
          </ul>
        </section>

        {/* Detail */}
        <section className="min-h-0 flex-1 overflow-y-auto">
          {sel ? (
            <div className="space-y-4 p-5">
              <div className="flex flex-wrap items-start gap-3">
                <div className="mr-auto">
                  <h2 className="text-2xl font-bold text-white">Order #{sel.no} · {orderLabel(s, sel)}</h2>
                  <p className="text-sm text-violet-100/90">Opened {new Date(sel.createdAt).toLocaleString()} by {staffName(s, sel.by)}{sel.paidAt ? ` · paid ${time(sel.paidAt)}` : ""}</p>
                </div>
                <span className={`rounded-full px-3 py-1 text-sm font-semibold capitalize ${STATUS_STYLE[sel.status]}`}>{sel.status}</span>
                <button className={btn2} onClick={print}><Printer className="size-4" />Print receipt</button>
                {mgr && sel.status === "paid" && paid(sel) > 0 && <button className={btn2} onClick={() => { setRefundOpen(true); setRErr("") }}><RotateCcw className="size-4" />Refund</button>}
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#0d0a1e]">
                <ul className="divide-y divide-white/5 px-4">
                  {sel.items.map(i => (
                    <li key={i.id} className="flex gap-3 py-2.5 text-[15px]">
                      <span className="w-8 shrink-0 font-semibold tabular-nums text-violet-300">{i.qty}×</span>
                      <span className="min-w-0 flex-1 text-white">{i.name}{i.mods.length > 0 && <span className="block text-xs text-sky-300">+ {i.mods.join(", ")}</span>}{i.note && <span className="block text-xs italic text-amber-300">{i.note}</span>}</span>
                      <span className="shrink-0 tabular-nums text-violet-50">{money(i.price * i.qty)}</span>
                    </li>
                  ))}
                  {!sel.items.length && <li className="py-4 text-sm text-violet-100/90">No items.</li>}
                </ul>
                <div className="space-y-1 border-t border-white/10 px-4 py-3 text-[15px]">
                  <div className="flex justify-between text-violet-100/90"><span>Subtotal</span><span className="tabular-nums">{money(subtotal(sel))}</span></div>
                  {discountOf(sel) > 0 && <div className="flex justify-between text-sky-300"><span>Discount{sel.discount?.type === "pct" ? ` ${sel.discount.value}%` : ""}</span><span className="tabular-nums">−{money(discountOf(sel))}</span></div>}
                  <div className="flex justify-between font-bold text-white"><span>Total</span><span className="tabular-nums">{money(total(sel))}</span></div>
                  {sel.status === "open" && <div className="flex justify-between text-amber-200"><span>Still to pay</span><span className="tabular-nums">{money(balance(sel))}</span></div>}
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#0d0a1e] p-4">
                <h3 className="mb-2 text-sm font-bold uppercase tracking-wider text-violet-100">Payments</h3>
                {sel.payments.length ? (
                  <ul className="space-y-1.5 text-[15px]">
                    {sel.payments.map(p => (
                      <li key={p.id} className="flex flex-wrap justify-between gap-2">
                        <span className={p.refund ? "text-rose-300" : "text-white"}>{p.refund ? "Refund" : p.method === "cash" ? "Cash" : "Card"} · {time(p.at)} · {staffName(s, p.by)}{p.reason ? ` · ${p.reason}` : ""}
                          {p.tendered ? <span className="text-violet-100/90"> · given {money(p.tendered)}, change {money(p.tendered - p.amount)}</span> : null}</span>
                        <span className="tabular-nums text-white">{money(p.amount)}</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-violet-100/90">No payments yet.</p>}
              </div>

              {mgr && (
                <div className="rounded-2xl border border-white/10 bg-[#0d0a1e] p-4">
                  <h3 className="mb-2 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-violet-100"><History className="size-4" />History</h3>
                  {events === null ? <Loader2 className="size-4 animate-spin text-violet-300" /> : events.length ? (
                    <ol className="space-y-2 border-l border-white/15 pl-4">
                      {events.map(e => (
                        <li key={e.id} className="relative text-sm">
                          <span className={`absolute -left-[21px] top-1.5 size-2.5 rounded-full ${["items_removed", "cancelled", "refund", "deleted"].includes(e.type) ? "bg-rose-400" : e.type === "discount" ? "bg-sky-400" : "bg-violet-400"}`} />
                          <span className="text-white">{describe(e)}</span>
                          <span className="block text-xs text-violet-100/90">{new Date(e.created_at).toLocaleString()} · {e.actor_name ?? "—"}</span>
                        </li>
                      ))}
                    </ol>
                  ) : <p className="text-sm text-violet-100/90">Nothing changed after the order was taken (or this was before the history was switched on).</p>}
                </div>
              )}
            </div>
          ) : (
            <div className="grid h-full min-h-60 place-items-center p-6 text-center text-violet-100/90">
              <div><ClipboardList className="mx-auto mb-2 size-9 opacity-70" />Choose an order to see its items, payments and history.</div>
            </div>
          )}
        </section>
      </div>

      {refundOpen && sel && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/65 p-3 backdrop-blur-sm" onClick={() => setRefundOpen(false)}>
          <div className={`${card} pop w-full max-w-sm space-y-4 p-5`} onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between"><h2 className="text-lg font-semibold text-white">Refund order #{sel.no}</h2>
              <button className="grid size-8 place-items-center rounded-full bg-white/5 text-violet-100" onClick={() => setRefundOpen(false)} aria-label="Close"><X className="size-4" /></button></div>
            <p className="text-sm text-violet-100/90">Paid so far: <b className="text-white">{money(paid(sel))}</b></p>
            <label className="block"><span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-violet-100">Amount</span>
              <input autoFocus className={`${input} h-12 w-full text-right text-xl font-bold`} type="number" inputMode="decimal" min={1} max={paid(sel)} value={rAmt} onChange={e => setRAmt(e.target.value)} placeholder={String(paid(sel))} /></label>
            <div className="grid grid-cols-2 gap-2">
              <button className={rMethod === "cash" ? btn : btn2} onClick={() => setRMethod("cash")}>Cash</button>
              <button className={rMethod === "card" ? btn : btn2} onClick={() => setRMethod("card")}>Card</button>
            </div>
            <label className="block"><span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-violet-100">Reason (required)</span>
              <input className={`${input} w-full`} maxLength={200} value={rReason} onChange={e => setRReason(e.target.value)} placeholder="e.g. Cold coffee" /></label>
            {rErr && <p className="text-sm text-rose-300">{rErr}</p>}
            <button className={`${btn} h-12 w-full`} disabled={!(Number(rAmt) > 0) || !rReason.trim()} onClick={doRefund}><RotateCcw className="size-4" />Refund {money(Number(rAmt) || 0)}</button>
          </div>
        </div>
      )}

      {sel && (
        <div id="receipt" className="hidden print:block">
          <ReceiptPaper order={sel} paid={lastPay ? { paymentId: lastPay.id, tendered: lastPay.tendered ?? lastPay.amount, change: lastPay.tendered ? lastPay.tendered - lastPay.amount : 0 } : undefined} printedAt={printedAt} />
        </div>
      )}
    </div>
  )
}
