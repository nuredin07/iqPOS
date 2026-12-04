// Floor plan API: sections (rooms), table geometry and decorative objects, plus saved versions.
// Every member can read the plan (the live floor view); only the owner can change it.
// Table status is never stored here; it is derived on the client from the real orders.
import crypto from "node:crypto";
import { Router } from "express";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { checkSchema, pool, schema } from "./db.ts";
import { requireRole } from "./auth.ts";
import { assertOwned, bool, cafe, HttpError, inTransaction, rows, str, upsert, wrap, type Row } from "./routes.ts";

export const floor = Router();
const ownerOnly = requireRole("owner");

// Until the migration has been applied, answer clearly instead of failing on missing tables.
floor.use((_req, _res, next) => {
  if (schema.floor) return next();
  checkSchema(true).then((ok) => next(ok ? undefined : new HttpError(503,
    "The floor plan needs a one-time database update. Ask the administrator to run: npm run db:migrate"))).catch(next);
});

export const TABLE_SHAPES = ["round", "square", "rect"] as const;
export const OBJECT_KINDS = [
  "wall", "column", "door", "double-door", "window", "bar", "stool", "kitchen", "reception", "plant", "rug",
  "decor", "sofa", "bench", "chair", "stairs", "zone", "label", "restroom",
] as const;

const DEFAULT_SECTION = "Main Dining Room";

/* ---------- Validation ---------- */

const bounded = (v: unknown, field: string, min: number, max: number) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${field} must be between ${min} and ${max}`);
  return Math.round(n * 100) / 100;
};
const text = (v: unknown, field: string, max: number, nullable = false) => {
  const s = str(v, field, nullable);
  if (s === null) return null;
  const t = s.trim();
  if (!t && !nullable) throw new HttpError(400, `${field} is required`);
  if (t.length > max) throw new HttpError(400, `${field} is too long (max ${max})`);
  return t || null;
};
const color = (v: unknown) => {
  if (v === null || v === undefined || v === "") return null;
  if (!/^#[0-9a-f]{3,8}$/i.test(String(v))) throw new HttpError(400, "color must be a hex colour like #a87447");
  return String(v);
};
const oneOf = <T extends readonly string[]>(v: unknown, field: string, list: T): T[number] => {
  if (!list.includes(String(v))) throw new HttpError(400, `${field} must be one of ${list.join(", ")}`);
  return String(v) as T[number];
};
/** Chair arrangement: null = automatic from seats, {around} for round tables, or a count per side. */
const chairs = (v: unknown) => {
  if (v === null || v === undefined || v === "") return null;
  const o = typeof v === "string" ? safeJson(v) : v;
  if (!o || typeof o !== "object" || Array.isArray(o)) throw new HttpError(400, "chairs must be an object");
  const out: Record<string, number> = {};
  for (const k of ["around", "top", "right", "bottom", "left"]) {
    const n = (o as Row)[k];
    if (n !== undefined) out[k] = bounded(n, `chairs.${k}`, 0, 30);
  }
  return JSON.stringify(out);
};
const props = (v: unknown) => {
  if (v === null || v === undefined) return null;
  const s = JSON.stringify(v);
  if (s.length > 4000) throw new HttpError(400, "props is too large");
  return s;
};
function safeJson(s: string): unknown {
  try { return JSON.parse(s); } catch { return null; }
}

const COORD = 50_000, SIZE = 10_000;

async function sectionIds(conn: PoolConnection | typeof pool, cafeId: string) {
  const [r] = await conn.query<RowDataPacket[]>("SELECT id FROM floor_sections WHERE cafe_id = ?", [cafeId]);
  return new Set(r.map((x) => String(x.id)));
}

async function requireSection(conn: PoolConnection | typeof pool, cafeId: string, id: string, lock = false) {
  const [r] = await conn.query<RowDataPacket[]>(
    `SELECT id FROM floor_sections WHERE id = ? AND cafe_id = ?${lock ? " FOR UPDATE" : ""}`, [id, cafeId]);
  if (!r.length) throw new HttpError(404, "Section not found");
}

/** Names of tables among `ids` that have an open order (deleting them would orphan a live bill). */
async function busyTables(conn: PoolConnection, cafeId: string, ids: string[]) {
  if (!ids.length) return [];
  const [r] = await conn.query<RowDataPacket[]>(
    `SELECT DISTINCT t.name FROM orders o JOIN cafe_tables t ON t.id = o.table_id
      WHERE o.cafe_id = ? AND o.status = 'open' AND o.table_id IN (?)`, [cafeId, ids]);
  return r.map((x) => String(x.name));
}

const listSections = async (cafeId: string) => {
  const [r] = await pool.query<RowDataPacket[]>(
    "SELECT id, name, sort_order, width, height, floor_color FROM floor_sections WHERE cafe_id = ? ORDER BY sort_order, created_at",
    [cafeId]);
  return r;
};

/* ---------- Read (any member) ---------- */

/**
 * Sections and objects. Creates the default section the first time, and puts tables that
 * have no (valid) section into the first one, so existing cafés get a plan automatically.
 */
floor.get("/", wrap(async (req, res) => {
  const cafeId = cafe(req);
  let sections = await listSections(cafeId);
  if (!sections.length) {
    await inTransaction(async (conn) => {
      await conn.query("SELECT id FROM cafes WHERE id = ? FOR UPDATE", [cafeId]); // serialise concurrent first loads
      const [again] = await conn.query<RowDataPacket[]>("SELECT id FROM floor_sections WHERE cafe_id = ? LIMIT 1", [cafeId]);
      if (!again.length) {
        await conn.query("INSERT INTO floor_sections (id, cafe_id, name, sort_order) VALUES (?, ?, ?, 0)",
          [crypto.randomUUID(), cafeId, DEFAULT_SECTION]);
      }
    });
    sections = await listSections(cafeId);
  }
  await pool.query(
    `UPDATE cafe_tables t LEFT JOIN floor_sections s ON s.id = t.section_id AND s.cafe_id = t.cafe_id
        SET t.section_id = ? WHERE t.cafe_id = ? AND s.id IS NULL`,
    [sections[0].id, cafeId]);
  const [objects] = await pool.query(
    `SELECT id, section_id, kind, label, pos_x, pos_y, width, height, rotation, color, locked, z_index, props
       FROM floor_objects WHERE cafe_id = ? ORDER BY z_index`, [cafeId]);
  res.json({ sections, objects });
}));

/* ---------- Sections (owner) ---------- */

floor.post("/sections", ownerOnly, wrap(async (req, res) => {
  const cafeId = cafe(req);
  const name = text(req.body?.name, "name", 80)!;
  const id = crypto.randomUUID();
  const [[m]] = await pool.query<RowDataPacket[]>("SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM floor_sections WHERE cafe_id = ?", [cafeId]);
  await pool.query("INSERT INTO floor_sections (id, cafe_id, name, sort_order) VALUES (?, ?, ?, ?)", [id, cafeId, name, m.n]);
  res.json({ id, name, sort_order: m.n, width: 1600, height: 1000, floor_color: "#f3ead9" });
}));

floor.patch("/sections/:id", ownerOnly, wrap(async (req, res) => {
  const cafeId = cafe(req), id = String(req.params.id), b = (req.body ?? {}) as Row;
  await requireSection(pool, cafeId, id);
  const set: string[] = [], vals: unknown[] = [];
  if (b.name !== undefined) { set.push("name = ?"); vals.push(text(b.name, "name", 80)); }
  if (b.width !== undefined) { set.push("width = ?"); vals.push(Math.round(bounded(b.width, "width", 200, 20000))); }
  if (b.height !== undefined) { set.push("height = ?"); vals.push(Math.round(bounded(b.height, "height", 200, 20000))); }
  if (b.floor_color !== undefined) { set.push("floor_color = ?"); vals.push(color(b.floor_color) ?? "#f3ead9"); }
  if (b.sort_order !== undefined) { set.push("sort_order = ?"); vals.push(Math.round(bounded(b.sort_order, "sort_order", 0, 1000))); }
  if (set.length) await pool.query(`UPDATE floor_sections SET ${set.join(", ")} WHERE id = ? AND cafe_id = ?`, [...vals, id, cafeId]);
  res.json({ ok: true });
}));

/** Deletes a section with its tables and objects. Refused for the last section or while a table there has an open order. */
floor.delete("/sections/:id", ownerOnly, wrap(async (req, res) => {
  const cafeId = cafe(req), id = String(req.params.id);
  await inTransaction(async (conn) => {
    await requireSection(conn, cafeId, id, true);
    if ((await sectionIds(conn, cafeId)).size <= 1) throw new HttpError(409, "You need at least one section");
    const [t] = await conn.query<RowDataPacket[]>("SELECT id FROM cafe_tables WHERE cafe_id = ? AND section_id = ? FOR UPDATE", [cafeId, id]);
    const busy = await busyTables(conn, cafeId, t.map((x) => String(x.id)));
    if (busy.length) throw new HttpError(409, `These tables have open orders: ${busy.join(", ")}. Close or move them first.`);
    await conn.query("DELETE FROM cafe_tables WHERE cafe_id = ? AND section_id = ?", [cafeId, id]);
    await conn.query("DELETE FROM floor_sections WHERE id = ? AND cafe_id = ?", [id, cafeId]); // cascades objects + versions
  });
  res.json({ ok: true });
}));

/* ---------- Layout save (owner) ---------- */

/**
 * Saves a whole section in one transaction: upserts its tables (a table may name another section
 * to move there), deletes this section's tables that are no longer in the payload (refused if one
 * has an open order), and replaces the section's objects.
 */
floor.put("/sections/:id/layout", ownerOnly, wrap(async (req, res) => {
  const cafeId = cafe(req), id = String(req.params.id), b = (req.body ?? {}) as Row;
  const tables = rows(b.tables ?? []), objects = rows(b.objects ?? []);
  if (tables.length > 500 || objects.length > 2000) throw new HttpError(400, "Too many items in one section");

  await inTransaction(async (conn) => {
    await requireSection(conn, cafeId, id, true);
    const valid = await sectionIds(conn, cafeId);

    const tableRows = tables.map((t) => {
      const sec = t.section_id == null ? id : String(t.section_id);
      if (!valid.has(sec)) throw new HttpError(400, "Unknown section for a table");
      return [
        text(t.id, "id", 191), text(t.name, "Table name", 60), Math.round(bounded(t.seats, "Seats", 1, 60)), sec,
        oneOf(t.shape, "shape", TABLE_SHAPES),
        bounded(t.x, "x", -COORD, COORD), bounded(t.y, "y", -COORD, COORD),
        bounded(t.w, "width", 20, SIZE), bounded(t.h, "height", 20, SIZE), bounded(t.rotation ?? 0, "rotation", -720, 720),
        chairs(t.chairs), bool(t.locked), bool(t.disabled), Math.round(bounded(t.z ?? 0, "z", -100000, 100000)), cafeId,
      ];
    });
    const objectRows = objects.map((o) => [
      text(o.id, "id", 64), cafeId, id, oneOf(o.kind, "kind", OBJECT_KINDS), text(o.label, "label", 120, true),
      bounded(o.x, "x", -COORD, COORD), bounded(o.y, "y", -COORD, COORD),
      bounded(o.w, "width", 2, SIZE), bounded(o.h, "height", 2, SIZE), bounded(o.rotation ?? 0, "rotation", -720, 720),
      color(o.color), bool(o.locked), Math.round(bounded(o.z ?? 0, "z", -100000, 100000)), props(o.props),
    ]);

    const keep = tableRows.map((r) => r[0] as string);
    await assertOwned(conn, "cafe_tables", keep, cafeId);
    await assertOwned(conn, "floor_objects", objectRows.map((r) => r[0] as string), cafeId);

    const [gone] = await conn.query<RowDataPacket[]>(
      `SELECT id FROM cafe_tables WHERE cafe_id = ? AND section_id = ?${keep.length ? " AND id NOT IN (?)" : ""} FOR UPDATE`,
      keep.length ? [cafeId, id, keep] : [cafeId, id]);
    const goneIds = gone.map((x) => String(x.id));
    const busy = await busyTables(conn, cafeId, goneIds);
    if (busy.length) throw new HttpError(409, `Can't remove ${busy.join(", ")}: there is an open order. Close or move it first.`);
    if (goneIds.length) await conn.query("DELETE FROM cafe_tables WHERE cafe_id = ? AND id IN (?)", [cafeId, goneIds]);

    await upsert(conn, "cafe_tables",
      ["id", "name", "seats", "section_id", "shape", "pos_x", "pos_y", "width", "height", "rotation", "chairs", "locked", "disabled", "z_index", "cafe_id"],
      tableRows);

    await conn.query("DELETE FROM floor_objects WHERE cafe_id = ? AND section_id = ?", [cafeId, id]);
    if (objectRows.length) {
      await conn.query(
        "INSERT INTO floor_objects (id, cafe_id, section_id, kind, label, pos_x, pos_y, width, height, rotation, color, locked, z_index, props) VALUES ?",
        [objectRows]);
    }

    const s = (b.section ?? null) as Row | null;
    if (s) {
      await conn.query("UPDATE floor_sections SET width = ?, height = ?, floor_color = ? WHERE id = ? AND cafe_id = ?", [
        Math.round(bounded(s.width, "width", 200, 20000)), Math.round(bounded(s.height, "height", 200, 20000)),
        color(s.floor_color) ?? "#f3ead9", id, cafeId]);
    }
  });
  res.json({ ok: true });
}));

/* ---------- Saved versions (owner) ---------- */

floor.get("/sections/:id/versions", ownerOnly, wrap(async (req, res) => {
  const cafeId = cafe(req), id = String(req.params.id);
  await requireSection(pool, cafeId, id);
  const [r] = await pool.query(
    `SELECT v.id, v.name, v.created_at, s.name AS created_by_name
       FROM floor_plan_versions v
       LEFT JOIN cafe_staff s ON s.auth_user_id = v.created_by AND s.cafe_id = v.cafe_id
      WHERE v.cafe_id = ? AND v.section_id = ? ORDER BY v.created_at DESC LIMIT 100`, [cafeId, id]);
  res.json(r);
}));

floor.get("/versions/:vid", ownerOnly, wrap(async (req, res) => {
  const [r] = await pool.query<RowDataPacket[]>(
    "SELECT id, section_id, name, snapshot, created_at FROM floor_plan_versions WHERE id = ? AND cafe_id = ?",
    [req.params.vid, cafe(req)]);
  if (!r.length) throw new HttpError(404, "Version not found");
  res.json({ ...r[0], snapshot: safeJson(String(r[0].snapshot)) });
}));

floor.post("/sections/:id/versions", ownerOnly, wrap(async (req, res) => {
  const cafeId = cafe(req), id = String(req.params.id), b = (req.body ?? {}) as Row;
  await requireSection(pool, cafeId, id);
  if (!b.snapshot || typeof b.snapshot !== "object") throw new HttpError(400, "snapshot is required");
  const snapshot = JSON.stringify(b.snapshot);
  if (snapshot.length > 4_000_000) throw new HttpError(400, "This layout is too large to save as a version");
  const vid = crypto.randomUUID();
  await pool.query("INSERT INTO floor_plan_versions (id, cafe_id, section_id, name, snapshot, created_by) VALUES (?, ?, ?, ?, ?, ?)",
    [vid, cafeId, id, text(b.name, "name", 120), snapshot, req.session!.userId]);
  res.json({ id: vid });
}));

floor.delete("/versions/:vid", ownerOnly, wrap(async (req, res) => {
  await pool.query("DELETE FROM floor_plan_versions WHERE id = ? AND cafe_id = ?", [req.params.vid, cafe(req)]);
  res.json({ ok: true });
}));
