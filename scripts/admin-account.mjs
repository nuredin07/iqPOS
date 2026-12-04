// Creates an admin-panel account, or resets the password of an existing one, in admin_accounts.
// Uses the app's own MySQL user (pos_app: INSERT/UPDATE is enough). Needs `npm run db:migrate` first.
//
//   npm run admin:account
//
// Asks for the email and password (password input hidden). For scripting, ADMIN_EMAIL and
// ADMIN_PASSWORD environment variables are used instead when set. Only a bcrypt hash is stored.
import crypto from "node:crypto";
import readline from "node:readline";
import bcrypt from "bcryptjs";
import mysql from "mysql2/promise";

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
    rl.question(question, (answer) => { rl.close(); if (hidden) process.stdout.write("\n"); resolve(answer); });
  });
}

const email = (process.env.ADMIN_EMAIL ?? (await ask("Admin email: "))).trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) { console.error("✗ That doesn't look like an email address"); process.exit(1); }

let password = process.env.ADMIN_PASSWORD;
if (!password) {
  password = await ask("Password (min 8 characters): ", true);
  if ((await ask("Repeat password: ", true)) !== password) { console.error("✗ Passwords don't match"); process.exit(1); }
}
if (password.length < 8 || password.length > 200) { console.error("✗ Password must be 8–200 characters"); process.exit(1); }

const conn = await mysql.createConnection({
  host: process.env.MYSQL_HOST ?? "127.0.0.1", port: Number(process.env.MYSQL_PORT ?? 3306),
  user: process.env.MYSQL_USER, password: process.env.MYSQL_PASSWORD, database: process.env.MYSQL_DATABASE,
});
try {
  const [t] = await conn.query("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_accounts'");
  if (!t.length) { console.error("✗ The admin_accounts table doesn't exist yet. Run first: npm run db:migrate"); process.exitCode = 1; }
  else {
    const hash = await bcrypt.hash(password, 12);
    const [existing] = await conn.query("SELECT id FROM admin_accounts WHERE email = ?", [email]);
    if (existing.length) {
      await conn.query("UPDATE admin_accounts SET password_hash = ? WHERE id = ?", [hash, existing[0].id]);
      console.log(`✓ Password updated for ${email}`);
    } else {
      await conn.query("INSERT INTO admin_accounts (id, email, password_hash) VALUES (?, ?, ?)", [crypto.randomUUID(), email, hash]);
      console.log(`✓ Admin account created for ${email}`);
    }
  }
} finally {
  await conn.end();
}
