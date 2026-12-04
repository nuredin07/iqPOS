// Phase 3: copy all rows Supabase -> MySQL in one transaction. Source is read-only.
// Refuses to run unless every destination table is empty.
import { TABLES, source, target, columnsOf, normalize } from "./db.mjs";

const pgc = await source(); const my = await target();
for (const [t] of TABLES) {
  const [[{ n }]] = await my.query(`SELECT COUNT(*) n FROM \`${t}\``);
  if (+n) { console.error(`${t} is not empty — refusing to overwrite destination data.`); process.exit(1); }
}
await my.beginTransaction();
try {
  for (const [t, src] of TABLES) {
    const cols = await columnsOf(my, t);
    const rows = (await pgc.query(`SELECT ${cols.map((c) => `"${c.name}"`).join(", ")} FROM ${src}`)).rows;
    for (const r of rows) {
      await my.query(`INSERT INTO \`${t}\` (${cols.map((c) => `\`${c.name}\``).join(", ")}) VALUES (?)`,
        [cols.map((c) => normalize(r[c.name], c.type, true))]);
    }
    console.log(`${t.padEnd(18)} ${rows.length} rows`);
  }
  await my.commit();
  console.log("Committed.");
} catch (e) { await my.rollback(); console.error("Rolled back:", e.message); process.exitCode = 1; }
await pgc.query("ROLLBACK"); await pgc.end(); await my.end();
