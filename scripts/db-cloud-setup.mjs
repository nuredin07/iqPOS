// Sets up an empty cloud MySQL database for the POS and copies everything from this PC into it:
//   1. makes a fresh backup of the local database (backups/),
//   2. creates the tables in the cloud database (server/schema.sql + all migrations),
//   3. loads the backup into it and checks that every table has the same number of rows.
//
//   npm run db:cloud-setup
//
// You are asked for the cloud database's connection URL (input hidden), e.g. Railway's
// MYSQL_PUBLIC_URL: mysql://root:password@host.proxy.rlwy.net:12345/railway
// Refuses to touch a cloud database that already has POS tables, so it can't overwrite live data.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import mysql from "mysql2/promise";
import { migrate, floorSchemaReady, adminSchemaReady, opsSchemaReady } from "../server/migrations.ts";
import { createBackup } from "../server/backup.ts";
import { pool as localPool } from "../server/db.ts";

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer.trim()); });
  });
}

const fail = (msg) => { console.error(`\n✗ ${msg}`); process.exit(1); };

const raw = process.env.CLOUD_MYSQL_URL || await askHidden("Cloud MySQL URL (mysql://user:password@host:port/database): ");
let url;
try { url = new URL(raw); } catch { fail("That is not a valid URL. It looks like mysql://user:password@host:port/database"); }
if (url.protocol !== "mysql:") fail("The URL must start with mysql://");
const database = decodeURIComponent(url.pathname.slice(1));
if (!database) fail("The URL has no database name at the end (…/railway for example).");

// 1. Fresh local backup
console.log("1/4 Backing up this PC's database…");
const backupFile = await createBackup();
await localPool.end();
console.log(`    ${path.relative(process.cwd(), backupFile)}`);

// 2. Connect to the cloud
console.log(`2/4 Connecting to ${url.hostname}:${url.port || 3306}/${database}…`);
let cloud;
try {
  cloud = await mysql.createConnection({
    host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    database, multipleStatements: true, timezone: "Z", connectTimeout: 20_000,
  });
} catch (e) { fail(`Could not connect: ${e.message}. Use the PUBLIC connection URL of the cloud database.`); }

try {
  await cloud.query("SET time_zone = '+00:00'");
  const [existing] = await cloud.query(
    "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ? AND table_name IN ('cafes', 'orders', 'cafe_staff')", [database]);
  if (Number(existing[0].n)) fail(`The cloud database "${database}" already has POS tables. Nothing was changed. Use a new, empty database.`);

  // 3. Tables: same collation as the local database (case-sensitive text), then schema + migrations.
  console.log("3/4 Creating tables…");
  await cloud.query(`ALTER DATABASE \`${database.replace(/`/g, "")}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin`);
  await cloud.query(fs.readFileSync(new URL("../server/schema.sql", import.meta.url), "utf8"));
  await migrate(cloud, (s) => console.log(`    + ${s}`));
  if (!((await floorSchemaReady(cloud)) && (await adminSchemaReady(cloud)) && (await opsSchemaReady(cloud)))) fail("The schema is incomplete — see the messages above.");

  // 4. Data
  console.log("4/4 Copying data…");
  const sql = fs.readFileSync(backupFile, "utf8");
  await cloud.query(sql);
  await cloud.query("SET FOREIGN_KEY_CHECKS = 1");

  let bad = 0;
  for (const m of sql.matchAll(/^-- (\w+): (\d+) row\(s\)$/gm)) {
    const [rows] = await cloud.query(`SELECT COUNT(*) AS n FROM \`${m[1]}\``);
    const ok = Number(rows[0].n) === Number(m[2]);
    if (!ok) bad++;
    console.log(`    ${ok ? "✓" : "✗"} ${m[1]}: ${rows[0].n}/${m[2]}`);
  }
  if (bad) fail(`${bad} table(s) don't match. The cloud database is not ready; empty it and run this again.`);
  console.log(`\n✓ Done. The cloud database "${database}" has all tables and data from this PC.`);
} catch (e) {
  fail(`Setup failed: ${e.message}`);
} finally {
  await cloud?.end();
}
