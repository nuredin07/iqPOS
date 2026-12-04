// Staff accounts of a café (cafe_staff + cafe_members + users), shared by the owner's Staff page
// (server/routes.ts) and the super-admin panel (server/admin.ts) so both follow the same rules.
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { pool, schema } from "./db.ts";
import type { Role } from "./auth.ts";
import { HttpError } from "./routes.ts";

export const ROLES: Role[] = ["owner", "manager", "waiter"];
const PIN_RE = /^[0-9]{4}$/;

/* ---------- Validation ---------- */

export function staffName(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s || s.length > 80) throw new HttpError(400, "Name is required (max 80 characters)");
  return s;
}
export function staffRole(v: unknown): Role {
  if (!ROLES.includes(v as Role)) throw new HttpError(400, "Role must be owner, manager or waiter");
  return v as Role;
}
export function staffPin(v: unknown): string {
  if (typeof v !== "string" || !PIN_RE.test(v)) throw new HttpError(400, "PIN must be exactly 4 digits");
  return v;
}

/* ---------- Viewable PINs: AES-256-GCM, bound to the staff member's user id ---------- */

function pinKey(): Buffer | null {
  const k = process.env.PIN_ENCRYPTION_KEY;
  return k && k.length >= 32 ? crypto.createHash("sha256").update(k).digest() : null;
}

let pinColumn: boolean | undefined;
/** The pin_enc column is added by a one-off root migration; until then PIN viewing is off. */
async function hasPinColumn(): Promise<boolean> {
  if (pinColumn === undefined) {
    const [cols] = await pool.query<RowDataPacket[]>("SHOW COLUMNS FROM cafe_staff LIKE 'pin_enc'");
    pinColumn = cols.length > 0;
  }
  return pinColumn;
}
export const pinRevealEnabled = async () => !!pinKey() && (await hasPinColumn());

function encryptPin(pin: string, userId: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", pinKey()!, iv);
  c.setAAD(Buffer.from(userId));
  const ct = Buffer.concat([c.update(pin, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}

export function decryptPin(enc: string | null, userId: string): string | null {
  const key = pinKey();
  if (!enc || !key) return null;
  try {
    const [v, iv, tag, ct] = enc.split(":");
    if (v !== "v1") return null;
    const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
    d.setAAD(Buffer.from(userId));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
  } catch {
    return null; // wrong key or tampered value
  }
}

/** Login picks the first matching PIN, so PINs must be unique among a café's active staff. */
async function assertPinFree(conn: PoolConnection, cafeId: string, pin: string, exceptUserId?: string) {
  const [staff] = await conn.query<RowDataPacket[]>(
    "SELECT auth_user_id, pin_hash FROM cafe_staff WHERE cafe_id = ? AND active = 1 AND pin_hash <> ''",
    [cafeId]
  );
  for (const s of staff) {
    if (s.auth_user_id !== exceptUserId && (await bcrypt.compare(pin, s.pin_hash))) {
      throw new HttpError(409, "Another active staff member in this café already uses that PIN");
    }
  }
}

async function inTransaction<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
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

/** Locks the café row so concurrent staff changes (PIN uniqueness, last-owner checks) are serialised. */
async function lockCafe(conn: PoolConnection, cafeId: string) {
  const [r] = await conn.query<RowDataPacket[]>("SELECT id FROM cafes WHERE id = ? FOR UPDATE", [cafeId]);
  if (!r.length) throw new HttpError(404, "Café not found");
}

async function findMember(conn: PoolConnection, cafeId: string, userId: string, withPin: boolean) {
  const [found] = await conn.query<RowDataPacket[]>(
    `SELECT role, active${withPin ? ", pin_enc" : ""} FROM cafe_staff WHERE cafe_id = ? AND auth_user_id = ?${schema.ops ? " AND deleted_at IS NULL" : ""}`, [cafeId, userId]);
  if (!found.length) throw new HttpError(404, "Staff member not found");
  return found[0] as RowDataPacket & { role: Role; active: boolean; pin_enc?: string | null };
}

/** A café must always keep at least one active owner, or nobody could manage it any more. */
async function assertOtherOwner(conn: PoolConnection, cafeId: string, userId: string) {
  const [[r]] = await conn.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS n FROM cafe_staff WHERE cafe_id = ? AND role = 'owner' AND active = 1 AND auth_user_id <> ?", [cafeId, userId]);
  if (!Number(r.n)) throw new HttpError(409, "The café needs at least one active owner. Add or enable another owner first.");
}

/* ---------- Operations ---------- */

export type StaffMember = { id: string; name: string; role: Role; active: boolean; created_at: string; pin: string | null; deleted?: boolean };

/** `includeFormer`: also deleted staff (flagged `deleted`), so old orders can still show who took them. */
export async function listStaff(cafeId: string, revealPins: boolean, includeFormer = false): Promise<StaffMember[]> {
  const reveal = revealPins && (await pinRevealEnabled());
  const soft = schema.ops;
  const [staff] = await pool.query<RowDataPacket[]>(
    `SELECT auth_user_id, name, role, active, created_at${reveal ? ", pin_enc" : ""}${soft ? ", deleted_at" : ""}
       FROM cafe_staff WHERE cafe_id = ?${soft && !includeFormer ? " AND deleted_at IS NULL" : ""}
      ORDER BY FIELD(role, 'owner', 'manager', 'waiter'), created_at`,
    [cafeId]
  );
  return staff.map((s) => ({
    id: s.auth_user_id, name: s.name, role: s.role, active: !!s.active, created_at: s.created_at,
    pin: reveal && !s.deleted_at ? decryptPin(s.pin_enc, s.auth_user_id) : null,
    ...(s.deleted_at ? { deleted: true } : {}),
  }));
}

export async function createStaff(cafeId: string, body: Record<string, unknown>) {
  return inTransaction((conn) => createStaffIn(conn, cafeId, body));
}

/** Same as createStaff, inside a transaction the caller controls (e.g. setting up a new café in one go). */
export async function createStaffIn(conn: PoolConnection, cafeId: string, body: Record<string, unknown>) {
  const n = staffName(body.name), r = staffRole(body.role), p = staffPin(body.pin);
  const userId = crypto.randomUUID();
  const reveal = await pinRevealEnabled();
  const hash = await bcrypt.hash(p, 10);
  await lockCafe(conn, cafeId);
  await assertPinFree(conn, cafeId, p);
  await conn.query("INSERT INTO users (id) VALUES (?)", [userId]);
  await conn.query("INSERT INTO cafe_members (cafe_id, user_id, role) VALUES (?, ?, ?)", [cafeId, userId, r]);
  await conn.query(
    `INSERT INTO cafe_staff (cafe_id, auth_user_id, name, role, pin_hash${reveal ? ", pin_enc" : ""})
     VALUES (?, ?, ?, ?, ?${reveal ? ", ?" : ""})`,
    reveal ? [cafeId, userId, n, r, hash, encryptPin(p, userId)] : [cafeId, userId, n, r, hash]
  );
  return userId;
}

/** `actorId`: the signed-in staff member making the change (owner page); they can't lock themselves out. */
export async function updateStaff(cafeId: string, userId: string, body: Record<string, unknown>, actorId?: string) {
  const reveal = await pinRevealEnabled();
  await inTransaction(async (conn) => {
    await lockCafe(conn, cafeId);
    const current = await findMember(conn, cafeId, userId, reveal);
    const self = actorId === userId;

    if (body.name !== undefined) {
      await conn.query("UPDATE cafe_staff SET name = ? WHERE cafe_id = ? AND auth_user_id = ?", [staffName(body.name), cafeId, userId]);
    }
    if (body.role !== undefined) {
      const r = staffRole(body.role);
      if (r !== current.role) {
        if (self) throw new HttpError(409, "You can't change your own role");
        if (current.role === "owner" && current.active) await assertOtherOwner(conn, cafeId, userId);
        await conn.query("UPDATE cafe_staff SET role = ? WHERE cafe_id = ? AND auth_user_id = ?", [r, cafeId, userId]);
        await conn.query("UPDATE cafe_members SET role = ? WHERE cafe_id = ? AND user_id = ?", [r, cafeId, userId]);
      }
    }
    if (body.pin !== undefined) {
      const p = staffPin(body.pin);
      await assertPinFree(conn, cafeId, p, userId);
      const hash = await bcrypt.hash(p, 10);
      if (reveal) {
        await conn.query("UPDATE cafe_staff SET pin_hash = ?, pin_enc = ? WHERE cafe_id = ? AND auth_user_id = ?",
          [hash, encryptPin(p, userId), cafeId, userId]);
      } else {
        await conn.query("UPDATE cafe_staff SET pin_hash = ? WHERE cafe_id = ? AND auth_user_id = ?", [hash, cafeId, userId]);
      }
    }
    if (body.active !== undefined) {
      const active = !!body.active;
      if (!active && current.active) {
        if (self) throw new HttpError(409, "You can't disable your own account");
        if (current.role === "owner") await assertOtherOwner(conn, cafeId, userId);
      }
      // Re-enabling must not create a PIN clash with someone who took that PIN meanwhile.
      // (Only checkable when the PIN is viewable; older bcrypt-only PINs can't be compared.)
      const plain = active && !current.active && body.pin === undefined ? decryptPin(current.pin_enc ?? null, userId) : null;
      if (plain) {
        try {
          await assertPinFree(conn, cafeId, plain, userId);
        } catch {
          throw new HttpError(409, "Their PIN is now used by someone else — give them a new PIN first");
        }
      }
      await conn.query("UPDATE cafe_staff SET active = ? WHERE cafe_id = ? AND auth_user_id = ?", [active ? 1 : 0, cafeId, userId]);
      await conn.query("UPDATE cafe_members SET active = ? WHERE cafe_id = ? AND user_id = ?", [active ? 1 : 0, cafeId, userId]);
    }
  });
}

/**
 * Removes a staff member from the café; their existing sessions stop working immediately
 * (requireAuth re-checks membership on every request). Orders and payments they took keep
 * pointing at their user id, so that user row is kept when referenced and history is not lost.
 */
export async function deleteStaff(cafeId: string, userId: string, actorId?: string) {
  await inTransaction(async (conn) => {
    await lockCafe(conn, cafeId);
    const current = await findMember(conn, cafeId, userId, false);
    if (actorId === userId) throw new HttpError(409, "You can't delete your own account");
    if (current.role === "owner" && current.active) await assertOtherOwner(conn, cafeId, userId);
    const [[sales]] = await conn.query<RowDataPacket[]>(
      "SELECT (SELECT COUNT(*) FROM orders WHERE created_by = ?) + (SELECT COUNT(*) FROM payments WHERE created_by = ?) AS n", [userId, userId]);
    // Membership goes either way: requireAuth then rejects their sessions on the very next request.
    await conn.query("DELETE FROM cafe_members WHERE cafe_id = ? AND user_id = ?", [cafeId, userId]);
    if (schema.ops && Number(sales.n)) {
      // They took orders or payments: keep the row (name only) so the history still says who it was.
      // Can never log in again: inactive, no PIN, no membership.
      await conn.query(
        `UPDATE cafe_staff SET deleted_at = UTC_TIMESTAMP(6), active = 0, pin_hash = ''${(await hasPinColumn()) ? ", pin_enc = NULL" : ""}
          WHERE cafe_id = ? AND auth_user_id = ?`, [cafeId, userId]);
      return;
    }
    await conn.query("DELETE FROM cafe_staff WHERE cafe_id = ? AND auth_user_id = ?", [cafeId, userId]);
    const [[refs]] = await conn.query<RowDataPacket[]>(
      `SELECT (SELECT COUNT(*) FROM orders WHERE created_by = ?) + (SELECT COUNT(*) FROM payments WHERE created_by = ?)
            + (SELECT COUNT(*) FROM cafe_members WHERE user_id = ?) AS n`, [userId, userId, userId]);
    if (!Number(refs.n)) await conn.query("DELETE FROM users WHERE id = ?", [userId]);
  });
}
