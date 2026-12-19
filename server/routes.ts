// Data API replacing direct Supabase/PostgREST table access.
// Every query is scoped to the signed-in staff member's café (replaces RLS).
import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { pool, schema } from "./db.ts";
import { deviceCafe, requireAuth, requireRole } from "./auth.ts";
import { qrEventsSince } from "./qrFeed.ts";
import { createStaff, deleteStaff, listStaff, updateStaff } from "./staff.ts";
import {
  deleteMenuItem, deleteOrder, deleteTable, listMenu, listOrderEvents, listOrders, listTables, saveCategories, saveMenu, saveOrder,
  saveTablesFull, type Actor,
} from "./cafeData.ts";

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type Row = Record<string, unknown>;
type Handler = (req: Request, res: Response) => Promise<unknown>;
export const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

export const cafe = (req: Request) => req.session!.cafeId;

export function rows(body: unknown): Row[] {
  if (!Array.isArray(body) || body.some((r) => !r || typeof r !== "object")) {
    throw new HttpError(400, "Expected an array of rows");
  }
  return body as Row[];
}

export function str(v: unknown, field: string, nullable = false): string | null {
  if (v === null || v === undefined) {
    if (nullable) return null;
    throw new HttpError(400, `${field} is required`);
  }
  return String(v);
}
export const num = (v: unknown, field: string) => {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new HttpError(400, `${field} must be a number`);
  return n;
};
export const bool = (v: unknown) => (v ? 1 : 0);
export const date = (v: unknown, field: string, nullable = false) => {
  if (v === null || v === undefined) {
    if (nullable) return null;
    throw new HttpError(400, `${field} is required`);
  }
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw new HttpError(400, `${field} must be a date`);
  return d;
};

export async function inTransaction<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

/** RLS equivalent for upserts: refuse to overwrite a row that belongs to another café. */
export async function assertOwned(conn: PoolConnection, table: string, ids: string[], cafeId: string) {
  if (!ids.length) return;
  const [foreign] = await conn.query<RowDataPacket[]>(
    `SELECT id FROM \`${table}\` WHERE id IN (?) AND (cafe_id IS NULL OR cafe_id <> ?) FOR UPDATE`,
    [ids, cafeId]
  );
  if (foreign.length) throw new HttpError(403, "Row belongs to another café");
}

/**
 * Equivalent of PostgREST upsert with onConflict=id.
 * MySQL's ON DUPLICATE KEY UPDATE would also fire on *other* unique keys
 * (e.g. orders.cafe_id+order_no) and silently overwrite a different row, so
 * instead: UPDATE rows whose id exists, plain INSERT the rest (other unique
 * violations then raise an error, exactly like PostgreSQL ON CONFLICT (id)).
 * Must be called inside a transaction; `id` must be the first column.
 */
export async function upsert(conn: PoolConnection, table: string, cols: string[], values: unknown[][]) {
  if (!values.length) return;
  const [existing] = await conn.query<RowDataPacket[]>(
    `SELECT id FROM \`${table}\` WHERE id IN (?) FOR UPDATE`,
    [values.map((v) => v[0])]
  );
  const existingIds = new Set(existing.map((r) => String(r.id)));
  const setClause = cols.slice(1).map((c) => `\`${c}\` = ?`).join(", ");
  const inserts: unknown[][] = [];
  for (const v of values) {
    if (existingIds.has(String(v[0]))) {
      await conn.query(`UPDATE \`${table}\` SET ${setClause} WHERE id = ?`, [...v.slice(1), v[0]]);
    } else {
      inserts.push(v);
    }
  }
  if (inserts.length) {
    await conn.query(`INSERT INTO \`${table}\` (${cols.map((c) => `\`${c}\``).join(", ")}) VALUES ?`, [inserts]);
  }
}

export const api = Router();

api.get("/health", wrap(async (_req, res) => {
  const [[r]] = await pool.query<RowDataPacket[]>("SELECT VERSION() AS version");
  res.json({ ok: true, database: "mysql", version: r.version });
}));

/**
 * What QR guests did since `since` (new orders, bill requests): the POS rings for these, also while the
 * screen is locked. Signed in or not, the device cookie from the last login says which café it is.
 */
api.get("/qr-activity", (req, res) => {
  res.set("Cache-Control", "no-store");
  const cafeId = deviceCafe(req);
  if (!cafeId) return res.json({ ok: false, seq: 0, events: [] });
  const since = req.query.since === undefined ? undefined : Number(req.query.since);
  res.json({ ok: true, ...qrEventsSince(cafeId, since) });
});

api.use(requireAuth);

api.get("/auth/session", wrap(async (req, res) => {
  const s = req.session!;
  const [cafe] = await pool.query<RowDataPacket[]>("SELECT name FROM cafes WHERE id = ?", [s.cafeId]);
  res.json({ userId: s.userId, cafeId: s.cafeId, cafeName: cafe[0]?.name ?? null, staffName: s.name, role: s.role, features: { ops: schema.ops, floor: schema.floor } });
}));

/* ---------- Café tables (members: read + reserved flag; owner: create, rename, delete) ---------- */

api.get("/tables", wrap(async (req, res) => {
  res.json(await listTables(cafe(req)));
}));

/**
 * Owner: upserts tables (name, seats, flags). Everyone else may only flip the operational
 * reserved flag on tables that already exist. Layout/geometry is saved via /floor.
 * A flag left out of a row is left unchanged.
 */
api.put("/tables", wrap(async (req, res) => {
  const cafeId = cafe(req);
  if (req.session!.role === "owner") {
    await saveTablesFull(cafeId, req.body);
    return res.json({ ok: true });
  }
  const input = rows(req.body);
  const ids = input.map((t) => str(t.id, "id") as string);
  await inTransaction(async (conn) => {
    await assertOwned(conn, "cafe_tables", ids, cafeId);
    if (ids.length) {
      const [found] = await conn.query<RowDataPacket[]>("SELECT id FROM cafe_tables WHERE cafe_id = ? AND id IN (?)", [cafeId, ids]);
      if (found.length !== new Set(ids).size) throw new HttpError(403, "Only the owner can add tables");
    }
    if (schema.floor) {
      for (const t of input) {
        if (t.reserved !== undefined) await conn.query("UPDATE cafe_tables SET reserved = ? WHERE id = ? AND cafe_id = ?", [bool(t.reserved), t.id, cafeId]);
      }
    }
  });
  res.json({ ok: true });
}));

/**
 * Owner only. Refuses while the table has an open order so a live bill is never orphaned.
 * Past orders keep their table_id (there is no foreign key), so order history is untouched.
 */
api.delete("/tables/:id", requireRole("owner"), wrap(async (req, res) => {
  await deleteTable(cafe(req), req.params.id as string);
  res.json({ ok: true });
}));

/* ---------- Staff (members read names; owner manages; same rules as the admin panel) ---------- */

api.get("/staff", wrap(async (req, res) => {
  // PINs are never sent here. ?include=former adds deleted staff (names for old orders).
  res.json(await listStaff(cafe(req), false, req.query.include === "former"));
}));

api.post("/staff", requireRole("owner"), wrap(async (req, res) => {
  res.status(201).json({ id: await createStaff(cafe(req), req.body ?? {}) });
}));

api.patch("/staff/:userId", requireRole("owner"), wrap(async (req, res) => {
  await updateStaff(cafe(req), String(req.params.userId), req.body ?? {}, req.session!.userId);
  res.json({ ok: true });
}));

api.delete("/staff/:userId", requireRole("owner"), wrap(async (req, res) => {
  await deleteStaff(cafe(req), String(req.params.userId), req.session!.userId);
  res.json({ ok: true });
}));

/* ---------- Menu (members read; owner/manager write) ---------- */

api.get("/menu-items", wrap(async (req, res) => {
  res.json(await listMenu(cafe(req)));
}));

/**
 * Fingerprint of the café's menu (changes when any product is added, edited, deleted, sold out or re-photographed).
 * Devices poll this cheaply and download the full menu, photos included, only when it changes.
 */
api.get("/menu-items/version", wrap(async (req, res) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, name, price, category, sold_out, mods, MD5(COALESCE(image, '')) AS img
       FROM menu_items WHERE cafe_id = ? ORDER BY id`,
    [cafe(req)]
  );
  const h = crypto.createHash("sha1");
  for (const r of rows) h.update(`${r.id}\u0001${r.name}\u0001${r.price}\u0001${r.category}\u0001${r.sold_out ? 1 : 0}\u0001${r.mods ?? ""}\u0001${r.img}\n`);
  res.json({ version: h.digest("hex"), count: rows.length });
}));

api.put("/menu-items", requireRole("owner", "manager"), wrap(async (req, res) => {
  await saveMenu(cafe(req), req.body);
  res.json({ ok: true });
}));

api.delete("/menu-items/:id", requireRole("owner", "manager"), wrap(async (req, res) => {
  await deleteMenuItem(cafe(req), req.params.id as string);
  res.json({ ok: true });
}));

api.put("/menu-categories", requireRole("owner", "manager"), wrap(async (req, res) => {
  await saveCategories(cafe(req), req.body);
  res.json({ ok: true });
}));

/* ---------- Orders, items, payments (members; the rules live in cafeData.saveOrder) ---------- */

const actorOf = (req: Request): Actor => ({ id: req.session!.userId, name: req.session!.name, role: req.session!.role });

/** ?scope=live (POS screens: open + last days), ?from=ISO&to=ISO (history), or nothing (everything, older clients). */
api.get("/orders", wrap(async (req, res) => {
  const q = req.query;
  if (q.from || q.to) {
    const from = date(q.from, "from") as Date, to = date(q.to, "to") as Date;
    if (to <= from || to.getTime() - from.getTime() > 93 * 86_400_000) throw new HttpError(400, "Choose a range of up to 3 months");
    return res.json(await listOrders(cafe(req), { from, to }));
  }
  res.json(await listOrders(cafe(req), q.scope === "live" ? { scope: "live" } : {}));
}));

api.put("/orders/:id", wrap(async (req, res) => {
  await saveOrder(cafe(req), String(req.params.id), req.body, actorOf(req));
  res.json({ ok: true });
}));

api.delete("/orders/:id", wrap(async (req, res) => {
  await deleteOrder(cafe(req), String(req.params.id), actorOf(req));
  res.json({ ok: true });
}));

/** Who did what to an order (removed items, discounts, moves, merges, cancellations, refunds). */
api.get("/orders/:id/events", requireRole("owner", "manager"), wrap(async (req, res) => {
  res.json(await listOrderEvents(cafe(req), String(req.params.id)));
}));
