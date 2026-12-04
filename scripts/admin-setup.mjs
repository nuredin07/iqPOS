// One-time setup for the admin panel (/admin). Safe to re-run.
//   1. Adds PIN_ENCRYPTION_KEY to .env if missing (never replaced: that would make stored PINs unreadable).
//   2. Sets ADMIN_PASSWORD_HASH in .env — from $ADMIN_PASSWORD if given, otherwise generates and prints one.
//      Re-running without ADMIN_PASSWORD keeps the existing admin password.
//   3. Adds the cafe_staff.pin_enc column. The app user can't ALTER tables, so this needs
//      $MYSQL_ROOT_PASSWORD; without it the SQL to run yourself is printed.
//
// PowerShell:  $env:ADMIN_PASSWORD='choose-one'; $env:MYSQL_ROOT_PASSWORD='...'; npm run admin:setup
import fs from "node:fs";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import mysql from "mysql2/promise";

const envPath = new URL("../.env", import.meta.url);
let text = fs.readFileSync(envPath, "utf8");
const has = (key) => new RegExp(`^${key}=.+`, "m").test(text);
const set = (key, value) => {
  const line = `${key}='${value}'`;
  text = has(key) ? text.replace(new RegExp(`^${key}=.*$`, "m"), line) : `${text.trimEnd()}\n${line}\n`;
};

if (!has("PIN_ENCRYPTION_KEY")) {
  if (!/^# Admin panel/m.test(text)) text = `${text.trimEnd()}\n\n# Admin panel (/admin) — server only. Never change PIN_ENCRYPTION_KEY: stored PINs would become unreadable.\n`;
  set("PIN_ENCRYPTION_KEY", crypto.randomBytes(32).toString("base64url"));
  console.log("✓ Generated PIN_ENCRYPTION_KEY");
} else {
  console.log("✓ PIN_ENCRYPTION_KEY already set (kept)");
}

let generated;
if (process.env.ADMIN_PASSWORD) {
  if (process.env.ADMIN_PASSWORD.length < 8) { console.error("✗ ADMIN_PASSWORD must be at least 8 characters"); process.exit(1); }
  set("ADMIN_PASSWORD_HASH", await bcrypt.hash(process.env.ADMIN_PASSWORD, 12));
  console.log("✓ Admin password set from ADMIN_PASSWORD");
} else if (!has("ADMIN_PASSWORD_HASH")) {
  generated = crypto.randomBytes(12).toString("base64url");
  set("ADMIN_PASSWORD_HASH", await bcrypt.hash(generated, 12));
} else {
  console.log("✓ ADMIN_PASSWORD_HASH already set (kept)");
}
fs.writeFileSync(envPath, text);

// Load the MySQL settings from .env (this script is run without --env-file so it can rewrite .env first).
const env = Object.fromEntries(text.split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
  .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^'|'$/g, "")]));
const conf = { host: env.MYSQL_HOST ?? "127.0.0.1", port: Number(env.MYSQL_PORT ?? 3306), database: env.MYSQL_DATABASE };
const ALTER = "ALTER TABLE cafe_staff ADD COLUMN pin_enc TEXT NULL AFTER pin_hash";

const app = await mysql.createConnection({ ...conf, user: env.MYSQL_USER, password: env.MYSQL_PASSWORD });
const [cols] = await app.query("SHOW COLUMNS FROM cafe_staff LIKE 'pin_enc'");
await app.end();
if (cols.length) {
  console.log("✓ cafe_staff.pin_enc column exists");
} else if (process.env.MYSQL_ROOT_PASSWORD) {
  const root = await mysql.createConnection({ ...conf, user: "root", password: process.env.MYSQL_ROOT_PASSWORD });
  await root.query(ALTER);
  await root.end();
  console.log("✓ Added cafe_staff.pin_enc column");
} else {
  console.log(`! PIN viewing stays off until this runs as MySQL root (Workbench, or re-run with MYSQL_ROOT_PASSWORD):\n    USE ${conf.database}; ${ALTER};`);
}

if (generated) console.log(`\nAdmin password (shown once — store it somewhere safe):\n    ${generated}\n`);
console.log("Restart the API (npm run dev) so it picks up the new .env values, then open /admin.");
