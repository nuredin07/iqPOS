// Phase 6: compare every row and column of Supabase (read-only) against MySQL.
import { TABLES, source, target, columnsOf, normalize } from "./db.mjs";
const pgc = await source(); const my = await target();
let ok = true;
for (const [t, src, pk] of TABLES) {
  const cols = await columnsOf(my, t);
  const list = cols.map((c) => c.name);
  const a = (await pgc.query(`SELECT ${list.map((c) => `"${c}"`).join(",")} FROM ${src} ORDER BY "${pk}"::text COLLATE "C"`)).rows
    .map((r) => cols.map((c) => normalize(r[c.name], c.type, true)));
  const [b0] = await my.query(`SELECT ${list.map((c) => `\`${c}\``).join(",")} FROM \`${t}\` ORDER BY CAST(\`${pk}\` AS CHAR) COLLATE utf8mb4_bin`);
  const b = b0.map((r) => cols.map((c) => normalize(r[c.name], c.type, false)));
  const mismatches = a.filter((row, i) => JSON.stringify(row) !== JSON.stringify(b[i])).length + Math.abs(a.length - b.length);
  // Login rate-limit rows expire after 5 minutes and are purged on every login
  // attempt (same as the original PL/pgSQL function), so they are transient.
  const transient = t === "cafe_pin_attempts";
  if (mismatches && !transient) ok = false;
  console.log(`${t.padEnd(18)} source=${String(a.length).padStart(3)} mysql=${String(b.length).padStart(3)}  ${mismatches ? (transient ? "differs (transient rate-limit data, expected)" : "MISMATCH x" + mismatches) : "identical"}`);
}
// Relationship checks in MySQL (FKs are enforced, but report orphans explicitly).
const checks = {
  "order_items -> orders": "SELECT COUNT(*) n FROM order_items i LEFT JOIN orders o ON o.id=i.order_id WHERE o.id IS NULL",
  "payments -> orders": "SELECT COUNT(*) n FROM payments p LEFT JOIN orders o ON o.id=p.order_id WHERE o.id IS NULL",
  "orders.table_id -> cafe_tables": "SELECT COUNT(*) n FROM orders o LEFT JOIN cafe_tables t ON t.id=o.table_id WHERE o.table_id IS NOT NULL AND t.id IS NULL",
  "staff -> users/cafes": "SELECT COUNT(*) n FROM cafe_staff s LEFT JOIN users u ON u.id=s.auth_user_id LEFT JOIN cafes c ON c.id=s.cafe_id WHERE u.id IS NULL OR c.id IS NULL",
  "paid orders: payments sum == total": "SELECT COUNT(*) n FROM orders o WHERE o.status='paid' AND o.total <> (SELECT COALESCE(SUM(IF(status='refunded',-amount,amount)),0) FROM payments p WHERE p.order_id=o.id) AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id=o.id AND p.status='refunded')",
};
for (const [name, sql] of Object.entries(checks)) { const [[{ n }]] = await my.query(sql); if (+n) ok = false; console.log(`${name.padEnd(36)} ${+n ? n + " problems" : "OK"}`); }
await pgc.query("ROLLBACK"); await pgc.end(); await my.end();
console.log(ok ? "\nVERIFIED: MySQL matches Supabase." : "\nVERIFICATION FAILED"); process.exitCode = ok ? 0 : 1;
