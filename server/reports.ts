// End-of-day report (Z report) and cash count. Managers and owners only (mounted in index.ts).
// The client sends the day as an ISO range in its own time zone, plus its UTC offset for the per-hour chart.
import crypto from "node:crypto";
import { Router, type Request } from "express";
import type { RowDataPacket } from "mysql2/promise";
import { pool, schema } from "./db.ts";
import { HttpError, cafe, date, inTransaction, num, wrap, type Row } from "./routes.ts";

export const reports = Router();

const r2 = (n: number) => Math.round(n * 100) / 100;

function range(req: Request) {
  const from = date(req.query.from, "from") as Date, to = date(req.query.to, "to") as Date;
  if (to <= from || to.getTime() - from.getTime() > 93 * 86_400_000) throw new HttpError(400, "Choose a range of up to 3 months");
  return { from, to };
}

export async function dayReport(cafeId: string, from: Date, to: Date, tzOffsetMin = 0) {
  const ops = schema.ops;
  const [staff] = await pool.query<RowDataPacket[]>("SELECT auth_user_id, name FROM cafe_staff WHERE cafe_id = ?", [cafeId]);
  const nameOf = (id: string | null) => (id ? staff.find((s) => s.auth_user_id === id)?.name ?? "Former staff" : "QR guest");

  const [paid] = await pool.query<RowDataPacket[]>(
    `SELECT id, order_no, subtotal, total, created_by, order_type FROM orders
      WHERE cafe_id = ? AND status = 'paid' AND paid_at >= ? AND paid_at < ?`, [cafeId, from, to]);
  const [[cancelled]] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS v FROM orders
      WHERE cafe_id = ? AND status = 'cancelled' AND updated_at >= ? AND updated_at < ?`, [cafeId, from, to]);
  const [[openNow]] = await pool.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS v FROM orders WHERE cafe_id = ? AND status = 'open'", [cafeId]);
  const [pays] = await pool.query<RowDataPacket[]>(
    `SELECT payment_method, status, amount, created_by, created_at FROM payments
      WHERE cafe_id = ? AND created_at >= ? AND created_at < ?`, [cafeId, from, to]);

  const paidIds = paid.map((o) => String(o.id));
  const [items] = paidIds.length
    ? await pool.query<RowDataPacket[]>(
      "SELECT order_id, product_name, quantity, line_total FROM order_items WHERE cafe_id = ? AND order_id IN (?)", [cafeId, paidIds])
    : [[] as RowDataPacket[]];

  const gross = paid.reduce((a, o) => a + Number(o.subtotal), 0);
  const net = paid.reduce((a, o) => a + Number(o.total), 0);

  // Payments by method; the cash drawer should hold cash in minus cash refunded.
  const sum = (m: string, st: string) => pays.filter((p) => p.payment_method === m && p.status === st).reduce((a, p) => a + Number(p.amount), 0);
  const cashIn = sum("cash", "completed"), cardIn = sum("card", "completed");
  const cashOut = sum("cash", "refunded"), cardOut = sum("card", "refunded");

  const products = new Map<string, { name: string; qty: number; revenue: number }>();
  for (const i of items) {
    const p = products.get(i.product_name) ?? { name: String(i.product_name), qty: 0, revenue: 0 };
    p.qty += Number(i.quantity); p.revenue += Number(i.line_total); products.set(i.product_name, p);
  }
  const waiters = new Map<string, { name: string; orders: number; revenue: number }>();
  for (const o of paid) {
    const k = o.created_by ?? "qr";
    const w = waiters.get(k) ?? { name: nameOf(o.created_by), orders: 0, revenue: 0 };
    w.orders++; w.revenue += Number(o.total); waiters.set(k, w);
  }
  const cashiers = new Map<string, { name: string; cash: number; card: number; refunds: number }>();
  for (const p of pays) {
    const k = p.created_by ?? "qr";
    const c = cashiers.get(k) ?? { name: nameOf(p.created_by), cash: 0, card: 0, refunds: 0 };
    if (p.status === "refunded") c.refunds += Number(p.amount);
    else if (p.payment_method === "cash") c.cash += Number(p.amount); else c.card += Number(p.amount);
    cashiers.set(k, c);
  }
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, revenue: 0 }));
  for (const p of pays) {
    const local = new Date(new Date(p.created_at).getTime() - tzOffsetMin * 60_000);
    hours[local.getUTCHours()].revenue += (p.status === "refunded" ? -1 : 1) * Number(p.amount);
  }

  let voids = { count: 0, qty: 0, value: 0 }, discountsGiven = 0;
  if (ops) {
    const [ev] = await pool.query<RowDataPacket[]>(
      "SELECT type, detail FROM order_events WHERE cafe_id = ? AND created_at >= ? AND created_at < ? AND type IN ('items_removed', 'discount')", [cafeId, from, to]);
    for (const e of ev) {
      if (e.type === "discount") { discountsGiven++; continue; }
      const list = JSON.parse(String(e.detail ?? "[]")) as { qty: number; unit: number }[];
      voids = { count: voids.count + 1, qty: voids.qty + list.reduce((a, x) => a + x.qty, 0), value: voids.value + list.reduce((a, x) => a + x.qty * x.unit, 0) };
    }
  }

  const [closings] = ops
    ? await pool.query<RowDataPacket[]>(
      `SELECT id, business_date, expected_cash, counted_cash, note, closed_by_name, created_at FROM day_closings
        WHERE cafe_id = ? AND from_ts >= ? AND to_ts <= ? ORDER BY created_at DESC`, [cafeId, from, to])
    : [[] as RowDataPacket[]];

  return {
    from, to,
    orders: { paid: paid.length, cancelled: Number(cancelled.n), cancelledValue: r2(Number(cancelled.v)), openNow: Number(openNow.n), openValue: r2(Number(openNow.v)) },
    sales: { gross: r2(gross), discounts: r2(gross - net), net: r2(net), average: paid.length ? r2(net / paid.length) : 0 },
    payments: { cash: r2(cashIn), card: r2(cardIn), cashRefunds: r2(cashOut), cardRefunds: r2(cardOut), collected: r2(cashIn + cardIn - cashOut - cardOut) },
    cashExpected: r2(cashIn - cashOut),
    products: [...products.values()].sort((a, b) => b.qty - a.qty || b.revenue - a.revenue).map((p) => ({ ...p, revenue: r2(p.revenue) })),
    waiters: [...waiters.values()].sort((a, b) => b.revenue - a.revenue).map((w) => ({ ...w, revenue: r2(w.revenue) })),
    cashiers: [...cashiers.values()].map((c) => ({ ...c, cash: r2(c.cash), card: r2(c.card), refunds: r2(c.refunds) })),
    hours: hours.map((h) => ({ ...h, revenue: r2(h.revenue) })),
    voids: { ...voids, value: r2(voids.value) },
    discountsGiven,
    closings: closings.map((c) => ({ ...c, expected_cash: Number(c.expected_cash), counted_cash: Number(c.counted_cash) })),
    closingAvailable: ops,
  };
}

reports.get("/day", wrap(async (req, res) => {
  const { from, to } = range(req);
  const tz = Number(req.query.tz ?? 0);
  res.json(await dayReport(cafe(req), from, to, Number.isFinite(tz) ? tz : 0));
}));

/** Closes the day: stores the counted cash next to what the system expected, plus a snapshot of the totals. */
reports.post("/close", wrap(async (req, res) => {
  if (!schema.ops) throw new HttpError(503, "Closing the day needs a one-time database update: npm run db:migrate");
  const b = (req.body ?? {}) as Row;
  const from = date(b.from, "from") as Date, to = date(b.to, "to") as Date;
  if (to <= from) throw new HttpError(400, "Invalid range");
  const counted = num(b.counted_cash, "counted cash");
  if (counted < 0) throw new HttpError(400, "Counted cash can't be negative");
  const businessDate = String(b.business_date ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) throw new HttpError(400, "business_date must be YYYY-MM-DD");
  const note = b.note == null ? null : String(b.note).slice(0, 1000);
  const cafeId = cafe(req);
  const report = await dayReport(cafeId, from, to, Number(b.tz ?? 0) || 0);
  const id = crypto.randomUUID();
  await inTransaction(async (conn) => {
    await conn.query(
      `INSERT INTO day_closings (id, cafe_id, business_date, from_ts, to_ts, expected_cash, counted_cash, note, totals, closed_by, closed_by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, cafeId, businessDate, from, to, report.cashExpected, r2(counted), note,
        JSON.stringify({ orders: report.orders, sales: report.sales, payments: report.payments }),
        req.session!.userId, req.session!.name]);
  });
  res.status(201).json({ id, expected: report.cashExpected, counted: r2(counted), difference: r2(counted - report.cashExpected) });
}));
