// Applies the additive schema migrations in server/migrations.ts (floor plan, product photos, admin accounts).
// Safe to run any number of times. Needs a MySQL account with ALTER/CREATE rights on the POS
// database, because the app user (pos_app) intentionally only has SELECT/INSERT/UPDATE/DELETE.
//
//   npm run db:migrate
//
// Admin credentials, first found wins:
//   MYSQL_ADMIN_USER / MYSQL_ADMIN_PASSWORD environment variables,
//   MYSQL_ROOT_PASSWORD in .env.migration (user root),
//   otherwise you are asked for the root password (input hidden).
import fs from "node:fs";
import readline from "node:readline";
import mysql from "mysql2/promise";
import { migrate, floorSchemaReady, adminSchemaReady, opsSchemaReady } from "../server/migrations.ts";

function fromMigrationEnv() {
  const file = new URL("../.env.migration", import.meta.url);
  if (!fs.existsSync(file)) return undefined;
  const line = fs.readFileSync(file, "utf8").split(/\r?\n/).find((l) => l.startsWith("MYSQL_ROOT_PASSWORD="));
  return line?.slice("MYSQL_ROOT_PASSWORD=".length).trim().replace(/^"|"$/g, "");
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
  });
}

const user = process.env.MYSQL_ADMIN_USER || "root";
const password = process.env.MYSQL_ADMIN_PASSWORD ?? fromMigrationEnv() ?? await askHidden(`MySQL password for ${user}: `);
const database = process.env.MYSQL_DATABASE;
if (!database) { console.error("MYSQL_DATABASE is not set (run with: npm run db:migrate)"); process.exit(1); }

let conn;
try {
  conn = await mysql.createConnection({
    host: process.env.MYSQL_HOST ?? "127.0.0.1", port: Number(process.env.MYSQL_PORT ?? 3306), user, password, database,
  });
} catch (e) {
  console.error(`Could not connect as ${user}: ${e.message}`);
  process.exit(1);
}

try {
  let changes = 0;
  await migrate(conn, (s) => { changes++; console.log(`  + ${s}`); });
  const ok = (await floorSchemaReady(conn)) && (await adminSchemaReady(conn)) && (await opsSchemaReady(conn));
  console.log(changes ? `\nDone: ${changes} change(s) applied to ${database}.` : `\n${database} is already up to date.`);
  if (!ok) { console.error("Schema is still incomplete — check the errors above."); process.exitCode = 1; }
} catch (e) {
  console.error(`Migration failed: ${e.message}`);
  process.exitCode = 1;
} finally {
  await conn.end();
}
