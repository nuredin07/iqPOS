import pg from "pg"; import mysql from "mysql2/promise";
import { sourceConfig } from "./env.mjs";

// Return timestamps/numerics/int8 as raw text so nothing is rounded (JS Date drops microseconds).
for (const oid of [1114, 1184, 1700, 20]) pg.types.setTypeParser(oid, (v) => v);

export const TABLES = [ // FK-safe insert order; [mysql table, pg source, primary key]
  ["users", "auth.users", "id"], ["cafes", "public.cafes", "id"], ["cafe_members", "public.cafe_members", "id"],
  ["cafe_staff", "public.cafe_staff", "id"], ["cafe_pin_attempts", "public.cafe_pin_attempts", "id"],
  ["cafe_tables", "public.cafe_tables", "id"], ["menu_categories", "public.menu_categories", "id"],
  ["menu_items", "public.menu_items", "id"], ["orders", "public.orders", "id"],
  ["order_items", "public.order_items", "id"], ["payments", "public.payments", "id"], ["todos", "public.todos", "id"],
];

export async function source() {
  const c = new pg.Client(sourceConfig()); await c.connect();
  await c.query("SET TIME ZONE 'UTC'");
  await c.query("BEGIN TRANSACTION READ ONLY ISOLATION LEVEL REPEATABLE READ");
  return c;
}
export async function target() {
  const c = await mysql.createConnection({ host: process.env.MYSQL_HOST, port: +process.env.MYSQL_PORT, user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD, database: process.env.MYSQL_DATABASE, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, timezone: "Z" });
  await c.query("SET time_zone = '+00:00'");
  return c;
}
// "2026-11-03 13:31:35.682+00" -> "2026-11-03 13:31:35.682000"
export function pgTs(v) {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.(\d+))?\+00(?::00)?$/.exec(v);
  if (!m) throw new Error("Unexpected timestamp " + v);
  return `${m[1]} ${m[2]}.${(m[3] ?? "").padEnd(6, "0")}`;
}
export async function columnsOf(my, table) {
  const [rows] = await my.query("SELECT column_name AS c, data_type AS t FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? ORDER BY ordinal_position", [table]);
  return rows.map((r) => ({ name: r.c, type: r.t }));
}
export function normalize(value, type, fromPg) {
  if (value === null || value === undefined) return null;
  if (type === "datetime") return fromPg ? pgTs(value) : value;
  if (type === "tinyint") return value === true || value === 1 || value === "1" ? 1 : 0;
  return String(value);
}
