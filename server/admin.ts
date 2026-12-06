// Super-admin API: manage every café — cafés, staff, tables, menu and orders — without staff PINs.
// Admin accounts live in the database (admin_accounts: email + bcrypt hash; created with
// `npm run admin:account`). Separate from the staff session: own cookie, own JWT audience.
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { Router, type NextFunction, type Request, type Response } from "express";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { pool } from "./db.ts";
import { guardedAttempt, LOCKED_MESSAGE } from "./auth.ts";
import { HttpError, inTransaction } from "./routes.ts";
import { createStaff, createStaffIn, deleteStaff, listStaff, pinRevealEnabled, updateStaff } from "./staff.ts";
import { adminSchemaReady } from "./migrations.ts";
import { deleteMenuItem, deleteTable, listMenu, listOrders, listTables, saveCategories, saveMenu, saveTablesFull } from "./cafeData.ts";

const COOKIE = "pos_admin";
const AUDIENCE = "pos-admin";
const SESSION_HOURS = 8;
const BCRYPT_COST = 12;
// Same rule the Login screen enforces for the business code.
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
// Compared against when the email is unknown, so response time doesn't reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomUUID(), 10);

type Handler = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
type Account = { id: string; email: string; password_hash: string };
type Claims = { admin?: boolean; aid?: string; pv?: string };

function secret(): string {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error("JWT_SECRET must be set (at least 32 characters)");
  return s;
}

/** Changes whenever the password changes, so old sessions stop working after a password change. */
const passwordVersion = (hash: string) => crypto.createHash("sha256").update(hash).digest("hex").slice(0, 16);

function setSessionCookie(res: Response, account: Account) {
  const token = jwt.sign({ admin: true, aid: account.id, pv: passwordVersion(account.password_hash) } satisfies Claims, secret(), {
    audience: AUDIENCE,
    expiresIn: `${SESSION_HOURS}h`,
  });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/api/admin",
  });
  res.set("Cache-Control", "no-store");
}

/* ---------- Validation ---------- */

function name(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s || s.length > 80) throw new HttpError(400, "Name is required (max 80 characters)");
  return s;
}
function slug(v: unknown): string {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (!SLUG_RE.test(s)) throw new HttpError(400, "Business code: 2–41 lowercase letters, numbers or dashes, starting with a letter or number");
  return s;
}
const normEmail = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");
function newPassword(v: unknown): string {
  if (typeof v !== "string" || v.length < 8 || v.length > 200) throw new HttpError(400, "New password must be 8–200 characters");
  return v;
}
async function getCafe(id: string) {
  const [rows] = await pool.query<RowDataPacket[]>("SELECT id FROM cafes WHERE id = ?", [id]);
  if (!rows.length) throw new HttpError(404, "Café not found");
}
async function findAccount(id: string): Promise<Account | null> {
  const [rows] = await pool.query<RowDataPacket[]>("SELECT id, email, password_hash FROM admin_accounts WHERE id = ?", [id]);
  return (rows[0] as Account | undefined) ?? null;
}

/* ---------- Auth ---------- */

export const admin = Router();

admin.post("/login", wrap(async (req, res) => {
  const { email: rawEmail, password } = (req.body ?? {}) as { email?: unknown; password?: unknown };
  const email = normEmail(rawEmail);
  if (!email || email.length > 255 || typeof password !== "string" || !password || password.length > 200) {
    return res.status(400).json({ error: "Email and password are required" });
  }
  if (!(await adminSchemaReady(pool))) {
    return res.status(503).json({ error: "Admin accounts aren't set up yet. Run: npm run db:migrate, then npm run admin:account" });
  }
  const [[count]] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM admin_accounts");
  if (!Number(count.n)) return res.status(503).json({ error: "No admin account exists yet. Run: npm run admin:account" });

  const ip = req.ip ?? req.socket.remoteAddress;
  if (!ip) return res.status(503).json({ error: "Login temporarily unavailable" });
  const attemptKey = crypto.createHash("sha256").update(`admin|${ip}`).digest("hex");
  const attempt = await guardedAttempt(attemptKey, async () => {
    const [rows] = await pool.query<RowDataPacket[]>("SELECT id, email, password_hash FROM admin_accounts WHERE email = ?", [email]);
    const account = rows[0] as Account | undefined;
    const ok = await bcrypt.compare(password, account?.password_hash ?? DUMMY_HASH);
    return account && ok ? account : null;
  });
  if (attempt.limited) return res.status(429).json({ error: LOCKED_MESSAGE });
  const account = attempt.result;
  if (!account) return res.status(401).json({ error: "Wrong email or password" });

  await pool.query("UPDATE admin_accounts SET last_login_at = UTC_TIMESTAMP(6) WHERE id = ?", [account.id]);
  setSessionCookie(res, account);
  res.json({ ok: true, email: account.email, pinReveal: await pinRevealEnabled() });
}));

admin.post("/logout", (_req, res) => {
  res.clearCookie(COOKIE, { path: "/api/admin" });
  res.json({ ok: true });
});

/** The signed-in admin account: a valid session whose account still exists with the same password, else null. */
async function sessionAccount(req: Request) {
  const token = req.cookies?.[COOKIE];
  let claims: Claims | null = null;
  try {
    claims = token ? (jwt.verify(token, secret(), { audience: AUDIENCE }) as Claims) : null;
  } catch { /* invalid or expired */ }
  if (!claims?.admin || !claims.aid) return null;
  const account = await findAccount(claims.aid);
  return account && claims.pv === passwordVersion(account.password_hash) ? account : null;
}

/** "Am I signed in?" — answered with ok: false instead of a 401, so opening the login page logs no error. */
admin.get("/session", wrap(async (req, res) => {
  res.set("Cache-Control", "no-store");
  const account = await sessionAccount(req);
  if (!account) return res.json({ ok: false });
  res.json({ ok: true, email: account.email, pinReveal: await pinRevealEnabled() });
}));

/** Every route below requires a signed-in admin. */
admin.use((req: Request, res: Response, next: NextFunction) => {
  sessionAccount(req)
    .then((account) => {
      if (!account) {
        res.status(401).json({ error: "Admin sign-in required" });
        return;
      }
      res.locals.account = account;
      res.set("Cache-Control", "no-store");
      next();
    })
    .catch(next);
});

admin.patch("/account/password", wrap(async (req, res) => {
  const account = res.locals.account as Account;
  const { currentPassword, newPassword: next } = (req.body ?? {}) as { currentPassword?: unknown; newPassword?: unknown };
  if (typeof currentPassword !== "string" || !(await bcrypt.compare(currentPassword, account.password_hash))) {
    throw new HttpError(400, "Current password is incorrect");
  }
  const hash = await bcrypt.hash(newPassword(next), BCRYPT_COST);
  await pool.query("UPDATE admin_accounts SET password_hash = ? WHERE id = ?", [hash, account.id]);
  setSessionCookie(res, { ...account, password_hash: hash }); // keep this session; others are signed out
  res.json({ ok: true });
}));

/* ---------- Cafés ---------- */

admin.get("/cafes", wrap(async (_req, res) => {
  const [cafes] = await pool.query<RowDataPacket[]>(
    `SELECT c.id, c.name, c.slug, c.active, c.created_at,
            COALESCE(SUM(s.role = 'owner'   AND s.active = 1), 0) AS owners,
            COALESCE(SUM(s.role = 'manager' AND s.active = 1), 0) AS managers,
            COALESCE(SUM(s.role = 'waiter'  AND s.active = 1), 0) AS waiters
       FROM cafes c LEFT JOIN cafe_staff s ON s.cafe_id = c.id
      GROUP BY c.id ORDER BY c.created_at`
  );
  res.json(cafes.map((c) => ({ ...c, owners: Number(c.owners), managers: Number(c.managers), waiters: Number(c.waiters) })));
}));

admin.post("/cafes", wrap(async (req, res) => {
  const id = crypto.randomUUID();
  const n = name(req.body?.name), s = slug(req.body?.slug);
  try {
    await pool.query("INSERT INTO cafes (id, name, slug) VALUES (?, ?, ?)", [id, n, s]);
  } catch (e) {
    if ((e as { code?: string }).code === "ER_DUP_ENTRY") throw new HttpError(409, "That business code is already taken");
    throw e;
  }
  res.status(201).json({ id, name: n, slug: s });
}));

/**
 * Sets up a complete, POS-ready café in one transaction (all or nothing):
 * the café, its first owner (name + PIN, so the POS can sign in), starter tables, and optionally
 * a copy of another café's menu. The floor plan's default room is created by the POS on first open.
 * Body: { name, slug, owner: { name, pin }, tables?: { count, seats }, copyMenuFrom?: cafeId }
 */
admin.post("/cafes/setup", wrap(async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const n = name(body.name), s = slug(body.slug);
  const owner = (body.owner ?? {}) as Record<string, unknown>;
  const t = (body.tables ?? { count: 0, seats: 4 }) as Record<string, unknown>;
  const count = Number(t.count ?? 0), seats = Number(t.seats ?? 4);
  if (!Number.isInteger(count) || count < 0 || count > 100) throw new HttpError(400, "Number of tables must be 0–100");
  if (!Number.isInteger(seats) || seats < 1 || seats > 99) throw new HttpError(400, "Seats per table must be 1–99");
  const copyFrom = typeof body.copyMenuFrom === "string" && body.copyMenuFrom ? body.copyMenuFrom : null;
  if (copyFrom) await getCafe(copyFrom);

  const id = crypto.randomUUID();
  let ownerId = "", menuCount = 0;
  try {
    await inTransaction(async (conn) => {
      await conn.query("INSERT INTO cafes (id, name, slug) VALUES (?, ?, ?)", [id, n, s]);
      ownerId = await createStaffIn(conn, id, { name: owner.name, role: "owner", pin: owner.pin });
      if (count) {
        await conn.query("INSERT INTO cafe_tables (id, name, seats, cafe_id) VALUES ?",
          [Array.from({ length: count }, (_, i) => [crypto.randomUUID(), `Table ${i + 1}`, seats, id])]);
      }
      if (copyFrom) {
        const [items] = await conn.query<RowDataPacket[]>(
          "SELECT name, price, category, sold_out, mods, image FROM menu_items WHERE cafe_id = ?", [copyFrom]);
        if (items.length) {
          await conn.query("INSERT INTO menu_items (id, name, price, category, sold_out, mods, image, cafe_id) VALUES ?",
            [items.map((m) => [crypto.randomUUID(), m.name, m.price, m.category, m.sold_out ? 1 : 0, m.mods ?? "", m.image ?? null, id])]);
          const cats = [...new Set(items.map((m) => String(m.category)))];
          // Same insert-only rule as PUT /menu-categories.
          await conn.query("INSERT IGNORE INTO menu_categories (id, name, cafe_id) VALUES ?", [cats.map((c) => [c, c, id])]);
        }
        menuCount = items.length;
      }
    });
  } catch (e) {
    if ((e as { code?: string }).code === "ER_DUP_ENTRY") throw new HttpError(409, "That business code is already taken");
    throw e;
  }
  res.status(201).json({ id, name: n, slug: s, ownerId, tables: count, menuItems: menuCount });
}));

admin.patch("/cafes/:id", wrap(async (req, res) => {
  const id = req.params.id as string;
  await getCafe(id);
  const body = req.body ?? {};
  try {
    if (body.name !== undefined) await pool.query("UPDATE cafes SET name = ? WHERE id = ?", [name(body.name), id]);
    if (body.slug !== undefined) await pool.query("UPDATE cafes SET slug = ? WHERE id = ?", [slug(body.slug), id]);
  } catch (e) {
    if ((e as { code?: string }).code === "ER_DUP_ENTRY") throw new HttpError(409, "That business code is already taken");
    throw e;
  }
  res.json({ ok: true });
}));

/** What deleting a café would remove — shown in the admin panel's confirmation dialog. */
admin.get("/cafes/:id/summary", wrap(async (req, res) => {
  const id = req.params.id as string;
  await getCafe(id);
  const [[r]] = await pool.query<RowDataPacket[]>(
    `SELECT (SELECT COUNT(*) FROM orders      WHERE cafe_id = ?)                    AS orders,
            (SELECT COUNT(*) FROM orders      WHERE cafe_id = ? AND status = 'open') AS openOrders,
            (SELECT COUNT(*) FROM menu_items  WHERE cafe_id = ?)                    AS products,
            (SELECT COUNT(*) FROM cafe_tables WHERE cafe_id = ?)                    AS tables,
            (SELECT COUNT(*) FROM cafe_staff  WHERE cafe_id = ?)                    AS staff`,
    [id, id, id, id, id]
  );
  res.json(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)])));
}));

/**
 * Permanently deletes a café and everything that belongs to it, in one transaction:
 * staff accounts, tables + floor plan, menu, orders with items/payments/events, and day closings.
 * Requires { confirm: "<business code>" } so a café can't be deleted by accident.
 * Staff user records are removed too unless something outside this café still references them.
 */
admin.delete("/cafes/:id", wrap(async (req, res) => {
  const id = req.params.id as string;
  const confirm = typeof req.body?.confirm === "string" ? req.body.confirm.trim().toLowerCase() : "";
  const removed = await inTransaction(async (conn) => {
    const [found] = await conn.query<RowDataPacket[]>("SELECT slug FROM cafes WHERE id = ? FOR UPDATE", [id]);
    if (!found.length) throw new HttpError(404, "Café not found");
    if (confirm !== found[0].slug) throw new HttpError(400, "Type the café's business code to confirm deleting it");

    const [staff] = await conn.query<RowDataPacket[]>("SELECT auth_user_id FROM cafe_staff WHERE cafe_id = ?", [id]);
    // These three reference the café without ON DELETE CASCADE, so they go first.
    const [items] = await conn.query<ResultSetHeader>("DELETE FROM menu_items WHERE cafe_id = ?", [id]);
    await conn.query("DELETE FROM menu_categories WHERE cafe_id = ?", [id]);
    const [tables] = await conn.query<ResultSetHeader>("DELETE FROM cafe_tables WHERE cafe_id = ?", [id]);
    const [[orders]] = await conn.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM orders WHERE cafe_id = ?", [id]);
    // Cascades: cafe_staff, cafe_members, floor_*, orders → order_items/payments/order_events, day_closings.
    await conn.query("DELETE FROM cafes WHERE id = ?", [id]);
    for (const s of staff) {
      await conn.query(
        `DELETE FROM users WHERE id = ?
           AND NOT EXISTS (SELECT 1 FROM cafe_members WHERE user_id = ?)
           AND NOT EXISTS (SELECT 1 FROM orders   WHERE created_by = ?)
           AND NOT EXISTS (SELECT 1 FROM payments WHERE created_by = ?)`,
        [s.auth_user_id, s.auth_user_id, s.auth_user_id, s.auth_user_id]
      );
    }
    return { staff: staff.length, products: items.affectedRows, tables: tables.affectedRows, orders: Number(orders.n) };
  });
  res.json({ ok: true, removed });
}));

/* ---------- Staff (same rules as the owner's Staff page: server/staff.ts) ---------- */

admin.get("/cafes/:id/staff", wrap(async (req, res) => {
  const id = req.params.id as string;
  await getCafe(id);
  res.json(await listStaff(id, true));
}));

admin.post("/cafes/:id/staff", wrap(async (req, res) => {
  const cafeId = req.params.id as string;
  await getCafe(cafeId);
  res.status(201).json({ id: await createStaff(cafeId, req.body ?? {}) });
}));

admin.patch("/cafes/:id/staff/:userId", wrap(async (req, res) => {
  await updateStaff(req.params.id as string, req.params.userId as string, req.body ?? {});
  res.json({ ok: true });
}));

admin.delete("/cafes/:id/staff/:userId", wrap(async (req, res) => {
  await deleteStaff(req.params.id as string, req.params.userId as string);
  res.json({ ok: true });
}));

/* ---------- Café data (same rules as the POS: server/cafeData.ts; admin has owner rights) ---------- */

const cafeId = async (req: Request) => {
  const id = req.params.id as string;
  await getCafe(id);
  return id;
};

admin.get("/cafes/:id/tables", wrap(async (req, res) => {
  res.json(await listTables(await cafeId(req)));
}));
admin.put("/cafes/:id/tables", wrap(async (req, res) => {
  await saveTablesFull(await cafeId(req), req.body);
  res.json({ ok: true });
}));
admin.delete("/cafes/:id/tables/:tableId", wrap(async (req, res) => {
  await deleteTable(await cafeId(req), req.params.tableId as string);
  res.json({ ok: true });
}));

admin.get("/cafes/:id/menu-items", wrap(async (req, res) => {
  res.json(await listMenu(await cafeId(req)));
}));
admin.put("/cafes/:id/menu-items", wrap(async (req, res) => {
  await saveMenu(await cafeId(req), req.body);
  res.json({ ok: true });
}));
admin.delete("/cafes/:id/menu-items/:itemId", wrap(async (req, res) => {
  await deleteMenuItem(await cafeId(req), req.params.itemId as string);
  res.json({ ok: true });
}));
admin.put("/cafes/:id/menu-categories", wrap(async (req, res) => {
  await saveCategories(await cafeId(req), req.body);
  res.json({ ok: true });
}));

admin.get("/cafes/:id/orders", wrap(async (req, res) => {
  res.json(await listOrders(await cafeId(req)));
}));
