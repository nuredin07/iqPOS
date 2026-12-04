// Printed receipt (80 mm thermal paper). The same layout is used for the pre-payment bill and for the
// receipt after a payment. index.css prints only the element with id="receipt".
import { cafeName, discountOf, money, orderLabel, staffName, subtotal, total, type Order, type Payment, useStore } from "./store"

export type PaidInfo = { paymentId: string; tendered: number; change: number }

const time = (t: number) => new Date(t).toLocaleString([], { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })
const Row = ({ l, r, bold, big }: { l: string; r: string; bold?: boolean; big?: boolean }) => (
  <div className={`flex justify-between gap-2 ${bold ? "font-bold" : ""} ${big ? "text-[15px]" : ""}`}><span>{l}</span><span className="text-right tabular-nums">{r}</span></div>
)
const Rule = ({ double }: { double?: boolean }) => <div className={`my-1.5 border-t ${double ? "border-double border-t-4" : "border-dashed"} border-black`} />

export function ReceiptPaper({ order, paid, printedAt }: { order: Order; paid?: PaidInfo; printedAt: number }) {
  const s = useStore()
  const payment: Payment | undefined = paid ? order.payments.find(p => p.id === paid.paymentId) : undefined
  const itemCount = order.items.reduce((a, i) => a + i.qty, 0)
  const d = discountOf(order)

  return (
    <div className="w-full bg-white px-3 py-4 font-mono text-[12px] leading-snug text-black">
      <p className="text-center text-[17px] font-bold uppercase tracking-wide">{cafeName()}</p>
      <p className="mt-0.5 text-center text-[13px] font-bold">{paid ? "RECEIPT" : "BILL — NOT PAID"}</p>
      <Rule />
      {paid && <Row l="Receipt no." r={`${order.no}-${order.payments.findIndex(p => p.id === paid.paymentId) + 1}`} />}
      <Row l="Order" r={`#${order.no}`} />
      <Row l={order.tableId ? "Table" : "Type"} r={order.tableId ? orderLabel(s, order) : "Takeaway"} />
      <Row l="Waiter" r={staffName(s, order.by)} />
      {payment && <Row l="Paid at" r={time(payment.at)} />}
      <Rule />

      {order.items.map(i => (
        <div key={i.id} className="mb-1">
          <div className="flex justify-between gap-2"><span className="font-bold">{i.name}</span><span className="tabular-nums">{money(i.price * i.qty)}</span></div>
          <div className="pl-2">{i.qty} × {money(i.price)}</div>
          {i.mods.length > 0 && <div className="pl-2">+ {i.mods.join(", ")}</div>}
          {i.note && <div className="pl-2 italic">“{i.note}”</div>}
        </div>
      ))}
      <Rule />
      <Row l={`Items`} r={String(itemCount)} />
      <Row l="Subtotal" r={money(subtotal(order))} />
      {d > 0 && <Row l={`Discount${order.discount?.type === "pct" ? ` ${order.discount.value}%` : ""}`} r={`−${money(d)}`} />}
      <Rule double />
      <Row l="TOTAL" r={money(total(order))} bold big />
      <Rule double />
      <p className="mt-2 text-center">Thank you for your visit!</p>
      <p className="text-center text-[10px]">Printed {time(printedAt)}</p>
    </div>
  )
}
