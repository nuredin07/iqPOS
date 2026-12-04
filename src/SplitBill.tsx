// Split the bill: move single units of items from "On the bill" to "Paying now" (drag, or tap on tablets),
// or split the remaining balance evenly between guests. Payment itself happens in the POS pay dialog.
import { useState, type DragEvent } from "react"
import { ArrowLeft, ArrowRight, ChevronsLeft, ChevronsRight, GripVertical, Minus, Plus, Split, Users, Wallet, X } from "lucide-react"
import { balance, money, subtotal, total, type Item, type Order } from "./store"
import { btn, btn2, card } from "./ui"

const DRAG = "application/x-split-item"

function Line({ i, qty, side, onTap, onAll }: { i: Item; qty: number; side: "left" | "right"; onTap: () => void; onAll: () => void }) {
  return (
    <li draggable onDragStart={e => { e.dataTransfer.setData(DRAG, `${side}:${i.id}`); e.dataTransfer.effectAllowed = "move" }}
      className={`pop group flex cursor-grab items-center gap-2 rounded-2xl border p-2.5 transition active:cursor-grabbing ${side === "right" ? "border-sky-400/40 bg-sky-400/10" : "border-white/10 bg-white/[.04] hover:border-violet-400/40"}`}>
      {side === "left" && <GripVertical className="size-4 shrink-0 text-violet-200/50" />}
      <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={onTap} title={side === "left" ? "Move one to Paying now" : "Move one back"}>
        <span className={`grid size-9 shrink-0 place-items-center rounded-xl text-base font-bold tabular-nums ${side === "right" ? "bg-sky-400 text-[#07060f]" : "bg-violet-500/30 text-white"}`}>{qty}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold text-white">{i.name}</span>
          {i.mods.length > 0 && <span className="block truncate text-xs text-sky-300">+ {i.mods.join(", ")}</span>}
          <span className="block text-xs text-violet-200/80">{qty} × {money(i.price)}</span>
        </span>
        <span className="shrink-0 text-[15px] font-semibold tabular-nums text-white">{money(i.price * qty)}</span>
      </button>
      {qty > 1 && (
        <button className="grid size-9 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/5 text-violet-100 hover:bg-white/10" onClick={onAll}
          title={side === "left" ? `Move all ${qty}` : `Move all ${qty} back`}>
          {side === "left" ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
        </button>
      )}
      {side === "right" && <GripVertical className="size-4 shrink-0 text-sky-200/60" />}
    </li>
  )
}

export function SplitBill({ order, onPayItems, onPayAmount, onClose }: {
  order: Order
  /** itemId → how many units of that line are being paid now */
  onPayItems: (units: Record<string, number>) => void
  onPayAmount: (amount: number) => void
  onClose: () => void
}) {
  const [tab, setTab] = useState<"items" | "even">("items")
  const [moved, setMoved] = useState<Record<string, number>>({})
  const [people, setPeople] = useState(2)
  const [over, setOver] = useState<"left" | "right" | null>(null)

  const unpaid = order.items.filter(i => !i.paid)
  const paidItems = order.items.filter(i => i.paid)
  const left = unpaid.filter(i => i.qty - (moved[i.id] ?? 0) > 0)
  const right = unpaid.filter(i => (moved[i.id] ?? 0) > 0)
  const move = (id: string, n: number) => setMoved(m => {
    const it = unpaid.find(i => i.id === id)
    if (!it) return m
    return { ...m, [id]: Math.max(0, Math.min(it.qty, (m[id] ?? 0) + n)) }
  })

  // Same maths as shareOf in the store: the items' share of the (discounted) total, capped at what's left.
  const sub = subtotal(order), bal = balance(order)
  const rightRaw = right.reduce((a, i) => a + i.price * (moved[i.id] ?? 0), 0)
  const allMoved = unpaid.length > 0 && unpaid.every(i => (moved[i.id] ?? 0) >= i.qty)
  const share = !rightRaw ? 0 : allMoved ? bal : Math.min(bal, Math.round((rightRaw * total(order)) / (sub || 1)))
  const units = right.reduce((a, i) => a + (moved[i.id] ?? 0), 0)

  const drop = (side: "left" | "right") => (e: DragEvent) => {
    e.preventDefault(); setOver(null)
    const [from, id] = e.dataTransfer.getData(DRAG).split(":")
    if (id && from !== side) move(id, side === "right" ? 1 : -1)
  }
  const zone = (side: "left" | "right") => ({
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); setOver(side) } },
    onDragLeave: () => setOver(null),
    onDrop: drop(side),
  })
  const perPerson = Math.ceil(bal / people)

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/65 p-3 backdrop-blur-sm" onClick={onClose}>
      <div className={`${card} pop flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden`} onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <span className="grid size-10 place-items-center rounded-xl bg-sky-400/20 text-sky-200"><Split className="size-5" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-white">Split the bill</h2>
            <p className="text-sm text-violet-200/80">Left to pay on this order: <b className="text-white">{money(bal)}</b></p>
          </div>
          <div className="flex rounded-xl bg-white/5 p-1">
            <button onClick={() => setTab("items")} className={`h-9 rounded-lg px-3 text-sm font-semibold ${tab === "items" ? "bg-violet-500/40 text-white" : "text-violet-200/80"}`}>By items</button>
            <button onClick={() => setTab("even")} className={`h-9 rounded-lg px-3 text-sm font-semibold ${tab === "even" ? "bg-violet-500/40 text-white" : "text-violet-200/80"}`}>Split evenly</button>
          </div>
          <button className="grid size-9 place-items-center rounded-full bg-white/5 text-violet-100 hover:bg-white/10" onClick={onClose} aria-label="Close"><X className="size-4" /></button>
        </div>

        {tab === "items" ? (
          <>
            <div className="grid min-h-0 flex-1 gap-3 overflow-hidden p-4 md:grid-cols-2">
              <section {...zone("left")} className={`flex min-h-48 flex-col rounded-2xl border-2 border-dashed p-3 transition ${over === "left" ? "border-violet-400/70 bg-violet-500/10" : "border-transparent bg-black/20"}`}>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-violet-100">On the bill</h3>
                  <button className={`${btn2} px-3 py-1.5 text-xs`} disabled={!left.length} onClick={() => setMoved(Object.fromEntries(unpaid.map(i => [i.id, i.qty])))}>Move all<ChevronsRight className="size-3.5" /></button>
                </div>
                <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
                  {left.map(i => <Line key={i.id} i={i} qty={i.qty - (moved[i.id] ?? 0)} side="left" onTap={() => move(i.id, 1)} onAll={() => move(i.id, i.qty)} />)}
                  {!left.length && <li className="py-8 text-center text-sm text-violet-200/80">Everything is in “Paying now”.</li>}
                </ul>
                {paidItems.length > 0 && (
                  <div className="mt-3 border-t border-white/10 pt-2">
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-violet-200/75">Already paid</p>
                    <ul className="space-y-0.5 text-sm text-violet-200/70">
                      {paidItems.map(i => <li key={i.id} className="flex justify-between line-through"><span>{i.qty}× {i.name}</span><span className="tabular-nums">{money(i.price * i.qty)}</span></li>)}
                    </ul>
                  </div>
                )}
              </section>

              <section {...zone("right")} className={`flex min-h-48 flex-col rounded-2xl border-2 border-dashed p-3 transition ${over === "right" ? "border-sky-400/80 bg-sky-400/10" : "border-sky-400/30 bg-sky-400/[.04]"}`}>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-sky-200">Paying now</h3>
                  <button className={`${btn2} px-3 py-1.5 text-xs`} disabled={!right.length} onClick={() => setMoved({})}><ChevronsLeft className="size-3.5" />Clear</button>
                </div>
                <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
                  {right.map(i => <Line key={i.id} i={i} qty={moved[i.id] ?? 0} side="right" onTap={() => move(i.id, -1)} onAll={() => move(i.id, -i.qty)} />)}
                  {!right.length && (
                    <li className="grid h-full min-h-40 place-items-center text-center text-sm text-sky-100/80">
                      <span><ArrowRight className="mx-auto mb-2 size-6" />Drag items here, or tap them,<br />to pay for them separately.</span>
                    </li>
                  )}
                </ul>
              </section>
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-white/10 px-5 py-4">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-violet-200/80">{units ? `${units} item${units > 1 ? "s" : ""} selected` : "Nothing selected yet"}{order.discount && units ? " · discount shared fairly" : ""}</p>
                <p className="text-2xl font-bold tabular-nums text-white">{money(share)}</p>
              </div>
              <button className={`${btn2} h-12`} onClick={onClose}><ArrowLeft className="size-4" />Back</button>
              <button className={`${btn} h-12 px-6 text-base`} disabled={!units} onClick={() => onPayItems(moved)}><Wallet className="size-5" />Pay {money(share)}</button>
            </div>
          </>
        ) : (
          <div className="space-y-5 p-6">
            <div className="flex flex-col items-center gap-3">
              <p className="text-sm font-semibold uppercase tracking-wider text-violet-100">How many people are still paying?</p>
              <div className="flex items-center gap-4">
                <button className="grid size-14 place-items-center rounded-2xl border border-white/10 bg-white/5 text-white hover:bg-white/10 disabled:opacity-30" disabled={people <= 2} onClick={() => setPeople(p => p - 1)} aria-label="Fewer"><Minus className="size-6" /></button>
                <span className="flex w-28 items-center justify-center gap-2 text-5xl font-bold tabular-nums text-white"><Users className="size-7 text-violet-300" />{people}</span>
                <button className="grid size-14 place-items-center rounded-2xl border border-white/10 bg-white/5 text-white hover:bg-white/10 disabled:opacity-30" disabled={people >= 20} onClick={() => setPeople(p => p + 1)} aria-label="More"><Plus className="size-6" /></button>
              </div>
            </div>
            <div className="mx-auto max-w-sm rounded-2xl bg-white/5 p-5 text-center">
              <p className="text-sm text-violet-100">Each person pays</p>
              <p className="text-4xl font-bold tabular-nums text-white">{money(perPerson)}</p>
              <p className="mt-1 text-xs text-violet-200/80">{money(bal)} ÷ {people}{perPerson * people !== bal ? " · the last share is a little less" : ""}</p>
            </div>
            <div className="mx-auto flex max-w-sm gap-2">
              <button className={`${btn2} h-12 flex-1`} onClick={onClose}><ArrowLeft className="size-4" />Back</button>
              <button className={`${btn} h-12 flex-[2] text-base`} disabled={bal <= 0} onClick={() => onPayAmount(Math.min(perPerson, bal))}><Wallet className="size-5" />Pay one share</button>
            </div>
            <p className="text-center text-xs text-violet-200/80">Take one person's payment, then open Split again and choose how many people are left. Each share is worked out from what is still unpaid.</p>
          </div>
        )}
      </div>
    </div>
  )
}
