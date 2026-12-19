// Café-scoped data operations shared by the staff API (server/routes.ts, café from the PIN session)
// and the admin API (server/admin.ts, café from the URL). One implementation = one set of rules.
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { pool, schema } from "./db.ts";
import { HttpError, assertOwned, bool, date, inTransaction, num, rows, str, upsert, type Row } from "./routes.ts";
import { unitPrice } from "./menuOptions.ts";

/** Product photo: a small data:image URL (resized in the browser) or an http(s) link. */
export const image = (v: unknown) => {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v);
  if (!/^(data:image\/(png|jpe?g|webp|gif);base64,|https?:\/\/)/i.test(s)) throw new HttpError(400, "image must be an image file or an http(s) link");
  if (s.length > 1_500_000) throw new HttpError(400, "image is too large");
  return s;
};

/* ---------- Tables ---------- */

export async function listTables(cafeId: string) {
  const [data] = await pool.query(schema.floor
    ? `SELECT id, name, seats, reserved, disabled, section_id, shape, pos_x, pos_y, width, height, rotation, chairs, locked, z_index
       FROM cafe_tables WHERE cafe_id = ?`
    : "SELECT id, name, seats FROM cafe_tables WHERE cafe_id = ?",
    [cafeId]
  );
  return data;
}

/**
 * Full table management (owner / admin): upserts name and seats, and the reserved flag
 * when the floor-plan schema exists. A flag left out of a row is left unchanged.
 */
export async function saveTablesFull(cafeId: string, body: unknown) {
  const input = rows(body);
  const ids = input.map((t) => str(t.id, "id") as string);
  await inTransaction(async (conn) => {
    await assertOwned(conn, "cafe_tables", ids, cafeId);
    await upsert(conn, "cafe_tables", ["id", "name", "seats", "cafe_id"],
      input.map((t) => [str(t.id, "id"), str(t.name, "name"), num(t.seats, "seats"), cafeId]));
    if (schema.floor) {
      for (const t of input) {
        if (t.reserved !== undefined) await conn.query("UPDATE cafe_tables SET reserved = ? WHERE id = ? AND cafe_id = ?", [bool(t.reserved), t.id, cafeId]);
      }
    }
  });
}

/** Refuses while the table has an open order; past orders keep their table_id (no foreign key). */
export async function deleteTable(cafeId: string, id: string) {
  await inTransaction(async (conn) => {
    const [found] = await conn.query<RowDataPacket[]>(
      "SELECT id FROM cafe_tables WHERE id = ? AND cafe_id = ? FOR UPDATE", [id, cafeId]
    );
    if (!found.length) throw new HttpError(404, "Table not found");
    const [open] = await conn.query<RowDataPacket[]>(
      "SELECT id FROM orders WHERE cafe_id = ? AND table_id = ? AND status = 'open' LIMIT 1", [cafeId, id]
    );
    if (open.length) throw new HttpError(409, "This table has an open order — close or move it before deleting the table");
    await conn.query("DELETE FROM cafe_tables WHERE id = ? AND cafe_id = ?", [id, cafeId]);
  });
}

/* ---------- Menu ---------- */

export async function listMenu(cafeId: string) {
  const [data] = await pool.query(
    "SELECT id, name, price, category, sold_out, mods, image FROM menu_items WHERE cafe_id = ?",
    [cafeId]
  );
  return data;
}


export async function saveMenu(cafeId: string, body: unknown) {
  const input = rows(body).map((p: Row) => [
    str(p.id, "id"), str(p.name, "name"), num(p.price, "price"), str(p.category, "category"),
    bool(p.sold_out), str(p.mods ?? "", "mods"), image(p.image), cafeId,
  ]);
  await inTransaction(async (conn) => {
    await assertOwned(conn, "menu_items", input.map((r) => r[0] as string), cafeId);
    await upsert(conn, "menu_items", ["id", "name", "price", "category", "sold_out", "mods", "image", "cafe_id"], input);
  });
}

export async function deleteMenuItem(cafeId: string, id: string) {
  await pool.query("DELETE FROM menu_items WHERE id = ? AND cafe_id = ?", [id, cafeId]);
}

export async function saveCategories(cafeId: string, body: unknown) {
  const input = rows(body).map((c) => [str(c.name, "name"), str(c.name, "name"), cafeId]);
  // Supabase only allowed INSERT on categories (no UPDATE policy); keep existing rows untouched.
  if (input.length) await pool.query("INSERT IGNORE INTO menu_categories (id, name, cafe_id) VALUES ?", [input]);
}

/* ---------- Orders ---------- */

export type Actor = { id: string | null; name: string | null; role: "owner" | "manager" | "waiter" | "admin" };
const isManager = (a: Actor) => a.role !== "waiter";

/** Days of closed orders every device keeps loaded (open orders are always included). Older ones: the Orders page asks by date. */
const LIVE_DAYS = 3;

/**
 * Orders with their items and payments.
 * - scope "live": every open order plus orders created or paid in the last LIVE_DAYS days (what the POS screens need)
 * - from/to: orders created or paid in that range (Orders page history, reports)
 * - neither: everything (admin export)
 */
export async function listOrders(cafeId: string, opts: { scope?: "live"; from?: Date; to?: Date } = {}) {
  const ops = schema.ops;
  let where = "cafe_id = ?";
  const params: unknown[] = [cafeId];
  if (opts.scope === "live") {
    where += " AND (status = 'open' OR created_at >= UTC_TIMESTAMP(6) - INTERVAL ? DAY OR paid_at >= UTC_TIMESTAMP(6) - INTERVAL ? DAY)";
    params.push(LIVE_DAYS, LIVE_DAYS);
  } else if (opts.from && opts.to) {
    where += " AND ((created_at >= ? AND created_at < ?) OR (paid_at >= ? AND paid_at < ?))";
    params.push(opts.from, opts.to, opts.from, opts.to);
  }
  const [orders] = await pool.query<RowDataPacket[]>(
    `SELECT id, table_id, order_type, status, discount_type, discount_value, created_by, created_at,
            order_no, paid_at, bill_requested
       FROM orders WHERE ${where} ORDER BY created_at ASC`,
    params
  );
  const ids = orders.map((o) => String(o.id));
  if (!ids.length) return { orders, items: [], payments: [] };
  const [items] = await pool.query(
    `SELECT id, order_id, product_id, product_name, quantity, unit_price, modifiers, note, is_paid, created_at
       FROM order_items WHERE cafe_id = ? AND order_id IN (?) ORDER BY created_at, id`,
    [cafeId, ids]
  );
  const [payments] = await pool.query(
    `SELECT id, order_id, payment_method, amount, status, created_by, created_at, reason${ops ? ", tendered" : ""}
       FROM payments WHERE cafe_id = ? AND order_id IN (?) ORDER BY created_at`,
    [cafeId, ids]
  );
  return { orders, items, payments };
}

/** Writes one line to the order history (audit log). No-op until the v2 migration exists. */
async function logEvent(conn: PoolConnection, cafeId: string, orderId: string, orderNo: number | null, actor: Actor, type: string, detail: unknown) {
  if (!schema.ops) return;
  await conn.query(
    "INSERT INTO order_events (cafe_id, order_id, order_no, type, detail, actor_id, actor_name) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [cafeId, orderId, orderNo, type, detail == null ? null : JSON.stringify(detail), actor.id, actor.name ?? (actor.role === "admin" ? "Admin" : null)]
  );
}

export async function listOrderEvents(cafeId: string, orderId: string) {
  if (!schema.ops) return [];
  const [r] = await pool.query<RowDataPacket[]>(
    "SELECT id, type, detail, actor_name, created_at FROM order_events WHERE cafe_id = ? AND order_id = ? ORDER BY created_at, id",
    [cafeId, orderId]
  );
  return r.map((e) => ({ ...e, detail: e.detail ? JSON.parse(String(e.detail)) : null }));
}

const discountFor = (sub: number, type: string | null, value: number) =>
  !type ? 0 : Math.min(sub, type === "pct" ? Math.round((sub * value) / 100) : value);
const money2 = (n: number) => Math.round(n * 100) / 100;
const STATUSES = ["open", "paid", "cancelled"];

/**
 * Saves one order sent by a device. The device is not trusted:
 * - prices of new items come from the menu (product + options), existing items keep their stored name and price;
 * - only managers/owners may remove items or lower quantities (splitting a line keeps the quantity, so it is allowed),
 *   give or change a discount, cancel, refund or delete payments; every such action is written to the order history;
 * - existing payments can't be edited; an order can only become "paid" when the payments cover the total;
 * - subtotal and total are always recomputed here.
 * Children are removed only when listed in `removed_items` / `removed_payments` (older clients: anything missing).
 */
export async function saveOrder(cafeId: string, id: string, body: unknown, actor: Actor) {
  const { order: o, items, payments, removed_items, removed_payments } = (body ?? {}) as {
    order?: Row; items?: unknown; payments?: unknown; removed_items?: unknown; removed_payments?: unknown
  };
  if (!o || o.id !== id) throw new HttpError(400, "Order id mismatch");
  const itemRows = rows(items ?? []), paymentRows = rows(payments ?? []);
  const idList = (v: unknown) => (Array.isArray(v) ? v.map(String) : null);
  const removedItemsIn = idList(removed_items), removedPaymentsIn = idList(removed_payments);
  const mgr = isManager(actor), ops = schema.ops;

  const status = String(o.status);
  if (!STATUSES.includes(status)) throw new HttpError(400, "Invalid order status");
  const dType = o.discount_type == null || o.discount_type === "" ? null : String(o.discount_type);
  if (dType !== null && dType !== "pct" && dType !== "amt") throw new HttpError(400, "Invalid discount type");
  const dVal = dType ? num(o.discount_value ?? 0, "discount_value") : 0;
  if (dVal < 0 || (dType === "pct" && dVal > 100)) throw new HttpError(400, "Invalid discount");
  const tableId = str(o.table_id, "table_id", true);

  await inTransaction(async (conn) => {
    await assertOwned(conn, "orders", [id], cafeId);
    await assertOwned(conn, "order_items", itemRows.map((i) => String(i.id)), cafeId);
    await assertOwned(conn, "payments", paymentRows.map((p) => String(p.id)), cafeId);

    const [[ex]] = await conn.query<RowDataPacket[]>(
      "SELECT status, table_id, order_no, discount_type, discount_value, bill_requested, created_by, created_at, paid_at FROM orders WHERE id = ? FOR UPDATE", [id]);

    /* --- Ownership: only the person who opened an order may work on it (the owner and the admin panel excepted) --- */
    await assertOrderOwner(conn, cafeId, ex?.created_by, actor);

    /* --- Status --- */
    if (ex) {
      if (ex.status === "cancelled" && status !== "cancelled") throw new HttpError(409, "This order was cancelled and can't be changed");
      if (ex.status === "paid" && status === "open" && !mgr) throw new HttpError(403, "Only a manager or owner can reopen a paid order");
      if (status === "cancelled" && ex.status !== "cancelled" && !mgr) throw new HttpError(403, "Only a manager or owner can cancel an order");
    } else if (status !== "open" && !mgr) {
      throw new HttpError(403, "New orders must be open");
    }

    /* --- Discount --- */
    const oldType = ex?.discount_type ?? null, oldVal = Number(ex?.discount_value ?? 0);
    const discountChanged = dType !== oldType || (dType !== null && dVal !== oldVal);
    if (discountChanged && !mgr) throw new HttpError(403, "Only a manager or owner can give a discount");

    /* --- Items --- */
    const incomingIds = itemRows.map((i) => String(i.id));
    const [knownRows] = incomingIds.length
      ? await conn.query<RowDataPacket[]>(
        `SELECT id, order_id, product_id, product_name, quantity, unit_price, modifiers, created_at, note, is_paid
           FROM order_items WHERE cafe_id = ? AND id IN (?) FOR UPDATE`, [cafeId, incomingIds])
      : [[] as RowDataPacket[]];
    const known = new Map(knownRows.map((r) => [String(r.id), r]));
    const [beforeRows] = await conn.query<RowDataPacket[]>(
      "SELECT id, product_name, modifiers, unit_price, quantity FROM order_items WHERE cafe_id = ? AND order_id = ? FOR UPDATE", [cafeId, id]);

    const newProductIds = [...new Set(itemRows.filter((i) => !known.has(String(i.id))).map((i) => String(i.product_id ?? "")).filter(Boolean))];
    const [menuRows] = newProductIds.length
      ? await conn.query<RowDataPacket[]>("SELECT id, name, price, mods FROM menu_items WHERE cafe_id = ? AND id IN (?)", [cafeId, newProductIds])
      : [[] as RowDataPacket[]];
    const menu = new Map(menuRows.map((m) => [String(m.id), m]));

    type ItemOut = { id: string; productId: string | null; name: string; qty: number; unit: number; mods: string; at: Date; note: string | null; paid: number };
    const out: ItemOut[] = itemRows.map((i) => {
      const iid = str(i.id, "id") as string;
      const qty = Math.round(num(i.quantity, "quantity"));
      if (qty < 1 || qty > 999) throw new HttpError(400, "Quantity must be between 1 and 999");
      const note = i.note == null || i.note === "" ? null : String(i.note).slice(0, 300);
      const k = known.get(iid);
      if (k && String(k.order_id) !== id && !mgr) throw new HttpError(403, "Only a manager or owner can merge orders");
      if (k) {
        // Already saved: name, price and options stay as they were sold.
        return {
          id: iid, productId: k.product_id ?? null, name: String(k.product_name), qty, unit: Number(k.unit_price), mods: k.modifiers ?? "",
          at: k.created_at, note, paid: bool(i.is_paid),
        };
      }
      const pid = i.product_id == null || i.product_id === "" ? null : String(i.product_id);
      const p = pid ? menu.get(pid) : undefined;
      const mods = i.modifiers == null ? "" : String(i.modifiers);
      if (!p) {
        if (!mgr) throw new HttpError(409, "A product in this order is no longer on the menu. Refresh the page and try again.");
        // Manager/owner merging old orders whose items predate product links: keep what was sent.
        return {
          id: iid, productId: pid, name: str(i.product_name, "product_name") as string, qty, unit: num(i.unit_price, "unit_price"), mods,
          at: date(i.created_at, "created_at", true) ?? new Date(), note, paid: bool(i.is_paid),
        };
      }
      return {
        id: iid, productId: pid, name: String(p.name), qty, unit: unitPrice(Number(p.price), p.mods, mods), mods,
        at: date(i.created_at, "created_at", true) ?? new Date(), note, paid: bool(i.is_paid),
      };
    });

    // Which of this order's saved items disappear?
    const outIds = new Set(out.map((x) => x.id));
    const removedIds = removedItemsIn
      ? beforeRows.filter((r) => removedItemsIn.includes(String(r.id)) && !outIds.has(String(r.id))).map((r) => String(r.id))
      : beforeRows.filter((r) => !outIds.has(String(r.id))).map((r) => String(r.id));
    // Final contents of this order: untouched saved items + everything sent.
    const untouched = beforeRows.filter((r) => !outIds.has(String(r.id)) && !removedIds.includes(String(r.id)));
    const key = (name: string, mods: string | null, unit: number) => `${name}\u0001${mods ?? ""}\u0001${Number(unit)}`;
    const before = new Map<string, { name: string; mods: string; unit: number; qty: number }>();
    for (const r of beforeRows) {
      const k = key(r.product_name, r.modifiers, r.unit_price);
      const c = before.get(k) ?? { name: String(r.product_name), mods: r.modifiers ?? "", unit: Number(r.unit_price), qty: 0 };
      c.qty += Number(r.quantity); before.set(k, c);
    }
    const after = new Map<string, number>();
    for (const r of untouched) after.set(key(r.product_name, r.modifiers, r.unit_price), (after.get(key(r.product_name, r.modifiers, r.unit_price)) ?? 0) + Number(r.quantity));
    for (const x of out) after.set(key(x.name, x.mods, x.unit), (after.get(key(x.name, x.mods, x.unit)) ?? 0) + x.qty);
    const reduced = [...before.entries()].map(([k, b]) => ({ ...b, qty: b.qty - (after.get(k) ?? 0) })).filter((x) => x.qty > 0);
    if (reduced.length && !mgr) throw new HttpError(403, "Only a manager or owner can remove items from an order");

    /* --- Payments --- */
    const payIds = paymentRows.map((p) => String(p.id));
    const [knownPays] = payIds.length
      ? await conn.query<RowDataPacket[]>("SELECT id, order_id FROM payments WHERE cafe_id = ? AND id IN (?) FOR UPDATE", [cafeId, payIds])
      : [[] as RowDataPacket[]];
    const knownPay = new Set(knownPays.map((p) => String(p.id)));
    const movedPays = knownPays.filter((p) => String(p.order_id) !== id).map((p) => String(p.id));
    if (movedPays.length && !mgr) throw new HttpError(403, "Only a manager or owner can merge orders");
    // A payment saved later (e.g. after the network came back) keeps the staff member who took it, if they belong to this café.
    const [staffRows] = await conn.query<RowDataPacket[]>("SELECT auth_user_id FROM cafe_staff WHERE cafe_id = ?", [cafeId]);
    const staffIds = new Set(staffRows.map((r) => String(r.auth_user_id)));
    const takenBy = (claimed: unknown) => (claimed != null && staffIds.has(String(claimed)) ? String(claimed) : actor.id);
    const newPays = paymentRows.filter((p) => !knownPay.has(String(p.id))).map((p) => {
      const pStatus = String(p.status);
      if (pStatus !== "completed" && pStatus !== "refunded") throw new HttpError(400, "Invalid payment status");
      if (pStatus === "refunded" && !mgr) throw new HttpError(403, "Only a manager or owner can refund");
      const method = String(p.payment_method);
      if (method !== "cash" && method !== "card") throw new HttpError(400, "Invalid payment method");
      const amount = num(p.amount, "amount");
      if (!(amount > 0)) throw new HttpError(400, "Payment amount must be positive");
      const tendered = p.tendered == null ? null : num(p.tendered, "tendered");
      return {
        id: String(p.id), method, amount: money2(amount), status: pStatus,
        by: takenBy(p.created_by),
        at: date(p.created_at, "created_at") as Date, reason: str(p.reason, "reason", true),
        tendered: tendered != null && tendered >= amount ? money2(tendered) : null,
      };
    });
    const [beforePays] = await conn.query<RowDataPacket[]>("SELECT id, amount, status FROM payments WHERE cafe_id = ? AND order_id = ?", [cafeId, id]);
    const removedPayIds = removedPaymentsIn
      ? beforePays.filter((p) => removedPaymentsIn.includes(String(p.id))).map((p) => String(p.id))
      : mgr ? beforePays.filter((p) => !payIds.includes(String(p.id))).map((p) => String(p.id)) : [];
    if (removedPayIds.length && !mgr) throw new HttpError(403, "Only a manager or owner can remove a payment");

    /* --- Totals (server side) --- */
    const subtotal = money2(untouched.reduce((a, r) => a + Number(r.unit_price) * Number(r.quantity), 0) + out.reduce((a, x) => a + x.unit * x.qty, 0));
    const total = money2(subtotal - discountFor(subtotal, dType, dVal));
    const [movedRows] = movedPays.length
      ? await conn.query<RowDataPacket[]>("SELECT amount, status FROM payments WHERE id IN (?)", [movedPays])
      : [[] as RowDataPacket[]];
    const net = [...beforePays.filter((p) => !removedPayIds.includes(String(p.id))), ...movedRows].reduce((a, p) => a + (p.status === "refunded" ? -1 : 1) * Number(p.amount), 0)
      + newPays.reduce((a, p) => a + (p.status === "refunded" ? -1 : 1) * p.amount, 0);
    if (status === "paid" && ex?.status !== "paid" && net + 1 < total) throw new HttpError(409, "This order isn't fully paid yet");

    /* --- Order number: a new order whose number is taken (e.g. by a QR order) gets the next free one --- */
    let orderNo = ex ? (ex.order_no == null ? null : Number(ex.order_no)) : o.order_no == null ? null : num(o.order_no, "order_no");
    if (!ex && orderNo !== null) {
      const [[taken]] = await conn.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM orders WHERE cafe_id = ? AND order_no = ?", [cafeId, orderNo]);
      if (Number(taken.n)) {
        const [[m]] = await conn.query<RowDataPacket[]>("SELECT COALESCE(MAX(order_no), 0) + 1 AS n FROM orders WHERE cafe_id = ? FOR UPDATE", [cafeId]);
        orderNo = Number(m.n);
      }
    }
    // The bill flag is only ever switched on, so a stale copy must not switch it off.
    const billRequested = bool(o.bill_requested) || (ex?.bill_requested ? 1 : 0);
    // A QR order belongs to the first staff member who works on it.
    const createdBy = ex ? (ex.created_by ?? (actor.role === "admin" ? null : actor.id)) : o.created_by == null ? null : actor.role === "admin" ? str(o.created_by, "created_by", true) : actor.id;

    await upsert(conn, "orders",
      ["id", "cafe_id", "table_id", "order_type", "status", "subtotal", "discount_type", "discount_value", "total",
        "notes", "created_by", "created_at", "updated_at", "order_no", "paid_at", "bill_requested"],
      [[id, cafeId, tableId, str(o.order_type, "order_type"), status, subtotal, dType, dVal, total,
        str(o.notes, "notes", true), createdBy, ex ? ex.created_at : date(o.created_at, "created_at"), new Date(), orderNo,
        status === "paid" ? (ex?.paid_at ?? date(o.paid_at, "paid_at", true) ?? new Date()) : date(o.paid_at, "paid_at", true), billRequested]]);

    if (out.length) {
      await upsert(conn, "order_items",
        ["id", "cafe_id", "order_id", "product_id", "product_name", "quantity", "unit_price", "modifiers", "line_total", "created_at", "note", "is_paid"],
        out.map((x) => [x.id, cafeId, id, x.productId, x.name, x.qty, x.unit, x.mods, money2(x.unit * x.qty), x.at, x.note, x.paid]));
    }
    if (removedIds.length) await conn.query("DELETE FROM order_items WHERE cafe_id = ? AND order_id = ? AND id IN (?)", [cafeId, id, removedIds]);

    if (newPays.length) {
      await conn.query(
        `INSERT INTO payments (id, cafe_id, order_id, payment_method, amount, status, created_by, created_at, reason${ops ? ", tendered" : ""}) VALUES ?`,
        [newPays.map((p) => [p.id, cafeId, id, p.method, p.amount, p.status, p.by, p.at, p.reason, ...(ops ? [p.tendered] : [])])]);
    }
    if (removedPayIds.length) await conn.query("DELETE FROM payments WHERE cafe_id = ? AND order_id = ? AND id IN (?)", [cafeId, id, removedPayIds]);
    if (movedPays.length) await conn.query("UPDATE payments SET order_id = ? WHERE cafe_id = ? AND id IN (?)", [id, cafeId, movedPays]);

    /* --- Order history --- */
    const tableName = async (tid: string | null) => {
      if (!tid) return "Takeaway";
      const [[t]] = await conn.query<RowDataPacket[]>("SELECT name FROM cafe_tables WHERE id = ?", [tid]);
      return t ? String(t.name) : "a removed table";
    };
    if (!ex) await logEvent(conn, cafeId, id, orderNo, actor, "created", { table: await tableName(tableId) });
    const mergedFrom = [...new Set([...out.filter((x) => known.get(x.id) && String(known.get(x.id)!.order_id) !== id).map((x) => String(known.get(x.id)!.order_id))])];
    if (mergedFrom.length) await logEvent(conn, cafeId, id, orderNo, actor, "merged", { items: out.filter((x) => known.get(x.id) && String(known.get(x.id)!.order_id) !== id).length, payments: movedPays.length });
    if (reduced.length) await logEvent(conn, cafeId, id, orderNo, actor, "items_removed", reduced.map((r) => ({ name: r.name, mods: r.mods, qty: r.qty, unit: r.unit })));
    if (discountChanged) await logEvent(conn, cafeId, id, orderNo, actor, "discount", { type: dType, value: dVal, previous: oldType ? { type: oldType, value: oldVal } : null });
    if (ex && (ex.table_id ?? null) !== tableId) await logEvent(conn, cafeId, id, orderNo, actor, "moved", { from: await tableName(ex.table_id ?? null), to: await tableName(tableId) });
    if (ex && status === "cancelled" && ex.status !== "cancelled") await logEvent(conn, cafeId, id, orderNo, actor, "cancelled", { total });
    for (const p of newPays.filter((x) => x.status === "refunded")) await logEvent(conn, cafeId, id, orderNo, actor, "refund", { amount: p.amount, method: p.method, reason: p.reason });
    if (removedPayIds.length) await logEvent(conn, cafeId, id, orderNo, actor, "payments_removed", { count: removedPayIds.length });
  });
}

/**
 * Only the staff member who opened an order (created_by) may change it. The owner and the admin panel may
 * change any order; QR orders nobody has worked on yet (created_by NULL) are open to all staff.
 */
async function assertOrderOwner(conn: PoolConnection, cafeId: string, createdBy: unknown, actor: Actor) {
  if (actor.role === "owner" || actor.role === "admin" || !createdBy || String(createdBy) === actor.id) return;
  const [[w]] = await conn.query<RowDataPacket[]>("SELECT name FROM cafe_staff WHERE cafe_id = ? AND auth_user_id = ?", [cafeId, createdBy]);
  throw new HttpError(403, `This table is served by ${w?.name ?? "someone else"}. Only they or the owner can open it.`);
}

/** Deletes an order (used when merging two bills). Managers/owners only; the history keeps a record. */
export async function deleteOrder(cafeId: string, id: string, actor: Actor) {
  if (!isManager(actor)) throw new HttpError(403, "Only a manager or owner can merge or delete orders");
  await inTransaction(async (conn) => {
    const [[o]] = await conn.query<RowDataPacket[]>("SELECT order_no, total, status, created_by FROM orders WHERE id = ? AND cafe_id = ? FOR UPDATE", [id, cafeId]);
    if (!o) return;
    await assertOrderOwner(conn, cafeId, o.created_by, actor);
    const [items] = await conn.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM order_items WHERE order_id = ?", [id]);
    await logEvent(conn, cafeId, id, o.order_no, actor, "deleted", { total: Number(o.total), status: o.status, items: Number(items[0].n), note: "merged into another order or deleted" });
    // order_items and payments are removed by ON DELETE CASCADE.
    await conn.query("DELETE FROM orders WHERE id = ? AND cafe_id = ?", [id, cafeId]);
  });
}
