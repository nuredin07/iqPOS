// End-of-day report (Z report) with cash count. Managers and owners.
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { BarChart3, Check, ChevronLeft, ChevronRight, Lock, Printer, RefreshCw, Table2 } from "lucide-react"
import { cafeName, money } from "./store"
import { api } from "./utils/api"
import { btn, btn2, card, input } from "./ui"

type Report = {
  orders: { paid: number; cancelled: number; cancelledValue: number; openNow: number; openValue: number }
  sales: { gross: number; discounts: number; net: number; average: number }
  payments: { cash: number; card: number; cashRefunds: number; cardRefunds: number; collected: number }
  cashExpected: number
  products: { name: string; qty: number; revenue: number }[]
  waiters: { name: string; orders: number; revenue: number }[]
  cashiers: { name: string; cash: number; card: number; refunds: number }[]
  hours: { hour: number; revenue: number }[]
  voids: { count: number; qty: number; value: number }
  discountsGiven: number
  closings: { id: string; expected_cash: number; counted_cash: number; note: string | null; closed_by_name: string | null; created_at: string }[]
  closingAvailable: boolean
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
const dayRange = (day: string) => {
  const [y, m, d] = day.split("-").map(Number)
  return { from: new Date(y, m - 1, d), to: new Date(y, m - 1, d + 1) }
}
const BAR = "#8b5cf6" // validated against the dark panel (dataviz validator: lightness, chroma, contrast pass)

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[.04] p-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-violet-100/90">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-white">{value}</p>
      {sub && <p className="text-xs text-violet-200/80">{sub}</p>}
    </div>
  )
}
function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-[#0d0a1e] p-4">
      <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-bold uppercase tracking-wider text-violet-100">{title}</h2>{right}</div>
      {children}
    </section>
  )
}
const Line = ({ l, r, strong, tone }: { l: string; r: string; strong?: boolean; tone?: string }) => (
  <div className={`flex justify-between py-1 text-[15px] ${strong ? "font-bold text-white" : "text-violet-50"} ${tone ?? ""}`}><span>{l}</span><span className="tabular-nums">{r}</span></div>
)

function HourChart({ hours }: { hours: Report["hours"] }) {
  const [tip, setTip] = useState<number | null>(null)
  const used = hours.filter(h => h.revenue !== 0)
  if (!used.length) return <p className="py-6 text-center text-sm text-violet-100/90">No payments on this day.</p>
  const first = Math.max(0, Math.min(...used.map(h => h.hour)) - 1), last = Math.min(23, Math.max(...used.map(h => h.hour)) + 1)
  const shown = hours.slice(first, last + 1)
  const max = Math.max(...shown.map(h => h.revenue), 1)
  return (
    <div className="relative">
      <div className="flex h-40 items-end gap-[2px] border-b border-white/15" role="img" aria-label="Sales per hour">
        {shown.map(h => (
          <div key={h.hour} className="relative flex h-full flex-1 items-end" onMouseEnter={() => setTip(h.hour)} onMouseLeave={() => setTip(null)} onClick={() => setTip(h.hour)}>
            <div className="w-full rounded-t-[4px] transition-opacity" style={{ height: `${Math.max(0, (h.revenue / max) * 100)}%`, background: BAR, opacity: tip === null || tip === h.hour ? 1 : 0.45 }} />
            {tip === h.hour && (
              <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg border border-white/15 bg-[#1a1535] px-2.5 py-1.5 text-xs text-white shadow-lg">
                <b>{String(h.hour).padStart(2, "0")}:00–{String(h.hour + 1).padStart(2, "0")}:00</b><br />{money(h.revenue)}
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-[2px] text-[10px] text-violet-200/80">
        {shown.map(h => <span key={h.hour} className="flex-1 text-center tabular-nums">{h.hour % 2 === first % 2 ? String(h.hour).padStart(2, "0") : ""}</span>)}
      </div>
    </div>
  )
}

export default function Reports() {
  const [day, setDay] = useState(() => iso(new Date()))
  const [r, setR] = useState<Report | null>(null), [err, setErr] = useState(""), [loadedFor, setLoadedFor] = useState(""), [busy, setBusy] = useState(false)
  const [counted, setCounted] = useState(""), [note, setNote] = useState(""), [closing, setClosing] = useState(false), [done, setDone] = useState("")
  const [hourTable, setHourTable] = useState(false)
  const [printedAt, setPrintedAt] = useState(0)

  const fetchDay = useCallback((d: string) => {
    const { from, to } = dayRange(d)
    return api<Report>(`/reports/day?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}&tz=${from.getTimezoneOffset()}`)
      .then(x => { setR(x); setErr(""); setLoadedFor(d) }, e => { setErr(e instanceof Error ? e.message : "Could not load the report"); setLoadedFor(d) })
  }, [])
  useEffect(() => { void fetchDay(day) }, [day, fetchDay])
  const load = () => { setBusy(true); void fetchDay(day).finally(() => setBusy(false)) }
  const loading = busy || loadedFor !== day

  const shift = (n: number) => { const { from } = dayRange(day); from.setDate(from.getDate() + n); setDay(iso(from)); setDone(""); setCounted("") }
  const isToday = day === iso(new Date())
  const countedN = Number(counted), diff = r && counted !== "" ? countedN - r.cashExpected : 0
  const close = async () => {
    if (!r || counted === "" || !(countedN >= 0)) return
    const { from, to } = dayRange(day)
    setClosing(true)
    try {
      const res = await api<{ difference: number }>("/reports/close", { method: "POST", body: { business_date: day, from: from.toISOString(), to: to.toISOString(), counted_cash: countedN, note: note.trim() || null, tz: from.getTimezoneOffset() } })
      setDone(res.difference === 0 ? "Day closed. The cash matches exactly." : `Day closed. Difference: ${res.difference > 0 ? "+" : ""}${money(res.difference)}.`)
      setCounted(""); setNote(""); void load()
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not close the day") } finally { setClosing(false) }
  }
  const print = () => { flushSync(() => setPrintedAt(Date.now())); window.print() }

  return (
    <div className={`${card} flex min-h-[560px] flex-1 flex-col overflow-hidden text-violet-50 md:min-h-0`}>
      <header className="flex flex-wrap items-center gap-3 border-b border-white/10 px-5 py-4">
        <span className="grid size-10 place-items-center rounded-xl bg-violet-500/25 text-violet-100"><BarChart3 className="size-5" /></span>
        <div className="mr-auto">
          <h1 className="text-2xl font-bold tracking-tight text-white">Daily report</h1>
          <p className="text-sm text-violet-100/90">Sales, payments and the cash count for one day.</p>
        </div>
        <div className="flex items-center gap-1.5">
          <button className={`${btn2} px-2.5`} onClick={() => shift(-1)} aria-label="Previous day"><ChevronLeft className="size-4" /></button>
          <input type="date" className={`${input} h-10`} value={day} max={iso(new Date())} onChange={e => e.target.value && setDay(e.target.value)} />
          <button className={`${btn2} px-2.5`} onClick={() => shift(1)} disabled={isToday} aria-label="Next day"><ChevronRight className="size-4" /></button>
          {!isToday && <button className={btn2} onClick={() => setDay(iso(new Date()))}>Today</button>}
        </div>
        <button className={btn2} onClick={() => void load()} title="Refresh"><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} /></button>
        <button className={btn} onClick={print} disabled={!r}><Printer className="size-4" />Print Z report</button>
      </header>

      {err && <p className="border-b border-rose-400/30 bg-rose-500/10 px-5 py-2 text-sm text-rose-200">{err}</p>}

      {r ? (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Tile label="Net sales" value={money(r.sales.net)} sub={r.sales.discounts ? `after ${money(r.sales.discounts)} discounts` : undefined} />
            <Tile label="Paid orders" value={String(r.orders.paid)} sub={`average ${money(r.sales.average)}`} />
            <Tile label="Cash" value={money(r.payments.cash)} />
            <Tile label="Card" value={money(r.payments.card)} />
            <Tile label="Refunds" value={money(r.payments.cashRefunds + r.payments.cardRefunds)} />
            <Tile label="Open now" value={String(r.orders.openNow)} sub={r.orders.openNow ? `${money(r.orders.openValue)} not paid yet` : "all bills closed"} />
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Section title="Sales">
              <Line l="Gross (before discounts)" r={money(r.sales.gross)} />
              <Line l="Discounts" r={`−${money(r.sales.discounts)}`} tone="text-sky-300" />
              <Line l="Net sales" r={money(r.sales.net)} strong />
              <div className="my-2 border-t border-white/10" />
              <Line l={`Cancelled orders (${r.orders.cancelled})`} r={money(r.orders.cancelledValue)} />
              <Line l={`Removed items (${r.voids.qty})`} r={money(r.voids.value)} />
              <Line l="Discounts given" r={String(r.discountsGiven)} />
            </Section>
            <Section title="Payments">
              <Line l="Cash taken" r={money(r.payments.cash)} />
              <Line l="Card taken" r={money(r.payments.card)} />
              <Line l="Cash refunded" r={`−${money(r.payments.cashRefunds)}`} />
              <Line l="Card refunded" r={`−${money(r.payments.cardRefunds)}`} />
              <Line l="Collected" r={money(r.payments.collected)} strong />
              <div className="my-2 border-t border-white/10" />
              <Line l="Cash that should be in the drawer" r={money(r.cashExpected)} strong />
            </Section>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Section title="Sales per hour" right={<button className="flex items-center gap-1.5 text-xs font-semibold text-violet-100 hover:text-white" onClick={() => setHourTable(x => !x)}>{hourTable ? <BarChart3 className="size-3.5" /> : <Table2 className="size-3.5" />}{hourTable ? "Chart" : "Table"}</button>}>
              {hourTable ? (
                <table className="w-full text-sm"><tbody>{r.hours.filter(h => h.revenue).map(h => (
                  <tr key={h.hour} className="border-t border-white/5"><td className="py-1 tabular-nums">{String(h.hour).padStart(2, "0")}:00–{String(h.hour + 1).padStart(2, "0")}:00</td><td className="text-right tabular-nums">{money(h.revenue)}</td></tr>
                ))}</tbody></table>
              ) : <HourChart hours={r.hours} />}
            </Section>
            <Section title="Best sellers">
              {r.products.length ? (
                <table className="w-full text-[15px]"><tbody>{r.products.slice(0, 10).map((p, i) => (
                  <tr key={p.name} className="border-t border-white/5 first:border-0"><td className="w-7 py-1.5 text-violet-200/80 tabular-nums">{i + 1}</td><td className="py-1.5">{p.name}</td><td className="text-right tabular-nums">{p.qty}×</td><td className="w-28 text-right font-semibold tabular-nums text-white">{money(p.revenue)}</td></tr>
                ))}</tbody></table>
              ) : <p className="text-sm text-violet-100/90">No sales.</p>}
            </Section>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Section title="Waiters (orders they opened)">
              {r.waiters.length ? r.waiters.map(w => <Line key={w.name} l={`${w.name} · ${w.orders} order${w.orders > 1 ? "s" : ""}`} r={money(w.revenue)} />) : <p className="text-sm text-violet-100/90">No sales.</p>}
            </Section>
            <Section title="Payments taken by">
              {r.cashiers.length ? r.cashiers.map(c => <Line key={c.name} l={`${c.name} · cash ${money(c.cash)} · card ${money(c.card)}`} r={c.refunds ? `refunds −${money(c.refunds)}` : ""} />) : <p className="text-sm text-violet-100/90">No payments.</p>}
            </Section>
          </div>

          <Section title="Cash count & close the day">
            {!r.closingAvailable ? (
              <p className="text-sm text-amber-100">Closing the day needs a one-time database update: ask the owner to run <code className="font-mono">npm run db:migrate</code>.</p>
            ) : (
              <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
                <div className="space-y-3">
                  <div className="flex items-center justify-between rounded-xl bg-white/5 px-4 py-3"><span className="text-sm font-semibold">Expected in the drawer</span><span className="text-xl font-bold tabular-nums text-white">{money(r.cashExpected)}</span></div>
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-violet-100">Cash counted</span>
                    <input className={`${input} h-12 w-full text-right text-xl font-bold`} type="number" inputMode="decimal" min={0} placeholder="0" value={counted} onChange={e => setCounted(e.target.value)} />
                  </label>
                  {counted !== "" && (
                    <div className={`flex items-center justify-between rounded-xl px-4 py-3 ${diff === 0 ? "bg-sky-400/15 text-sky-100" : "bg-amber-400/15 text-amber-100"}`}>
                      <span className="text-sm font-semibold">{diff === 0 ? "Matches exactly" : diff > 0 ? "More than expected" : "Less than expected"}</span>
                      <span className="text-xl font-bold tabular-nums">{diff > 0 ? "+" : ""}{money(diff)}</span>
                    </div>
                  )}
                  <input className={`${input} w-full`} placeholder="Note (optional), e.g. 200 ден paid to the supplier from the till" maxLength={1000} value={note} onChange={e => setNote(e.target.value)} />
                  <button className={`${btn} h-12 w-full text-base`} disabled={counted === "" || !(countedN >= 0) || closing} onClick={close}><Lock className="size-4" />Close the day</button>
                  {done && <p className="flex items-center gap-2 rounded-xl bg-sky-400/15 p-3 text-sm text-sky-100"><Check className="size-4" />{done}</p>}
                </div>
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-violet-100">Closings for this day</p>
                  {r.closings.length ? (
                    <ul className="space-y-2">{r.closings.map(c => {
                      const d = c.counted_cash - c.expected_cash
                      return (
                        <li key={c.id} className="rounded-xl border border-white/10 p-3 text-sm">
                          <div className="flex justify-between"><span className="font-semibold text-white">{new Date(c.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {c.closed_by_name ?? "—"}</span><span className={`font-bold tabular-nums ${d === 0 ? "text-sky-300" : "text-amber-300"}`}>{d > 0 ? "+" : ""}{money(d)}</span></div>
                          <div className="text-violet-100/90">Expected {money(c.expected_cash)} · counted {money(c.counted_cash)}</div>
                          {c.note && <div className="mt-1 italic text-violet-100/90">{c.note}</div>}
                        </li>
                      )
                    })}</ul>
                  ) : <p className="text-sm text-violet-100/90">Not closed yet.</p>}
                </div>
              </div>
            )}
          </Section>
        </div>
      ) : (
        <div className="grid flex-1 place-items-center text-sm text-violet-100/90">{loading ? "Loading…" : "No report"}</div>
      )}

      {r && (
        <div id="receipt" className="hidden print:block">
          <div className="bg-white px-3 py-4 font-mono text-[12px] leading-snug text-black">
            <p className="text-center text-[16px] font-bold uppercase">{cafeName()}</p>
            <p className="text-center font-bold">DAILY REPORT (Z)</p>
            <p className="text-center">{new Date(dayRange(day).from).toLocaleDateString()}</p>
            <div className="my-1.5 border-t border-dashed border-black" />
            {[["Paid orders", String(r.orders.paid)], ["Gross", money(r.sales.gross)], ["Discounts", `-${money(r.sales.discounts)}`], ["NET SALES", money(r.sales.net)]].map(([a, b]) => <div key={a} className="flex justify-between"><span>{a}</span><span>{b}</span></div>)}
            <div className="my-1.5 border-t border-dashed border-black" />
            {[["Cash", money(r.payments.cash)], ["Card", money(r.payments.card)], ["Cash refunds", `-${money(r.payments.cashRefunds)}`], ["Card refunds", `-${money(r.payments.cardRefunds)}`], ["Expected cash", money(r.cashExpected)]].map(([a, b]) => <div key={a} className="flex justify-between"><span>{a}</span><span>{b}</span></div>)}
            <div className="my-1.5 border-t border-dashed border-black" />
            {[["Cancelled orders", `${r.orders.cancelled} · ${money(r.orders.cancelledValue)}`], ["Removed items", `${r.voids.qty} · ${money(r.voids.value)}`], ["Open bills now", `${r.orders.openNow} · ${money(r.orders.openValue)}`]].map(([a, b]) => <div key={a} className="flex justify-between"><span>{a}</span><span>{b}</span></div>)}
            {r.closings[0] && <>
              <div className="my-1.5 border-t border-dashed border-black" />
              <div className="flex justify-between"><span>Cash counted</span><span>{money(r.closings[0].counted_cash)}</span></div>
              <div className="flex justify-between font-bold"><span>Difference</span><span>{money(r.closings[0].counted_cash - r.closings[0].expected_cash)}</span></div>
            </>}
            <p className="mt-2 text-center text-[10px]">Printed {printedAt ? new Date(printedAt).toLocaleString() : ""}</p>
          </div>
        </div>
      )}
    </div>
  )
}
