// Public API for the QR menu (/t/:tableId). Guests are not signed in: the table id printed in the
// QR code identifies the café. Guests send only product ids, quantities, options and notes; every
// price is computed here from the café's own menu, so a guest can never set what they pay.
import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { pool, schema } from "./db.ts";
import { HttpError, inTransaction, wrap, type Row } from "./routes.ts";
import { groupsOf } from "./menuOptions.ts";
import { pushQrEvent } from "./qrFeed.ts";

export const pub = Router();

/* ---------- Abuse protection: write budget per table, plus a looser one per network ---------- */
// Guests on the café Wi-Fi share one public IP, so the tight limit is per table, not per IP.

const hits = new Map<string, number[]>();
const WINDOW = 60_000, PER_TABLE = 15, PER_IP = 120;
function take(key: string, max: number, now: number) {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW);
  if (recent.length >= max) return false;
  recent.push(now);
  hits.set(key, recent);
  return true;
}
function writeLimit(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip ?? "?", now = Date.now();
  if (!take(`ip|${ip}`, PER_IP, now) || !take(`t|${ip}|${req.params.tableId}`, PER_TABLE, now)) {
    return res.status(429).json({ error: "Too many requests. Please wait a moment and try again." });
  }
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW)) hits.delete(k);
  next();
}

/* ---------- Helpers ---------- */

type TableRow = RowDataPacket & { id: string; name: string; cafe_id: string; cafe_name: string; disabled?: boolean };

async function findTable(conn: PoolConnection | typeof pool, tableId: string, lock = false) {
  const [r] = await conn.query<TableRow[]>(
    `SELECT t.id, t.name, t.cafe_id, c.name AS cafe_name${schema.floor ? ", t.disabled" : ""}
       FROM cafe_tables t JOIN cafes c ON c.id = t.cafe_id WHERE t.id = ?${lock ? " FOR UPDATE" : ""}`,
    [tableId]);
  if (!r.length || !r[0].cafe_id) throw new HttpError(404, "This QR code is not valid. Please ask a waiter.");
  return r[0];
}

async function openOrder(conn: PoolConnection | typeof pool, cafeId: string, tableId: string, lock = false) {
  const [r] = await conn.query<RowDataPacket[]>(
    `SELECT id, order_no, bill_requested, discount_type, discount_value FROM orders
      WHERE cafe_id = ? AND table_id = ? AND status = 'open' ORDER BY created_at LIMIT 1${lock ? " FOR UPDATE" : ""}`,
    [cafeId, tableId]);
  return r[0] as (RowDataPacket & { id: string; order_no: number; bill_requested: boolean; discount_type: string | null; discount_value: string }) | undefined;
}

/** What the guest may see about the table's current bill: items only, no staff or payment details. */
async function orderView(cafeId: string, tableId: string) {
  const o = await openOrder(pool, cafeId, tableId);
  if (!o) return null;
  const [items] = await pool.query<RowDataPacket[]>(
    "SELECT product_name, quantity, modifiers, note FROM order_items WHERE order_id = ? AND cafe_id = ? ORDER BY created_at, id",
    [o.id, cafeId]);
  return {
    no: o.order_no,
    billRequested: !!o.bill_requested,
    items: items.map((i) => ({ name: i.product_name, qty: Number(i.quantity), mods: i.modifiers ? String(i.modifiers).split(", ").filter(Boolean) : [], note: i.note ?? "" })),
  };
}

/* ---------- Routes ---------- */

/** Café name, table, the live menu and the table's current order. */
pub.get("/tables/:tableId", wrap(async (req, res) => {
  const t = await findTable(pool, String(req.params.tableId));
  const [products] = await pool.query<RowDataPacket[]>(
    "SELECT id, name, price, category, sold_out, mods, image FROM menu_items WHERE cafe_id = ? ORDER BY created_at, name",
    [t.cafe_id]);
  res.json({
    cafe: { name: t.cafe_name },
    table: { id: t.id, name: t.name, disabled: !!t.disabled },
    products,
    order: await orderView(t.cafe_id, t.id),
  });
}));

/** Lightweight poll for the guest's order status. */
pub.get("/tables/:tableId/order", wrap(async (req, res) => {
  const t = await findTable(pool, String(req.params.tableId));
  res.json({ order: await orderView(t.cafe_id, t.id) });
}));

/**
 * Places a QR order: adds the items to the table's open order, or opens a new one with the next
 * order number. Runs in one transaction with the table row locked, so two phones at the same
 * table can't create two orders.
 */
pub.post("/tables/:tableId/orders", writeLimit, wrap(async (req, res) => {
  const lines = (req.body as Row | undefined)?.items;
  if (!Array.isArray(lines) || !lines.length) throw new HttpError(400, "Your basket is empty");
  if (lines.length > 50) throw new HttpError(400, "Too many different items in one order");

  const result = await inTransaction(async (conn) => {
    const t = await findTable(conn, String(req.params.tableId), true);
    if (t.disabled) throw new HttpError(409, "This table is not taking orders right now. Please ask a waiter.");

    const ids = [...new Set(lines.map((l) => String((l as Row)?.product_id ?? "")))];
    const [menu] = await conn.query<RowDataPacket[]>(
      "SELECT id, name, price, sold_out, mods FROM menu_items WHERE cafe_id = ? AND id IN (?)", [t.cafe_id, ids]);
    const byId = new Map(menu.map((m) => [String(m.id), m]));

    const soldOut: string[] = [];
    const items = lines.map((raw) => {
      const l = (raw ?? {}) as Row;
      const p = byId.get(String(l.product_id));
      if (!p) throw new HttpError(409, "Something in your basket is no longer on the menu. Please refresh the page.");
      if (p.sold_out) { soldOut.push(String(p.name)); return null; }
      const qty = Number(l.qty);
      if (!Number.isInteger(qty) || qty < 1 || qty > 50) throw new HttpError(400, "Quantity must be between 1 and 50");
      const note = l.note == null ? "" : String(l.note).trim().slice(0, 200);
      const groups = groupsOf(p.mods);
      const picks = Array.isArray(l.picks) ? (l.picks as Row[]) : [];
      const chosen = picks.map((c) => {
        const g = groups.find((x) => x.name === String(c?.group));
        const o = g?.opts.find((x) => x.name === String(c?.name));
        if (!g || !o) throw new HttpError(409, `The options for ${p.name} have changed. Please refresh the page.`);
        return { group: g.name, ...o };
      });
      for (const g of groups) {
        const n = chosen.filter((c) => c.group === g.name).length;
        if (g.required && n === 0) throw new HttpError(400, `Please choose ${g.name} for ${p.name}`);
        if (!g.multi && n > 1) throw new HttpError(400, `Choose only one ${g.name} for ${p.name}`);
      }
      const unit = Number(p.price) + chosen.reduce((a, c) => a + c.price, 0);
      return { name: String(p.name), productId: String(p.id), qty, unit, mods: chosen.map((c) => c.name).join(", "), note };
    }).filter((x): x is NonNullable<typeof x> => !!x);
    if (soldOut.length) throw new HttpError(409, `Sorry, ${soldOut.join(", ")} just sold out. Please remove ${soldOut.length > 1 ? "them" : "it"} and try again.`);

    let o = await openOrder(conn, t.cafe_id, t.id, true);
    const isNew = !o;
    const now = new Date();
    if (!o) {
      const [[m]] = await conn.query<RowDataPacket[]>("SELECT COALESCE(MAX(order_no), 0) + 1 AS n FROM orders WHERE cafe_id = ? FOR UPDATE", [t.cafe_id]);
      const id = crypto.randomUUID();
      await conn.query(
        `INSERT INTO orders (id, cafe_id, table_id, order_type, status, subtotal, discount_value, total, created_by, created_at, updated_at, order_no, bill_requested)
         VALUES (?, ?, ?, 'qr', 'open', 0, 0, 0, NULL, ?, ?, ?, 0)`,
        [id, t.cafe_id, t.id, now, now, Number(m.n)]);
      if (schema.floor) await conn.query("UPDATE cafe_tables SET reserved = 0 WHERE id = ?", [t.id]); // the guests have arrived
      o = { id, order_no: Number(m.n), bill_requested: false, discount_type: null, discount_value: "0" } as NonNullable<typeof o>;
    }

    await conn.query(
      `INSERT INTO order_items (id, cafe_id, order_id, product_id, product_name, quantity, unit_price, modifiers, line_total, created_at, note, is_paid) VALUES ?`,
      [items.map((i) => [crypto.randomUUID(), t.cafe_id, o!.id, i.productId, i.name, i.qty, i.unit, i.mods, i.unit * i.qty, now, i.note || null, 0])]);

    // Keep the stored totals in step (same discount maths as the staff app).
    const [[sum]] = await conn.query<RowDataPacket[]>("SELECT COALESCE(SUM(line_total), 0) AS s FROM order_items WHERE order_id = ?", [o.id]);
    const sub = Number(sum.s), v = Number(o.discount_value ?? 0);
    const discount = !o.discount_type ? 0 : Math.min(sub, o.discount_type === "pct" ? Math.round((sub * v) / 100) : v);
    await conn.query("UPDATE orders SET subtotal = ?, total = ?, updated_at = ? WHERE id = ?", [sub, sub - discount, now, o.id]);
    return { cafeId: t.cafe_id, tableId: t.id, tableName: String(t.name), no: o.order_no, isNew, count: items.reduce((a, i) => a + i.qty, 0) };
  });

  pushQrEvent(result.cafeId, { kind: result.isNew ? "order" : "items", tableId: result.tableId, tableName: result.tableName, orderNo: result.no, items: result.count });

  res.json({ ok: true, no: result.no, order: await orderView(result.cafeId, result.tableId) });
}));

pub.post("/tables/:tableId/bill", writeLimit, wrap(async (req, res) => {
  const t = await findTable(pool, String(req.params.tableId));
  const [r] = await pool.query<import("mysql2").ResultSetHeader>(
    "UPDATE orders SET bill_requested = 1, updated_at = ? WHERE cafe_id = ? AND table_id = ? AND status = 'open'",
    [new Date(), t.cafe_id, t.id]);
  if (!r.affectedRows) throw new HttpError(409, "There is no open order at this table yet.");
  const view = await orderView(t.cafe_id, t.id);
  pushQrEvent(t.cafe_id, { kind: "bill", tableId: t.id, tableName: String(t.name), orderNo: Number((view as { no?: number } | null)?.no ?? 0), items: 0 });
  res.json({ ok: true, order: view });
}));
