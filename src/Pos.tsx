import { useEffect, useState, type ReactNode, type CSSProperties } from "react"
import { flushSync } from "react-dom"
import { useNavigate, useSearchParams } from "react-router-dom"
import {
  ArrowRightLeft, Ban, CalendarClock, CalendarX, Check, Clock, Minus, Percent, Plus, Printer, Receipt,
  Lock, Search, Split, Trash2, Wallet, X,
} from "lucide-react"
import Picker from "./Picker"
import { ProductImage } from "./image"
import { ReceiptPaper, type PaidInfo } from "./Receipt"
import { SplitBill } from "./SplitBill"
import { PayDialog } from "./PayDialog"
import { MovePicker } from "./MovePicker"
import {
  addItems, addLine, balance, cancelOrder, discountOf, groupsOf, lineTotal, money, moveOrder,
  pay, requestBill, servedByOther, setDiscount, setReserved, shareOf, splitItem, staffName, subtotal, tableStatus, total, useMe, useStore, voidItem,
  type Line, type Product,
} from "./store"
import { STATUS } from "./floor/model"
import { minutesSince, useNow } from "./floor/status"
import { btn, btn2, card, danger, input } from "./ui"

/* Category colours: same violet-night palette as the rest of the app (no greens). */
const TILE = [
  "from-violet-500 to-violet-700", "from-sky-500 to-sky-700", "from-fuchsia-500 to-fuchsia-700", "from-amber-500 to-amber-700",
  "from-rose-500 to-rose-700", "from-indigo-500 to-indigo-700", "from-cyan-500 to-cyan-700", "from-pink-500 to-pink-700",
]
const DOT = ["bg-violet-400", "bg-sky-400", "bg-fuchsia-400", "bg-amber-400", "bg-rose-400", "bg-indigo-400", "bg-cyan-400", "bg-pink-400"]

type Panel = null | "pay" | "paid" | "split" | "discount" | "move"
type Msg = { text: string; bad?: boolean } | null

const action = "flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl text-sm font-semibold transition active:scale-[.97] disabled:pointer-events-none disabled:opacity-35"
const actionSoft = `${action} border border-stone-900/10 bg-white text-stone-900 shadow-sm hover:bg-stone-50`

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 grid place-items-end bg-black/60 backdrop-blur-sm sm:place-items-center" onClick={onClose}>
      <div className={`${card} pop w-full max-w-sm space-y-4 rounded-b-none p-5 sm:rounded-b-3xl`} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between"><h2 className="text-lg font-semibold text-white">{title}</h2>
          <button className="grid size-8 place-items-center rounded-full bg-white/5 text-violet-200" onClick={onClose} aria-label="Close"><X className="size-4" /></button></div>
        {children}
      </div>
    </div>
  )
}

export default function Pos() {
  const s = useStore(), me = useMe()!, nav = useNavigate(), now = useNow(), mgr = me.role !== "waiter"
  const [sp, setSp] = useSearchParams()
  const sel = sp.get("table") || "new"
  const [cat, setCat] = useState("All"), [q, setQ] = useState("")
  const [cart, setCart] = useState<Line[]>([]), [pick, setPick] = useState<{ p: Product; qty: number } | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [panel, setPanel] = useState<Panel>(null), [msg, setMsg] = useState<Msg>(null)
  /** Set when paying one even share (split window); otherwise the amount due is charged. */
  const [amount, setAmount] = useState("")
  const [dType, setDType] = useState<"pct" | "amt">("pct"), [dVal, setDVal] = useState("")
  const [noteAt, setNoteAt] = useState<number | null>(null)
  const [paid, setPaid] = useState<(PaidInfo & { orderId: string; tableId: string | null; closes: boolean }) | null>(null)
  const [printedAt, setPrintedAt] = useState(0)

  useEffect(() => {
    if (!msg) return
    const t = window.setTimeout(() => setMsg(null), msg.bad ? 6000 : 3500)
    return () => window.clearTimeout(t)
  }, [msg])

  const order = s.orders.find(o => o.status === "open" && (o.id === sel || o.tableId === sel))
  const table = s.tables.find(t => t.id === sel)
  const status = table ? tableStatus(s, table) : null
  const takeaways = s.orders.filter(o => o.status === "open" && !o.tableId)
  const cats = [...new Set(s.products.map(p => p.category))]
  const color = (c: string) => Math.max(0, cats.indexOf(c)) % TILE.length
  const prods = s.products.filter(p => (cat === "All" || p.category === cat) && p.name.toLowerCase().includes(q.trim().toLowerCase()))
  const cartTotal = cart.reduce((a, l) => a + lineTotal(l), 0)
  const cartCount = cart.reduce((a, l) => a + l.qty, 0)
  const due = order ? (picked.length ? shareOf(order, picked) : balance(order)) : 0
  const disabled = status === "Disabled"
  const paidOrder = paid ? s.orders.find(o => o.id === paid.orderId) : undefined

  const change = (id: string) => {
    setSp(id === "new" ? {} : { table: id }, { replace: true })
    setPicked([]); setPanel(null); setAmount("")
  }
  const tap = (p: Product) => {
    if (groupsOf(p).length) setPick({ p, qty: 1 })
    else setCart(c => addLine(c, { p, qty: 1, note: "", picks: [] }))
  }
  /** From the split window: split partly-taken lines (e.g. 1 of 4 espressos), then pay just those units. */
  const payUnits = (units: Record<string, number>) => {
    if (!order) return
    const ids = Object.entries(units).filter(([, n]) => n > 0).map(([id, n]) => splitItem(order.id, id, n)).filter((x): x is string => !!x)
    if (!ids.length) return
    setPicked(ids); setAmount(""); setPanel("pay")
  }
  const payShare = (amt: number) => { setPicked([]); setAmount(String(amt)); setPanel("pay") }
  const closePay = () => { setPanel(null); setPicked([]); setAmount("") }
  const send = () => {
    if (!cart.length || disabled) return
    const isTable = !!table
    const id = addItems(order?.id, isTable ? sel : null, isTable ? "dine-in" : "takeaway", cart)
    setCart([]); setNoteAt(null)
    // Table orders: back to the floor plan for the next table. Takeaways stay open here so they can be paid.
    if (isTable) { nav("/"); return }
    change(id)
    setMsg({ text: `Sent ${cartCount} item${cartCount > 1 ? "s" : ""} · ${money(cartTotal)}` })
  }
  const charge = amount ? Math.min(Number(amount), due) : due
  /** `tendered`: what the guest handed over (cash can be more than the charge; the difference is change). */
  const doPay = (method: "cash" | "card", tendered: number) => {
    if (!order || !(tendered > 0)) return
    const amt = Math.min(tendered, charge)
    const closes = amt >= balance(order)
    const paymentId = pay(order.id, method, amt, picked, method === "cash" ? tendered : undefined)
    setAmount(""); setPicked([])
    if (!paymentId) { setPanel(null); setMsg({ text: "Nothing was charged", bad: true }); return }
    // Cash given and change are only known now (the payment stores the amount charged), so keep them for the receipt.
    setPaid({ orderId: order.id, tableId: order.tableId, paymentId, tendered, change: method === "cash" && tendered > charge ? tendered - charge : 0, closes })
    setPanel("paid")
  }
  const moveTo = (tableId: string) => {
    if (!order) return
    moveOrder(order.id, tableId)
    setPanel(null)
    nav("/") // back to the floor: the order now shows on the new table, the old one is free
  }
  const finishPaid = () => {
    const p = paid
    setPanel(null); setPaid(null)
    if (p?.closes) { if (p.tableId) nav("/"); else change("new") }
  }
  /** Prints the element with id="receipt" (see index.css), stamped with the current time. */
  const printNow = () => {
    flushSync(() => setPrintedAt(Date.now()))
    window.print()
  }

  /* ---------- Ticket (left) ---------- */
  const ticket = (
    <aside className={`${card} order-2 flex min-h-[420px] shrink-0 flex-col overflow-hidden md:order-1 md:min-h-0 md:w-[19rem] lg:w-[21rem] xl:w-[23rem]`}>
      <div className="space-y-2 border-b border-white/10 p-3">
        <div className="flex items-center gap-2">
          <select className={`${input} min-w-0 flex-1 font-semibold`} value={sel} onChange={e => change(e.target.value)}>
            <option value="new">New takeaway</option>
            {s.tables.map(t => {
              const by = servedByOther(s, s.orders.find(o => o.status === "open" && o.tableId === t.id), me)
              return <option key={t.id} value={t.id} disabled={!!by}>{by ? `${t.name} · 🔒 ${by}` : t.name}</option>
            })}
            {takeaways.map(o => <option key={o.id} value={o.id}>Takeaway #{o.no}</option>)}
          </select>
          {status && (
            <span className="status-pill inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold" style={{ background: `${STATUS[status].color}26`, "--pill-soft": STATUS[status].soft, "--pill-ink": STATUS[status].color } as CSSProperties}>
              <span className="size-2 rounded-full" style={{ background: STATUS[status].color }} />{STATUS[status].label}
            </span>
          )}
        </div>
        <div className="flex items-center justify-between text-xs text-violet-200/80">
          <span>{order ? <>Order <b className="text-violet-100">#{order.no}</b> · {staffName(s, order.by)}</> : table ? `${table.seats} seats` : "Takeaway"}</span>
          {order && <span className="inline-flex items-center gap-1"><Clock className="size-3.5" />{minutesSince(order.createdAt, now)} min</span>}
        </div>
        {table && !order && (status === "Available" || status === "Reserved") && (
          <div className="flex gap-2">
            {status === "Available" && <button className={`${btn2} flex-1 py-1.5 text-xs`} onClick={() => setReserved(table.id, true)}><CalendarClock className="size-3.5" />Reserve</button>}
            {status === "Reserved" && <button className={`${btn2} flex-1 py-1.5 text-xs`} onClick={() => setReserved(table.id, false)}><CalendarX className="size-3.5" />Cancel reservation</button>}
          </div>
        )}
        {disabled && <p className="flex items-center gap-2 rounded-xl bg-white/5 p-2 text-xs text-violet-100"><Ban className="size-3.5" />This table is switched off by the owner.</p>}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {order && order.items.length > 0 && (
          <div className="p-3">
            <p className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-violet-200/75">
              <span>Ordered</span>
            </p>
            <ul className="space-y-0.5">
              {order.items.map(i => {
                return (
                  <li key={i.id} className="flex items-start gap-2 rounded-xl px-2 py-1.5 text-[15px]">
                    <span className="w-6 shrink-0 font-semibold text-violet-300">{i.qty}</span>
                    <span className={`min-w-0 flex-1 ${i.paid ? "text-violet-200/55 line-through" : "text-violet-50"}`}>
                      {i.name}
                      {i.mods.length > 0 && <span className="block text-xs text-sky-300">+ {i.mods.join(", ")}</span>}
                      {i.note && <span className="block text-xs italic text-amber-300">{i.note}</span>}
                    </span>
                    <span className="shrink-0 tabular-nums text-violet-100">{money(i.price * i.qty)}</span>
                    {mgr && !i.paid && (
                      <button type="button" className="shrink-0 text-violet-200/55 hover:text-rose-300" title="Remove item"
                        onClick={e => { e.stopPropagation(); if (confirm(`Remove ${i.name}?`)) voidItem(order.id, i.id) }}><X className="size-4" /></button>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {cart.length > 0 && (
          <div className="border-t border-dashed border-violet-400/30 bg-violet-500/[.06] p-3">
            <p className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-violet-300">
              <span>New · not sent yet</span>
              <button className="normal-case tracking-normal text-violet-200/80 hover:text-rose-300" onClick={() => { setCart([]); setNoteAt(null) }}>Clear</button>
            </p>
            <ul className="space-y-1">
              {cart.map((l, i) => (
                <li key={i} className="pop rounded-xl bg-white/[.03] px-2 py-1.5 text-[15px]">
                  <div className="flex items-center gap-2">
                    <button className="min-w-0 flex-1 text-left" onClick={() => setNoteAt(noteAt === i ? null : i)} title="Add a note">
                      <span className="text-white">{l.p.name}</span>
                      {l.picks.length > 0 && <span className="block text-xs text-sky-300">+ {l.picks.map(x => x.name).join(", ")}</span>}
                      {l.note && <span className="block text-xs italic text-amber-300">{l.note}</span>}
                    </button>
                    <div className="flex items-center rounded-lg border border-white/10 bg-white/5">
                      <button className="grid size-7 place-items-center text-violet-100" aria-label="Less" onClick={() => setCart(c => c.map((x, j) => (j === i ? { ...x, qty: x.qty - 1 } : x)).filter(x => x.qty > 0))}>
                        {l.qty > 1 ? <Minus className="size-3.5" /> : <Trash2 className="size-3.5 text-rose-300" />}
                      </button>
                      <span className="w-6 text-center font-semibold tabular-nums">{l.qty}</span>
                      <button className="grid size-7 place-items-center text-violet-100" aria-label="More" onClick={() => setCart(c => c.map((x, j) => (j === i ? { ...x, qty: x.qty + 1 } : x)))}><Plus className="size-3.5" /></button>
                    </div>
                    <span className="w-16 shrink-0 text-right tabular-nums text-violet-100">{money(lineTotal(l))}</span>
                  </div>
                  {noteAt === i && (
                    <input autoFocus className={`${input} mt-1.5 w-full py-1.5 text-xs`} placeholder="Note, e.g. no ice" value={l.note}
                      onChange={e => setCart(c => c.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} onKeyDown={e => e.key === "Enter" && setNoteAt(null)} />
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {!cart.length && !order?.items.length && (
          <div className="grid h-full min-h-40 place-items-center p-6 text-center text-sm text-violet-200/75">
            <div><Receipt className="mx-auto mb-2 size-7 opacity-50" />Tap products to start the order{table ? ` for ${table.name}` : ""}.</div>
          </div>
        )}
      </div>

      <div className="space-y-1 border-t border-white/10 px-4 py-3 text-sm">
        {order && <>
          <div className="flex justify-between text-violet-200/80"><span>Subtotal</span><span className="tabular-nums">{money(subtotal(order))}</span></div>
          {discountOf(order) > 0 && <div className="flex justify-between text-sky-300"><span>Discount{order.discount?.type === "pct" ? ` (${order.discount.value}%)` : ""}</span><span className="tabular-nums">−{money(discountOf(order))}</span></div>}
          {balance(order) !== total(order) && <div className="flex justify-between text-violet-200/80"><span>Paid</span><span className="tabular-nums">{money(total(order) - balance(order))}</span></div>}
        </>}
        {cart.length > 0 && <div className="flex justify-between text-violet-300"><span>New items</span><span className="tabular-nums">+{money(cartTotal)}</span></div>}
        <div className="flex items-baseline justify-between pt-1">
          <span className="text-xs font-semibold uppercase tracking-wider text-violet-100/90">{order && balance(order) !== total(order) ? "To pay" : "Total"}</span>
          <span className="text-2xl font-bold tabular-nums text-white">{money((order ? balance(order) : 0) + cartTotal)}</span>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 border-t border-white/10 p-3">
        <button className={`${btn2} px-2`} disabled={!order || !mgr} title={mgr ? "Discount" : "Manager or owner only"} onClick={() => setPanel("discount")}><Percent className="size-4" />Discount</button>
        <button className={`${btn2} px-2`} disabled={!order} onClick={() => setPanel("move")}><ArrowRightLeft className="size-4" />Move</button>
        {mgr && order && !order.payments.length
          ? <button className={`${danger} px-2`} onClick={() => { if (confirm("Cancel this order?")) { cancelOrder(order.id); change("new") } }}><Trash2 className="size-4" />Cancel</button>
          : <button className={`${btn2} px-2`} disabled={!order || order.billRequested} onClick={() => order && requestBill(order.id)}><Receipt className="size-4" />{order?.billRequested ? "Bill asked" : "Bill"}</button>}
      </div>
    </aside>
  )

  /* ---------- Menu (right) ---------- */
  const menu = (
    <section className="order-1 flex min-h-0 min-w-0 flex-1 flex-col gap-3 md:order-2">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-violet-200/75" />
          <input className={`${input} h-11 w-full pl-10`} placeholder="Search products" value={q} onChange={e => setQ(e.target.value)} />
          {q && <button className="absolute right-3 top-1/2 -translate-y-1/2 text-violet-200/80" onClick={() => setQ("")} aria-label="Clear search"><X className="size-4" /></button>}
        </div>
        {table && <button className="h-11 rounded-xl border border-stone-900/10 bg-white px-4 text-sm font-semibold text-stone-900 shadow-sm hover:bg-stone-50" onClick={() => nav("/")} title="Back to the floor plan">Floor</button>}
      </div>

      <div className="flex min-h-[320px] flex-1 gap-3 md:min-h-0">
        <nav className="flex w-28 shrink-0 flex-col gap-1.5 overflow-y-auto sm:w-36">
          {["All", ...cats].map(c => {
            const on = c === cat
            return (
              <button key={c} onClick={() => setCat(c)}
                className={`flex min-h-12 items-center gap-2 rounded-2xl border px-3 text-left text-[15px] font-semibold capitalize transition active:scale-[.97] ${on ? "border-violet-700 bg-violet-700 text-white shadow-[0_6px_16px_-6px_rgba(109,40,217,.8)]" : "border-stone-900/10 bg-white text-stone-900 shadow-sm hover:bg-stone-50"}`}>
                <span className={`size-2.5 shrink-0 rounded-full ${c === "All" ? "bg-stone-400" : DOT[color(c)]}`} />
                <span className="min-w-0 flex-1 truncate">{c}</span>
              </button>
            )
          })}
        </nav>

        <div className="grid min-w-0 flex-1 auto-rows-[7.5rem] grid-cols-2 content-start gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {prods.map(p => {
            const n = cart.filter(l => l.p.id === p.id).reduce((a, l) => a + l.qty, 0)
            return (
              <button key={p.id} disabled={p.soldOut || disabled} onClick={() => tap(p)}
                className={`group relative overflow-hidden rounded-2xl bg-gradient-to-br ${TILE[color(p.category)]} p-3 text-left shadow-lg shadow-black/30 ring-1 ring-white/10 transition duration-150 hover:-translate-y-0.5 hover:ring-white/30 active:scale-[.96] disabled:pointer-events-none disabled:opacity-35`}>
                {p.image && <><ProductImage p={p} className="absolute inset-0 size-full" /><span className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/40 to-black/10" /></>}
                <span className="relative block text-[15px] font-bold leading-snug text-white [text-shadow:0_1px_2px_rgba(0,0,0,.4)]">{p.name}</span>
                <span className="absolute bottom-2.5 left-3 text-[11px] font-medium text-white/90">{p.soldOut ? "Sold out" : groupsOf(p).length ? "options" : ""}</span>
                <span className="absolute bottom-2.5 right-3 text-sm font-bold tabular-nums text-white">{money(p.price)}</span>
                {n > 0 && <span className="pop absolute right-2 top-2 grid size-7 place-items-center rounded-full bg-white text-xs font-bold text-violet-700 shadow">{n}</span>}
              </button>
            )
          })}
          {!prods.length && <p className="col-span-full py-12 text-center text-sm font-medium text-stone-700">No products match.</p>}
        </div>
      </div>

      {/* Actions */}
      <div className="flex gap-2">
        <button className={actionSoft} disabled={!order} onClick={printNow} title="Print the bill"><Printer className="size-4" />Print bill</button>
        <button className={actionSoft} disabled={!order || !order.items.some(i => !i.paid) || due <= 0} onClick={() => { setPicked([]); setPanel("split") }}><Split className="size-4" />Split</button>
        <button className={`${action} border border-fuchsia-700 bg-fuchsia-600 text-white shadow-sm hover:bg-fuchsia-500`} disabled={!order || due <= 0} onClick={() => { setPicked([]); setAmount(""); setPanel("pay") }}>
          <Wallet className="size-4" />Pay{order ? ` · ${money(due)}` : ""}
        </button>
        <button className={`${btn} h-12 flex-[1.4] rounded-2xl text-base`} disabled={!cart.length || disabled} onClick={send} title="Send the new items">
          <Check className="size-5" strokeWidth={3} />{cart.length ? `Send · ${money(cartTotal)}` : "Send"}
        </button>
      </div>
    </section>
  )

  const servedBy = servedByOther(s, order, me)
  if (servedBy) return (
    <div className="grid flex-1 place-items-center p-6">
      <div className="pop w-full max-w-sm rounded-3xl border border-white/10 bg-[#110e24]/90 p-6 text-center text-violet-50 shadow-[0_0_60px_-20px_rgba(139,92,246,.6)]">
        <span className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-600 shadow-[0_0_20px_-4px_rgba(168,85,247,.9)]">
          <Lock className="size-6 text-white" />
        </span>
        <h2 className="text-lg font-bold text-white">{table?.name ?? "This order"} is served by {servedBy}</h2>
        <p className="mt-1.5 text-sm text-violet-100">Only {servedBy} or a manager can open this table.</p>
        <button className={`${btn} mt-5 h-11 w-full rounded-2xl`} onClick={() => nav("/")}>Back to tables</button>
      </div>
    </div>
  )

  return (
    <div className="flex flex-col gap-3 text-violet-50 md:min-h-0 md:flex-1 md:flex-row">
      {pick && <Picker p={pick.p} initialQty={pick.qty} onClose={() => setPick(null)} onAdd={l => setCart(c => addLine(c, l))} />}
      {ticket}
      {menu}

      {msg && <div role="status" className={`pop fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-2xl border px-4 py-2.5 text-sm font-medium shadow-xl backdrop-blur ${msg.bad ? "border-rose-400/40 bg-rose-950/90 text-rose-100" : "border-sky-400/40 bg-[#0d1530]/90 text-sky-100"}`}>{msg.text}</div>}

      {panel === "split" && order && (
        <SplitBill order={order} onClose={() => setPanel(null)} onPayItems={payUnits} onPayAmount={payShare} />
      )}

      {panel === "pay" && order && (
        <PayDialog order={order} picked={picked} charge={charge} mgr={mgr} onClose={closePay} onPay={doPay} />
      )}

      {panel === "discount" && order && mgr && (
        <Dialog onClose={() => setPanel(null)} title="Discount">
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-white/5 p-1">
            {(["pct", "amt"] as const).map(t => <button key={t} onClick={() => setDType(t)} className={`h-9 rounded-lg text-sm font-semibold ${dType === t ? "bg-violet-500/40 text-white" : "text-violet-100/90"}`}>{t === "pct" ? "Percent %" : "Amount ден"}</button>)}
          </div>
          <input autoFocus className={`${input} h-12 w-full text-center text-2xl font-bold`} type="number" inputMode="decimal" placeholder={dType === "pct" ? "10" : "100"} value={dVal} onChange={e => setDVal(e.target.value)} />
          {dType === "pct" && <div className="flex gap-1.5">{[5, 10, 15, 20, 50].map(v => <button key={v} className={`${btn2} flex-1 px-1 text-xs`} onClick={() => setDVal(String(v))}>{v}%</button>)}</div>}
          <div className="flex gap-2">
            {order.discount && <button className={`${btn2} flex-1`} onClick={() => { setDiscount(order.id); setPanel(null) }}>Remove discount</button>}
            <button className={`${btn} flex-1`} disabled={!(Number(dVal) > 0)} onClick={() => { setDiscount(order.id, { type: dType, value: Number(dVal) }); setDVal(""); setPanel(null) }}>Apply</button>
          </div>
        </Dialog>
      )}

      {panel === "move" && order && (
        <MovePicker order={order} mgr={mgr} onMove={moveTo} onClose={() => setPanel(null)} />
      )}

      {panel === "paid" && paid && paidOrder && (
        <Dialog onClose={finishPaid} title="Payment recorded">
          <div className="rounded-2xl bg-white/5 p-4 text-center">
            <span className="mx-auto mb-2 grid size-12 place-items-center rounded-full bg-violet-500/30 text-white"><Check className="size-6" strokeWidth={3} /></span>
            {paid.change > 0
              ? <><p className="text-sm text-violet-100">Give back change</p><p className="text-3xl font-bold tabular-nums text-white">{money(paid.change)}</p></>
              : <p className="text-lg font-semibold text-white">{balance(paidOrder) > 0 ? `Still to pay: ${money(balance(paidOrder))}` : "Paid in full"}</p>}
          </div>
          <div className="max-h-[38vh] overflow-y-auto rounded-xl shadow-inner ring-1 ring-white/10">
            <ReceiptPaper order={paidOrder} paid={paid} printedAt={printedAt || (paidOrder.payments.find(x => x.id === paid.paymentId)?.at ?? 0)} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button className={`${btn2} h-12`} onClick={finishPaid}>Done</button>
            <button className={`${btn} h-12 text-base`} onClick={printNow}><Printer className="size-5" />Print receipt</button>
          </div>
        </Dialog>
      )}

      {/* What window.print() prints: the receipt of the payment just made, otherwise the open bill. */}
      {(paid && paidOrder ? paidOrder : order) && (
        <div id="receipt" className="hidden print:block">
          <ReceiptPaper order={(paid && paidOrder ? paidOrder : order)!} paid={paid && paidOrder ? paid : undefined} printedAt={printedAt} />
        </div>
      )}
    </div>
  )
}
