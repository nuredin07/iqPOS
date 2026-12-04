// Daily database backup as a plain .sql file of INSERT statements (data only; the structure comes from
// server/schema.sql + `npm run db:migrate`). Runs inside the API (no Task Scheduler needed) and via `npm run db:backup`.
//
// Restore into an empty database that already has the schema:
//   mysql -u root -p pos_system < backups/pos-backup-YYYY-MM-DD_HHMM.sql
import fs from "node:fs";
import path from "node:path";
import type { RowDataPacket } from "mysql2/promise";
import { pool } from "./db.ts";

const KEEP = Number(process.env.BACKUP_KEEP ?? 30);
export const backupDir = () => path.resolve(process.env.BACKUP_DIR ?? path.join(import.meta.dirname, "..", "backups"));
const PREFIX = "pos-backup-";
const stamp = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
};

/** Writes one backup file and removes the oldest beyond BACKUP_KEEP. Returns the file path. */
export async function createBackup(): Promise<string> {
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${PREFIX}${stamp(new Date())}.sql`);
  const tmp = `${file}.part`;
  const out = fs.createWriteStream(tmp, { encoding: "utf8" });
  let failed: Error | null = null;
  out.on("error", (e) => { failed = e; });
  const write = async (s: string) => {
    if (failed) throw failed;
    if (!out.write(s)) await new Promise<void>((ok) => out.once("drain", () => ok()));
  };

  try {
    const [tables] = await pool.query<RowDataPacket[]>(
      "SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME");
    await write(`-- POS database backup, ${new Date().toISOString()}\n-- Data only. Load into a database created from server/schema.sql (+ npm run db:migrate).\n`);
    await write("SET NAMES utf8mb4;\nSET time_zone = '+00:00';\nSET FOREIGN_KEY_CHECKS = 0;\n\n");
    for (const { t } of tables) {
      const [rows] = await pool.query<RowDataPacket[]>(`SELECT * FROM \`${t}\``);
      await write(`-- ${t}: ${rows.length} row(s)\nDELETE FROM \`${t}\`;\n`);
      if (!rows.length) { await write("\n"); continue; }
      const cols = Object.keys(rows[0]);
      const head = `INSERT INTO \`${t}\` (${cols.map((c) => `\`${c}\``).join(", ")}) VALUES\n`;
      for (let i = 0; i < rows.length; i += 200) {
        const chunk = rows.slice(i, i + 200).map((r) => `(${cols.map((c) => pool.escape(r[c])).join(", ")})`);
        await write(head + chunk.join(",\n") + ";\n");
      }
      await write("\n");
    }
    await write("SET FOREIGN_KEY_CHECKS = 1;\n");
    await new Promise<void>((ok) => out.end(() => ok()));
    if (failed) throw failed;
    fs.renameSync(tmp, file);
  } catch (e) {
    out.destroy();
    fs.rmSync(tmp, { force: true });
    throw e;
  }

  const old = fs.readdirSync(dir).filter((f) => f.startsWith(PREFIX) && f.endsWith(".sql")).sort();
  for (const f of old.slice(0, Math.max(0, old.length - KEEP))) fs.rmSync(path.join(dir, f), { force: true });
  return file;
}

/** Newest backup's date (local), or null. */
function lastBackupDay() {
  const dir = backupDir();
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((f) => f.startsWith(PREFIX) && f.endsWith(".sql")).sort();
  return files.length ? files[files.length - 1].slice(PREFIX.length, PREFIX.length + 10) : null;
}

/** Makes a backup a few minutes after start and then whenever today's is missing (checked hourly). Off with BACKUP_DISABLE=1. */
export function startDailyBackups() {
  if (process.env.BACKUP_DISABLE === "1") return;
  const check = async () => {
    if (lastBackupDay() === stamp(new Date()).slice(0, 10)) return;
    try {
      console.log(`Database backup written: ${await createBackup()}`);
    } catch (e) {
      console.error("Database backup failed:", (e as Error).message);
    }
  };
  setTimeout(check, 3 * 60_000).unref();
  setInterval(check, 60 * 60_000).unref();
}
