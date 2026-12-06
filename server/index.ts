import "./env.ts";
import fs from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import { pinLogin, logout, requireAuth, requireRole } from "./auth.ts";
import { api, HttpError } from "./routes.ts";
import { admin } from "./admin.ts";
import { floor } from "./floor.ts";
import { reports } from "./reports.ts";
import { startDailyBackups } from "./backup.ts";
import { pub } from "./public.ts";
import { checkSchema, schema } from "./db.ts";

const app = express();
app.disable("x-powered-by");
// Set TRUST_PROXY=1 only when running behind a reverse proxy you control,
// so the login rate limit uses the real client IP.
// Behind proxies (e.g. Vercel -> cloud host): TRUST_PROXY=true uses the client IP that the first proxy reports.
if (process.env.TRUST_PROXY) app.set("trust proxy", process.env.TRUST_PROXY === "true" ? true : Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
// Product photos travel as data URLs, so allow room for a few at once.
app.use(express.json({ limit: "10mb" }));
app.use(cookieParser());

app.post("/api/auth/pin", (req, res, next) => pinLogin(req, res).catch(next));
app.post("/api/auth/logout", logout);
app.use("/api/admin", admin);
app.use("/api/public", pub); // QR menu: no staff login
app.use("/api/floor", requireAuth, floor);
app.use("/api/reports", requireAuth, requireRole("owner", "manager"), reports);
app.use("/api", api);

// In production, serve the built frontend from the same origin.
const dist = path.resolve(import.meta.dirname, "../dist");
if (process.env.NODE_ENV === "production" && fs.existsSync(path.join(dist, "index.html"))) {
  app.use(express.static(dist));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

// MySQL error codes that indicate bad input rather than a server fault.
const CLIENT_ERRORS = new Set([
  "ER_CHECK_CONSTRAINT_VIOLATED", "ER_NO_REFERENCED_ROW_2", "ER_DUP_ENTRY", "ER_DATA_TOO_LONG",
  "ER_TRUNCATED_WRONG_VALUE", "ER_BAD_NULL_ERROR", "WARN_DATA_TRUNCATED",
]);

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  void _next;
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  const code = (err as { code?: string })?.code;
  if (code && CLIENT_ERRORS.has(code)) return res.status(400).json({ error: "Invalid data", code });
  if ((err as { type?: string })?.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON" });
  console.error(err);
  res.status(500).json({ error: "Server error" });
});

// Cloud hosts set PORT and need the server reachable from outside; locally it stays on this PC only.
const port = Number(process.env.PORT ?? process.env.API_PORT ?? 3001);
const host = process.env.HOST ?? (process.env.PORT ? "0.0.0.0" : "127.0.0.1");
await checkSchema();
// After `npm run db:migrate` the newer features switch on by themselves (no restart needed).
setInterval(() => { if (!schema.ops || !schema.floor) void checkSchema(true); }, 60_000).unref();
startDailyBackups();
const server = app.listen(port, host, () => console.log(`POS API listening on http://${host}:${port}`));
server.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code === "EADDRINUSE") {
    // Usually an older "npm run dev" / "npm run dev:api" still running in another terminal. With "npm run dev"
    // this exit also stops the web app (concurrently -k), which shows up in the browser as ERR_CONNECTION_REFUSED.
    console.error(
      `\nPort ${port} is already in use: another POS API is still running.\n` +
      "Close the other terminals running the POS (or end the extra node.exe processes in Task Manager), then run: npm run dev\n"
    );
    process.exit(1);
  }
  throw e;
});
