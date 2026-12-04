import mysql from "mysql2/promise";
import { floorSchemaReady, opsSchemaReady } from "./migrations.ts";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name} (see .env.example)`);
  return value;
}

// All DATETIME values are stored in UTC (like timestamptz in PostgreSQL).
export const pool = mysql.createPool({
  host: process.env.MYSQL_HOST ?? "127.0.0.1",
  port: Number(process.env.MYSQL_PORT ?? 3306),
  database: required("MYSQL_DATABASE"),
  user: required("MYSQL_USER"),
  password: required("MYSQL_PASSWORD"),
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
