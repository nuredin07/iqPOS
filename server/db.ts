import mysql from "mysql2/promise";
import { floorSchemaReady, opsSchemaReady } from "./migrations.ts";

// Connection settings: MYSQL_URL (mysql://user:pass@host:port/db, as cloud hosts provide it), or the
// separate MYSQL_* variables (MYSQLHOST-style names from Railway work too).
const url = process.env.MYSQL_URL ? new URL(process.env.MYSQL_URL) : null;
const env = (...names: string[]) => names.map((n) => process.env[n]).find((v) => v);
function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`Missing required environment variable ${name} (see .env.example)`);
  return value;
}

// All DATETIME values are stored in UTC (like timestamptz in PostgreSQL).
export const pool = mysql.createPool({
  host: url?.hostname ?? env("MYSQL_HOST", "MYSQLHOST") ?? "127.0.0.1",
  port: Number((url?.port || undefined) ?? env("MYSQL_PORT", "MYSQLPORT") ?? 3306),
  database: required(url ? decodeURIComponent(url.pathname.slice(1)) : env("MYSQL_DATABASE", "MYSQLDATABASE"), "MYSQL_DATABASE"),
  user: required(url ? decodeURIComponent(url.username) : env("MYSQL_USER", "MYSQLUSER"), "MYSQL_USER"),
  password: required(url ? decodeURIComponent(url.password) : env("MYSQL_PASSWORD", "MYSQLPASSWORD"), "MYSQL_PASSWORD"),
  timezone: "Z",
  connectionLimit: 10,
  // TINYINT(1) columns are booleans; return true/false like PostgreSQL did.
  typeCast(field, next) {
    if (field.type === "TINY" && field.length === 1) {
      const v = field.string();
      return v === null ? null : v === "1";
    }
    return next();
  },
});

pool.on("connection", (conn) => {
  conn.query("SET time_zone = '+00:00'");
});

/** Whether the floor-plan migration has been applied (checked at startup; floor routes re-check until it is true). */
export const schema = { floor: false, ops: false };

/**
 * Checks the schema without changing it: the app user has no DDL rights by design.
 * If the floor-plan migration is missing, the rest of the POS keeps working and the
 * floor endpoints answer 503 until `npm run db:migrate` has been run.
 */
export async function checkSchema(quiet = false) {
  try {
    schema.floor = await floorSchemaReady(pool);
    // v2: audit log, cash given, day closing. Until migrated, those features stay off.
    schema.ops = await opsSchemaReady(pool);
  } catch (e) {
    schema.floor = false;
    schema.ops = false;
    console.error("Schema check failed:", (e as Error).message);
  }
  if (!schema.ops && !quiet) console.warn("Some newer features (audit log, cash given, day closing) need: npm run db:migrate");
  if (!schema.floor && !quiet) console.warn("Floor plan tables are missing. Run `npm run db:migrate` (needs a MySQL admin account).");
  return schema.floor;
}
