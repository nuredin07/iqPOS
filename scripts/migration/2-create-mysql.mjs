// Phase 2: create the MySQL database, schema and a least-privilege app user.
// Refuses to touch an existing pos_system database. Undo: DROP DATABASE pos_system; DROP USER 'pos_app'@'localhost';
import fs from "node:fs"; import crypto from "node:crypto"; import mysql from "mysql2/promise";
import { loadMigrationEnv } from "./env.mjs";

const env = loadMigrationEnv();
const root = await mysql.createConnection({ host: "127.0.0.1", user: "root", password: env.MYSQL_ROOT_PASSWORD, multipleStatements: true });
const [dbs] = await root.query("SHOW DATABASES LIKE 'pos_system'");
if (dbs.length) { console.error("pos_system already exists — refusing to modify it."); process.exit(1); }

await root.query("CREATE DATABASE pos_system CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin");
await root.query("USE pos_system");
await root.query(fs.readFileSync(new URL("../../server/schema.sql", import.meta.url), "utf8"));

const appPassword = crypto.randomBytes(24).toString("base64url");
await root.query("CREATE USER IF NOT EXISTS 'pos_app'@'localhost' IDENTIFIED BY ?", [appPassword]);
await root.query("ALTER USER 'pos_app'@'localhost' IDENTIFIED BY ?", [appPassword]);
await root.query("GRANT SELECT, INSERT, UPDATE, DELETE ON pos_system.* TO 'pos_app'@'localhost'");
await root.end();

// Append server-side settings to .env (gitignored). Only VITE_* vars reach the browser.
const envPath = new URL("../../.env", import.meta.url);
let text = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
text = text.split(/\r?\n/).filter((l) => !/^(MYSQL_|JWT_SECRET|API_PORT)/.test(l)).join("\n").trimEnd();
text += `\n\n# MySQL backend (server only — never exposed to the browser)\nMYSQL_HOST=127.0.0.1\nMYSQL_PORT=3306\nMYSQL_DATABASE=pos_system\nMYSQL_USER=pos_app\nMYSQL_PASSWORD=${appPassword}\nJWT_SECRET=${crypto.randomBytes(48).toString("base64url")}\nAPI_PORT=3001\n`;
fs.writeFileSync(envPath, text);
console.log("Created database pos_system, schema, and user pos_app. Credentials written to .env");
