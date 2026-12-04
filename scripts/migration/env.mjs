// Loads .env.migration without ever printing secret values.
import fs from "node:fs";
export function loadMigrationEnv() {
  const text = fs.readFileSync(new URL("../../.env.migration", import.meta.url), "utf8");
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i > 0 && !line.trim().startsWith("#")) env[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^"|"$/g, "");
  }
  return env;
}
// Parse a postgres URL whose password may contain unescaped characters.
export function pgConfig(raw) {
  const s = raw.replace(/^postgres(ql)?:\/\//, "");
  const at = s.lastIndexOf("@");
  const cred = s.slice(0, at), rest = s.slice(at + 1);
  const ci = cred.indexOf(":");
  let password = cred.slice(ci + 1);
  try { password = decodeURIComponent(password); } catch { /* keep raw */ }
  const [hostport, database = "postgres"] = rest.split("/");
  const [host, port = "5432"] = hostport.split(":");
  return { user: cred.slice(0, ci), password, host, port: +port, database: database.split("?")[0], ssl: { rejectUnauthorized: false } };
}
// Supabase source DB via the IPv4 session pooler (direct host is IPv6-only).
export function sourceConfig() {
  const d = pgConfig(loadMigrationEnv().SUPABASE_DB_URL);
  const ref = d.host.split(".")[1];
  return { ...d, user: `postgres.${ref}`, host: "aws-0-eu-west-1.pooler.supabase.com", port: 5432 };
}
