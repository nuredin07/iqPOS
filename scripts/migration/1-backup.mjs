// Phase 1: READ-ONLY backup of the Supabase database (schema + data).
// Runs inside a READ ONLY transaction so it cannot modify the source.
import fs from "node:fs"; import path from "node:path"; import pg from "pg";
import { sourceConfig } from "./env.mjs";

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const dir = path.resolve("backups", `supabase-${stamp}`);
fs.mkdirSync(path.join(dir, "data"), { recursive: true });

const c = new pg.Client(sourceConfig());
await c.connect();
await c.query("BEGIN TRANSACTION READ ONLY ISOLATION LEVEL REPEATABLE READ");
const q = async (sql, p) => (await c.query(sql, p)).rows;

const schema = {
  tables: await q(`select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1`),
  views: await q(`select table_name, view_definition from information_schema.views where table_schema='public'`),
  columns: await q(`select table_name, column_name, ordinal_position, data_type, udt_name, is_nullable, column_default,
      character_maximum_length, numeric_precision, numeric_scale
    from information_schema.columns where table_schema='public' order by table_name, ordinal_position`),
  constraints: await q(`select conrelid::regclass::text as table_name, conname, contype, pg_get_constraintdef(oid) as def
    from pg_constraint where connamespace='public'::regnamespace order by 1,2`),
  indexes: await q(`select tablename, indexname, indexdef from pg_indexes where schemaname='public' order by 1,2`),
  triggers: await q(`select event_object_table, trigger_name, action_timing, event_manipulation, action_statement
    from information_schema.triggers where trigger_schema='public' order by 1,2`),
  functions: await q(`select p.proname, pg_get_function_identity_arguments(p.oid) args, pg_get_functiondef(p.oid) def
    from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind in ('f','p') order by 1`),
  policies: await q(`select tablename, policyname, cmd, roles, qual, with_check from pg_policies where schemaname='public' order by 1,2`),
  enums: await q(`select t.typname, array_agg(e.enumlabel order by e.enumsortorder) labels from pg_type t join pg_enum e on e.enumtypid=t.oid
    join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' group by 1`),
  sequences: await q(`select sequence_name from information_schema.sequences where sequence_schema='public'`),
  extensions: await q(`select extname, extversion from pg_extension order by 1`),
  storage_buckets: await q(`select id, name, public from storage.buckets`).catch(() => []),
  auth_users: await q(`select count(*)::int n from auth.users`),
};

const counts = {};
for (const { table_name } of schema.tables) {
  const rows = await q(`select * from public."${table_name}"`);
  counts[table_name] = rows.length;
  fs.writeFileSync(path.join(dir, "data", `${table_name}.json`), JSON.stringify(rows, null, 1));
}
// Auth identities referenced by staff (id + email only; no password hashes).
const authUsers = await q(`select id, email, created_at from auth.users`);
fs.writeFileSync(path.join(dir, "data", "_auth_users.json"), JSON.stringify(authUsers, null, 1));
counts._auth_users = authUsers.length;

await c.query("ROLLBACK");
await c.end();
fs.writeFileSync(path.join(dir, "schema.json"), JSON.stringify(schema, null, 1));
fs.writeFileSync(path.join(dir, "counts.json"), JSON.stringify(counts, null, 1));
console.log("Backup written to", dir);
console.log(counts);
