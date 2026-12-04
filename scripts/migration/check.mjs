import pg from "pg"; import mysql from "mysql2/promise";
import { loadMigrationEnv, sourceConfig } from "./env.mjs";
const env = loadMigrationEnv();
const c = new pg.Client({ ...sourceConfig(), connectionTimeoutMillis: 15000 });
try { await c.connect(); const r = await c.query("select version()"); console.log("PG OK:", r.rows[0].version.slice(0, 30)); }
catch (e) { console.log("PG FAIL:", e.message.replace(/postgres\.[a-z0-9]+/g, "<user>")); }
await c.end().catch(() => {});
try { const m = await mysql.createConnection({ host: "127.0.0.1", user: "root", password: env.MYSQL_ROOT_PASSWORD });
  const [r] = await m.query("select version() v"); console.log("MySQL OK:", r[0].v); await m.end();
} catch (e) { console.log("MySQL FAIL:", e.code, e.message); }
