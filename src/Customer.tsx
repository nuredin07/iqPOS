import { useCallback, useEffect, useState } from "react"
import { useParams } from "react-router-dom"
import { AlertTriangle, ChevronDown, ChevronUp, Coffee, Loader2, Minus, Plus, Receipt, RefreshCw, Search, ShoppingBag, Sparkles, Trash2, X } from "lucide-react"
import Picker from "./Picker"
import { ProductImage } from "./image"
import { addLine, groupsOf, lineTotal, money, type Line, type Product } from "./store"
import { btn, btn2 } from "./ui"
import { api } from "./utils/api"

// Customer pages are opened from a QR code outside the staff shell, so they carry their own dark backdrop.
const page = "min-h-screen bg-[#07060f] bg-[radial-gradient(40rem_30rem_at_100%_-10%,rgba(124,92,255,.25),transparent_60%),radial-gradient(30rem_24rem_at_-20%_110%,rgba(192,38,211,.14),transparent_60%)] bg-fixed text-violet-50 [color-scheme:dark]"

/* Guests are not signed in, so this page talks to the public QR API (server/public.ts), never the staff store. */
type GuestOrder = { no: number; billRequested: boolean; items: { name: string; qty: number; mods: string[]; note: string }[] }
type MenuRow = { id: string; name: string; price: string | number; category: string; sold_out: boolean; mods: string | null; image: string | null }
type Menu = { cafe: { name: string }; table: { id: string; name: string; disabled: boolean }; products: MenuRow[]; order: GuestOrder | null }

const toProduct = (r: MenuRow): Product => ({
  id: r.id, name: r.name, price: Number(r.price), category: r.category, soldOut: !!r.sold_out, mods: r.mods ?? "", image: r.image ?? "",
})
const ORDER_POLL = 8000, MENU_POLL = 60000

function Screen({ title, text, retry }: { title: string; text: string; retry?: () => void }) {
  return (
    <div className={`${page} grid place-items-center p-6`}>
      <div className="max-w-xs text-center">
        <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-white/5"><Coffee className="size-7 text-violet-300" /></div>
        <p className="text-lg font-semibold text-white">{title}</p>
        <p className="mt-1 text-sm text-violet-200/60">{text}</p>
        {retry && <button className={`${btn2} mt-5 rounded-full`} onClick={retry}><RefreshCw className="size-4" />Try again</button>}
      </div>
    </div>
  )
}

export default function Customer() {
  const { tableId = "" } = useParams()
  const [menu, setMenu] = useState<Menu | null>(null), [loadErr, setLoadErr] = useState<{ msg: string; status?: number } | null>(null)
  const [order, setOrder] = useState<GuestOrder | null>(null)
  const [cart, setCart] = useState<Line[]>([]), [q, setQ] = useState(""), [pick, setPick] = useState<Product | null>(null), [sent, setSent] = useState(false)
  const [cartOpen, setCartOpen] = useState(false), [orderOpen, setOrderOpen] = useState(false), [active, setActive] = useState("")
  const [sending, setSending] = useState(false), [err, setErr] = useState("")

  const base = `/public/tables/${encodeURIComponent(tableId)}`
  const loadMenu = useCallback(() => api<Menu>(base).then(
    m => { setMenu(m); setOrder(m.order); setLoadErr(null) },
    e => setLoadErr({ msg: e instanceof Error ? e.message : "Could not load the menu", status: (e as { status?: number }).status }),
  ), [base])

  useEffect(() => {
    void loadMenu()
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") api<{ order: GuestOrder | null }>(`${base}/order`).then(r => setOrder(r.order), () => {})
    }, ORDER_POLL)
    const menuPoll = window.setInterval(() => { if (document.visibilityState === "visible") void loadMenu() }, MENU_POLL)
    return () => { window.clearInterval(poll); window.clearInterval(menuPoll) }
  }, [base, loadMenu])

  if (loadErr && !menu) return loadErr.status === 404
    ? <Screen title="This QR code is not valid" text="Please ask a waiter for help." />
    : <Screen title="Can't reach the café" text={`${loadErr.msg}. Check your connection.`} retry={() => void loadMenu()} />
  if (!menu) return <div className={`${page} grid place-items-center`}><Loader2 className="size-7 animate-spin text-violet-300" /></div>
  if (menu.table.disabled) return <Screen title={`${menu.table.name} isn't taking orders`} text="Please ask a waiter to help you order." />

  const table = menu.table, products = menu.products.map(toProduct)
  const total = cart.reduce((a, l) => a + lineTotal(l), 0)
  const count = cart.reduce((a, l) => a + l.qty, 0)
  const tap = (p: Product) => groupsOf(p).length ? setPick(p) : setCart(c => addLine(c, { p, qty: 1, note: "", picks: [] }))
  const inCart = (p: Product) => cart.filter(l => l.p.id === p.id).reduce((a, l) => a + l.qty, 0)
  const setQty = (i: number, d: number) => setCart(c => c.map((x, j) => j === i ? { ...x, qty: x.qty + d } : x).filter(x => x.qty > 0))
  const place = async () => {
    if (sending || !cart.length) return
    setSending(true); setErr("")
    try {
      const r = await api<{ order: GuestOrder }>(`${base}/orders`, {
        method: "POST",
        body: { items: cart.map(l => ({ product_id: l.p.id, qty: l.qty, note: l.note, picks: l.picks.map(x => ({ group: x.group, name: x.name })) })) },
      })
      setOrder(r.order); setCart([]); setCartOpen(false); setSent(true); setOrderOpen(true)
      window.scrollTo({ top: 0, behavior: "smooth" })
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Your order could not be sent. Please try again.")
      void loadMenu() // pick up sold-out items or menu changes
    } finally {
      setSending(false)
    }
  }
  const askBill = async () => {
    try { setOrder((await api<{ order: GuestOrder }>(`${base}/bill`, { method: "POST" })).order) }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not request the bill") }
  }

  const cats = [...new Set(products.map(p => p.category))]
  const sections = cats.map(c => [c, products.filter(p => p.category === c && p.name.toLowerCase().includes(q.trim().toLowerCase()))] as const).filter(([, ps]) => ps.length)
  const jump = (c: string) => { setActive(c); document.getElementById(`cat-${c}`)?.scrollIntoView({ behavior: "smooth", block: "start" }) }

  return (
    <div className={page}>
      {pick && <Picker p={pick} onClose={() => setPick(null)} onAdd={l => setCart(c => addLine(c, l))} />}

      <div className="mx-auto max-w-md pb-36">
        {/* Hero */}
        <header className="px-5 pb-4 pt-[max(1.5rem,env(safe-area-inset-top))]">
          <div className="flex items-center gap-3">
            <div className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-violet-500 to-indigo-600 shadow-[0_0_30px_-6px_rgba(139,92,246,.9)]">
              <Coffee className="size-6 text-white" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-xl font-semibold text-white">{menu.cafe.name}</h1>
              <p className="text-sm text-violet-200/60">Order from your phone</p>
            </div>
            <span className="shrink-0 rounded-full border border-violet-400/30 bg-violet-500/15 px-3 py-1 text-sm font-medium text-violet-100">{table.name}</span>
          </div>
        </header>

        {/* Sticky search + categories */}
        <div className="sticky top-0 z-30 space-y-3 border-b border-white/5 bg-[#07060f]/85 px-5 py-3 backdrop-blur-xl">
          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-violet-200/40" />
            <input className="w-full rounded-full border border-white/10 bg-white/5 py-2.5 pl-11 pr-10 text-sm text-violet-50 placeholder:text-violet-200/40 transition focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-400/25"
              placeholder="Search the menu" value={q} onChange={e => setQ(e.target.value)} />
            {q && <button aria-label="Clear search" onClick={() => setQ("")} className="absolute right-3 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-violet-200"><X className="size-3.5" /></button>}
          </div>
          {sections.length > 1 && (
            <div className="-mx-5 flex gap-2 overflow-x-auto px-5 [scrollbar-width:none]">
              {sections.map(([c]) => (
                <button key={c} onClick={() => jump(c)}
                  className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-medium capitalize transition active:scale-95 ${active === c ? "bg-white text-[#07060f]" : "bg-white/5 text-violet-200/70 hover:bg-white/10"}`}>{c}</button>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-6 px-5 pt-4">
          {sent && (
            <div className="pop flex items-start gap-3 rounded-2xl border border-sky-400/30 bg-sky-400/10 p-4">
              <Sparkles className="mt-0.5 size-5 shrink-0 text-sky-300" />
              <div className="flex-1 text-sm">
                <p className="font-semibold text-sky-100">Thank you!</p>
                <p className="text-sky-200/80">Your order was sent to the staff.</p>
              </div>
              <button aria-label="Dismiss" onClick={() => setSent(false)} className="text-sky-200/60"><X className="size-4" /></button>
            </div>
          )}

          {err && !cartOpen && (
            <div className="pop flex items-start gap-3 rounded-2xl border border-rose-400/30 bg-rose-500/10 p-4 text-sm text-rose-200">
              <AlertTriangle className="mt-0.5 size-5 shrink-0" /><p className="flex-1">{err}</p>
              <button aria-label="Dismiss" onClick={() => setErr("")} className="text-rose-200/60"><X className="size-4" /></button>
            </div>
          )}

          {/* Existing order at this table */}
          {order && (
            <section className="overflow-hidden rounded-3xl border border-white/10 bg-[#110e24]/80 backdrop-blur-xl">
              <button onClick={() => setOrderOpen(o => !o)} className="flex w-full items-center gap-3 p-4 text-left">
                <span className="grid size-9 place-items-center rounded-xl bg-violet-500/20"><Receipt className="size-4 text-violet-200" /></span>
                <span className="flex-1">
                  <span className="block font-semibold text-white">Your order #{order.no}</span>
                  <span className="text-xs text-violet-200/50">{order.items.reduce((a, i) => a + i.qty, 0)} item(s) · tap to {orderOpen ? "hide" : "view"}</span>
                </span>
                {orderOpen ? <ChevronUp className="size-4 text-violet-200/50" /> : <ChevronDown className="size-4 text-violet-200/50" />}
              </button>
              {orderOpen && (
                <div className="pop space-y-3 border-t border-white/5 p-4">
                  <ul className="space-y-2 text-sm">
                    {order.items.map((i, n) => (
                      <li key={n} className="flex gap-3">
                        <span className="w-6 shrink-0 font-semibold text-violet-300">{i.qty}×</span>
                        <span className="flex-1">{i.name}{i.mods.length > 0 && <span className="block text-xs text-violet-200/50">{i.mods.join(", ")}</span>}{i.note && <span className="block text-xs italic text-amber-300/80">{i.note}</span>}</span>
                      </li>
                    ))}
                  </ul>
                  <button className={`${order.billRequested ? btn2 : btn} w-full rounded-full`} disabled={order.billRequested} onClick={() => void askBill()}>
                    <Receipt className="size-4" />{order.billRequested ? "Bill requested — a waiter is coming" : "Request the bill"}
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Menu */}
          {sections.length ? sections.map(([c, ps]) => (
            <section key={c} id={`cat-${c}`} className="scroll-mt-32">
              <h2 className="mb-3 flex items-baseline gap-2 text-lg font-semibold capitalize text-white">{c}<span className="text-xs font-normal text-violet-200/40">{ps.length}</span></h2>
              <div className="space-y-2.5">
                {ps.map(p => {
                  const n = inCart(p), opts = groupsOf(p).length > 0
                  return (
                    <button key={p.id} disabled={p.soldOut} onClick={() => tap(p)}
                      className={`group flex w-full items-center gap-4 rounded-2xl border p-3 text-left transition active:scale-[.98] disabled:active:scale-100 ${n ? "border-violet-400/40 bg-violet-500/10" : "border-white/10 bg-[#110e24]/70 hover:border-violet-400/30"} ${p.soldOut ? "opacity-45" : ""}`}>
                      <ProductImage p={p} className={`size-20 shrink-0 rounded-xl text-2xl ${p.soldOut ? "grayscale" : ""}`} />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-white">{p.name}</p>
                        <p className="mt-0.5 text-sm">
                          {p.soldOut ? <span className="text-rose-300">Sold out</span> : <span className="font-medium text-sky-300">{money(p.price)}</span>}
                          {opts && !p.soldOut && <span className="text-violet-200/40"> · customisable</span>}
                        </p>
                      </div>
                      {!p.soldOut && (
                        <span className={`relative grid size-10 shrink-0 place-items-center rounded-full transition ${n ? "bg-violet-500 text-white shadow-[0_0_20px_-4px_rgba(139,92,246,.9)]" : "bg-white/10 text-violet-100 group-hover:bg-violet-500 group-hover:text-white"}`}>
                          {n ? <span className="text-sm font-semibold tabular-nums">{n}</span> : <Plus className="size-5" />}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </section>
          )) : (
            <div className="py-16 text-center">
              <Search className="mx-auto mb-3 size-8 text-violet-300/40" />
              <p className="text-sm text-violet-200/60">{q ? `Nothing found for “${q}”` : "The menu is empty right now."}</p>
            </div>
          )}
        </div>
      </div>

      {/* Cart */}
      {cart.length > 0 && (
        <>
          {cartOpen && <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm" onClick={() => setCartOpen(false)} />}
          <div className="pop fixed inset-x-0 bottom-0 z-40 mx-auto max-w-md">
            {cartOpen ? (
              <div className="flex max-h-[80vh] flex-col rounded-t-[2rem] border border-white/10 bg-[#100d22] shadow-[0_-20px_80px_-20px_rgba(139,92,246,.6)]">
                <div className="flex items-center justify-between px-5 pb-2 pt-5">
                  <h2 className="flex items-center gap-2 text-lg font-semibold text-white"><ShoppingBag className="size-5 text-violet-300" />Your basket</h2>
                  <button aria-label="Close basket" onClick={() => setCartOpen(false)} className="grid size-9 place-items-center rounded-full bg-white/5 text-violet-200/70"><ChevronDown className="size-4" /></button>
                </div>
                <ul className="flex-1 divide-y divide-white/5 overflow-y-auto px-5">
                  {cart.map((l, i) => (
                    <li key={i} className="flex items-center gap-3 py-3">
                      <ProductImage p={l.p} className="size-12 shrink-0 rounded-lg" />
                      <div className="min-w-0 flex-1 text-sm">
                        <p className="font-medium text-white">{l.p.name}</p>
                        {l.picks.length > 0 && <p className="text-xs text-violet-200/50">{l.picks.map(x => x.name).join(", ")}</p>}
                        {l.note && <p className="text-xs italic text-amber-300/80">{l.note}</p>}
                        <p className="mt-0.5 text-sky-300">{money(lineTotal(l))}</p>
                      </div>
                      <div className="flex items-center rounded-full border border-white/10 bg-white/5">
                        <button aria-label={l.qty > 1 ? "Less" : "Remove"} className="grid size-8 place-items-center rounded-full text-violet-100" onClick={() => setQty(i, -1)}>
                          {l.qty > 1 ? <Minus className="size-3.5" /> : <Trash2 className="size-3.5 text-rose-300" />}
                        </button>
                        <span className="w-5 text-center text-sm font-semibold tabular-nums">{l.qty}</span>
                        <button aria-label="More" className="grid size-8 place-items-center rounded-full text-violet-100" onClick={() => setQty(i, 1)}><Plus className="size-3.5" /></button>
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="space-y-3 border-t border-white/10 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                  <div className="flex justify-between text-base"><span className="text-violet-200/70">Total</span><span className="font-semibold text-white">{money(total)}</span></div>
                  {err && <p className="flex items-start gap-2 rounded-2xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{err}</p>}
                  <button className={`${btn} h-12 w-full rounded-full text-base`} disabled={sending} onClick={() => void place()}>
                    {sending ? <><Loader2 className="size-4 animate-spin" />Sending…</> : <>Place order · {money(total)}</>}
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
                <button onClick={() => setCartOpen(true)}
                  className="flex h-14 w-full items-center gap-3 rounded-full bg-gradient-to-br from-violet-500 to-indigo-600 px-2 pr-5 text-white shadow-[0_10px_40px_-8px_rgba(139,92,246,.9)] transition active:scale-[.98]">
                  <span className="grid size-10 place-items-center rounded-full bg-white/20 text-sm font-semibold tabular-nums">{count}</span>
                  <span className="flex-1 text-left font-semibold">View basket</span>
                  <span className="font-semibold">{money(total)}</span>
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
