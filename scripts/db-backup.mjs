// Makes a database backup now (the API also makes one automatically every day).
//   npm run db:backup
// Writes backups/pos-backup-YYYY-MM-DD_HHMM.sql (or BACKUP_DIR) and keeps the newest 30 (BACKUP_KEEP).
import { createBackup } from "../server/backup.ts";
import { pool } from "../server/db.ts";

try {
  console.log(`Backup written: ${await createBackup()}`);
} catch (e) {
  console.error(`Backup failed: ${e.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
