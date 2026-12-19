// Replaces Supabase Auth + the verify-staff-pin Edge Function + the
// verify_cafe_staff_pin / check_cafe_pin_rate_limit PL/pgSQL functions.
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { NextFunction, Request, Response } from "express";
import type { RowDataPacket } from "mysql2";
import { pool } from "./db.ts";

export type Role = "owner" | "manager" | "waiter";
export type Session = { userId: string; cafeId: string; role: Role; name: string };

declare module "express-serve-static-core" {
  interface Request {
    session?: Session;
  }
}

const COOKIE = "pos_session";
/** Long-lived, survives Lock: tells the server which café this device belongs to (for QR alerts only). */
const DEVICE_COOKIE = "pos_device";
const DEVICE_DAYS = 180;
const SESSION_HOURS = 12;
const MAX_ATTEMPTS = 5;
const WINDOW_SECONDS = 300;

function secret(): string {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error("JWT_SECRET must be set (at least 32 characters)");
  return s;
}

export type Attempt<T> = { limited: true } | { limited: false; result: T | null };

/**
 * Brute-force guard: at most 5 WRONG attempts per 5 minutes per key (IP + café, or IP for the admin).
 * Only failures are counted, and a correct login clears them, so staff logging in and out normally are
 * never locked out. A per-key lock is held across the check, `verify` and the bookkeeping, so concurrent
 * guesses can't slip past the limit. `verify` returns null for a wrong PIN/password.
 */
export async function guardedAttempt<T>(attemptKey: string, verify: () => Promise<T | null>): Promise<Attempt<T>> {
  const conn = await pool.getConnection();
  // MySQL lock names are limited to 64 characters; 60 hex chars of the SHA-256 key is plenty.
  const lockName = `pin:${attemptKey.slice(0, 60)}`;
  try {
    // GET_LOCK replaces pg_advisory_xact_lock so concurrent attempts are counted correctly.
    const [[lock]] = await conn.query<RowDataPacket[]>("SELECT GET_LOCK(?, 10) AS ok", [lockName]);
    if (!lock?.ok) return { limited: true };
    try {
      await conn.query(
        "DELETE FROM cafe_pin_attempts WHERE attempted_at < UTC_TIMESTAMP(6) - INTERVAL ? SECOND",
        [WINDOW_SECONDS]
      );
      const [[row]] = await conn.query<RowDataPacket[]>(
        "SELECT COUNT(*) AS n FROM cafe_pin_attempts WHERE attempt_key = ? AND attempted_at >= UTC_TIMESTAMP(6) - INTERVAL ? SECOND",
        [attemptKey, WINDOW_SECONDS]
      );
      if (Number(row.n) >= MAX_ATTEMPTS) return { limited: true };
      const result = await verify();
      if (result === null) {
        await conn.query("INSERT INTO cafe_pin_attempts (attempt_key, attempted_at) VALUES (?, UTC_TIMESTAMP(6))", [attemptKey]);
      } else {
        await conn.query("DELETE FROM cafe_pin_attempts WHERE attempt_key = ?", [attemptKey]);
      }
      return { limited: false, result };
    } finally {
      await conn.query("SELECT RELEASE_LOCK(?)", [lockName]);
    }
  } finally {
    conn.release();
  }
}

export const LOCKED_MESSAGE = "Too many wrong attempts. Wait 5 minutes, then try again.";

/** Port of verify_cafe_staff_pin(): returns the matching active staff member or null. */
async function verifyStaffPin(cafeSlug: string, pin: string): Promise<Session | null> {
  const [cafes] = await pool.query<RowDataPacket[]>("SELECT id FROM cafes WHERE slug = ?", [cafeSlug]);
  const cafeId = cafes[0]?.id as string | undefined;
  if (!cafeId) return null;

  const [staff] = await pool.query<RowDataPacket[]>(
    `SELECT s.auth_user_id, s.cafe_id, s.name, s.role, s.pin_hash
       FROM cafe_staff s
       JOIN cafe_members m ON m.cafe_id = s.cafe_id AND m.user_id = s.auth_user_id AND m.active = 1
      WHERE s.cafe_id = ? AND s.active = 1 AND s.pin_hash <> ''`,
    [cafeId]
  );
  for (const s of staff) {
    // pgcrypto crypt() produced standard bcrypt ($2a$) hashes, which bcryptjs verifies.
    if (await bcrypt.compare(pin, s.pin_hash)) {
      return { userId: s.auth_user_id, cafeId: s.cafe_id, name: s.name, role: s.role };
    }
  }
  return null;
}

function clientIp(req: Request): string | undefined {
  // Only trust proxy headers when explicitly configured (see TRUST_PROXY in .env.example).
  return req.ip ?? req.socket.remoteAddress ?? undefined;
}

export async function pinLogin(req: Request, res: Response) {
  const { cafeSlug, pin } = (req.body ?? {}) as { cafeSlug?: unknown; pin?: unknown };
  if (
    typeof cafeSlug !== "string" || !/^[a-z0-9-]{1,80}$/.test(cafeSlug) ||
    typeof pin !== "string" || !/^[0-9]{4}$/.test(pin)
  ) {
    return res.status(400).json({ error: "Invalid PIN or café" });
  }
  const ip = clientIp(req);
  if (!ip) return res.status(503).json({ error: "Login temporarily unavailable" });

  const attemptKey = crypto.createHash("sha256").update(`${ip}|${cafeSlug}`).digest("hex");
  const attempt = await guardedAttempt(attemptKey, () => verifyStaffPin(cafeSlug, pin));
  if (attempt.limited) return res.status(429).json({ error: LOCKED_MESSAGE });
  const session = attempt.result;
  if (!session) return res.status(401).json({ error: "Wrong PIN" });

  const token = jwt.sign(session, secret(), { expiresIn: `${SESSION_HOURS}h` });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/api",
  });
  res.cookie(DEVICE_COOKIE, jwt.sign({ device: true, cafeId: session.cafeId }, secret(), { expiresIn: `${DEVICE_DAYS}d` }), {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/api",
    maxAge: DEVICE_DAYS * 86_400_000,
  });
  res.set("Cache-Control", "no-store");
  const [cafe] = await pool.query<RowDataPacket[]>("SELECT name FROM cafes WHERE id = ?", [session.cafeId]);
  return res.json({ userId: session.userId, cafeId: session.cafeId, cafeName: cafe[0]?.name ?? null, staffName: session.name, role: session.role });
}

/** Café of this device: from the staff session, or (while locked) from the device cookie set at the last login. */
export function deviceCafe(req: Request): string | null {
  for (const name of [COOKIE, DEVICE_COOKIE]) {
    const token = req.cookies?.[name];
    if (!token) continue;
    try {
      const c = jwt.verify(token, secret()) as { cafeId?: string };
      if (c.cafeId) return c.cafeId;
    } catch { /* expired or invalid: try the next one */ }
  }
  return null;
}

export function logout(_req: Request, res: Response) {
  res.clearCookie(COOKIE, { path: "/api" });
  res.json({ ok: true });
}

/**
 * Replaces RLS: verifies the session cookie and re-checks on every request that
 * the staff member and café membership are still active (like the
 * `cafe_members ... active = true` predicate in every Supabase policy).
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE];
  if (!token) return res.status(401).json({ error: "Not signed in" });
  let claims: Session;
  try {
    claims = jwt.verify(token, secret()) as Session;
  } catch {
    return res.status(401).json({ error: "Session expired" });
  }
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT m.role, s.name FROM cafe_members m
         JOIN cafe_staff s ON s.cafe_id = m.cafe_id AND s.auth_user_id = m.user_id AND s.active = 1
        WHERE m.cafe_id = ? AND m.user_id = ? AND m.active = 1`,
      [claims.cafeId, claims.userId]
    );
    if (!rows.length) return res.status(401).json({ error: "Account disabled" });
    req.session = { userId: claims.userId, cafeId: claims.cafeId, role: rows[0].role, name: rows[0].name };
    next();
  } catch (e) {
    next(e);
  }
}

export const requireRole = (...roles: Role[]) => (req: Request, res: Response, next: NextFunction) =>
  req.session && roles.includes(req.session.role) ? next() : res.status(403).json({ error: "Not allowed for your role" });
