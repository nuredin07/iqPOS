# iqPOS (MySQL)

React + Vite frontend, Node/Express API (`server/`), MySQL 8 database `pos_system`.
Migrated from Supabase on 2026-11-27 — see "Migration" below.

## Run locally

Requirements: Node 20.6+ and MySQL 8.0 running on 127.0.0.1:3306 (Windows service `MySQL80`).

```bash
npm install
cp .env.example .env      # on a new machine only: then set MYSQL_PASSWORD and JWT_SECRET
npm run dev               # starts API on :3001 and the app on http://localhost:5173
```

Log in exactly as before: enter the Business Code (`my-cafe`) once on the device, then a 4-digit staff PIN.

| Command | What it does |
|---|---|
| `npm run dev` | API (auto-reload) + Vite dev server with `/api` proxied to the API |
| `npm test` | End-to-end API smoke test (needs the API running). Creates and removes a throwaway test café |
| `npm run build` | Type-checks app + server and builds `dist/` |
| `npm start` | Production: one server on `API_PORT` serving `dist/` and `/api` (run `npm run build` first) |
| `npm run db:verify` | Compares every row in MySQL with the original Supabase database (needs `.env.migration`) |
| `npm run db:migrate` | Applies schema updates (floor plan, product photos, admin accounts, order history, cash given, day closing, kept staff names). Safe to re-run. Asks for the MySQL **root** password, because the app user `pos_app` has no rights to change tables. Features that need an update switch on by themselves within a minute of migrating |
| `npm run db:backup` | Writes a database backup now (the API also makes one automatically every day) |

### Running it in the café

1. `npm run build`, then once in PowerShell: `powershell -ExecutionPolicy Bypass -File scripts\windows-startup.ps1`.
   The POS then starts by itself when Windows signs in, as one server on `http://localhost:3001` (app + API + backups). Don't run `npm run dev` at the same time.
2. **QR codes:** on the QR codes page, set the address guests' phones can reach (this PC's network address or your website) before printing. `localhost` only works on this PC. For testing on phones with the dev server: `npm run dev:web -- --host`.

### Putting it online (Vercel + Railway)

The web pages go on **Vercel**; the API server and MySQL go on **Railway** (Vercel can't run a long-running server).
Vercel forwards every `/api/...` request to Railway, so logins and cookies work exactly as on this PC.

1. **Railway** (railway.com): New project → *Deploy from GitHub repo* (this project) → then *+ New → Database → MySQL*.
   `railway.json` already sets the start command (`npm run start:cloud`) and the health check.
2. **API variables** (Railway → your API service → Variables):
   `MYSQL_URL=${{MySQL.MYSQL_URL}}`, `JWT_SECRET` and `PIN_ENCRYPTION_KEY` (copy both from this PC's `.env`),
   `TRUST_PROXY=true`, `BACKUP_DISABLE=1`. Then *Settings → Networking → Generate Domain* and copy the address.
3. **Copy your data** from this PC: `npm run db:cloud-setup` and paste the MySQL service's **MYSQL_PUBLIC_URL** when asked.
   It backs up this PC, creates the tables in the cloud and copies every row, then checks the counts. It refuses a database that already has POS tables.
4. **Vercel**: in `vercel.json` replace `YOUR-API-ADDRESS.up.railway.app` with the Railway address, push, and Vercel redeploys.
   Do the same in the admin panel's `vercel.json`.
5. From then on the cloud database is the real one: stop using `npm run dev` / `npm start` on this PC for the café, or the two databases drift apart.
   Turn on backups for the MySQL volume in Railway.

### Your data is safe

- **Nothing is lost when the network or server drops.** Every change waits in a local outbox (it survives a reload) and is retried until MySQL has it. The side menu shows "All changes saved", "Saving…", or how many changes are waiting and why.
- **The server checks every order itself.** Prices come from the menu; only managers/owners can remove items, lower quantities, give discounts, cancel, refund, merge or delete orders; an order can't be marked paid unless the payments cover it; saved payments can't be edited. A refused change is shown in red and the screen reloads from the database.
- **Order history (audit log):** removed items, discounts, moves, merges, cancellations and refunds are recorded with who and when (`order_events`). Managers see it on the Orders page.
- **Deleted staff** who took orders are kept by name only (`cafe_staff.deleted_at`), so old orders still say who served them. They can't log in.
- **Daily backups:** the API writes `backups/pos-backup-YYYY-MM-DD_HHMM.sql` once a day and keeps the newest 30 (`BACKUP_DIR`, `BACKUP_KEEP`, `BACKUP_DISABLE=1`). The folder is inside OneDrive here, so the backups are also copied off this PC. Restore into a database created from `server/schema.sql`: `mysql -u root -p pos_system < backups/<file>.sql`.
- **Daily report (Report page, managers/owners):** sales, discounts, cash/card, refunds, best sellers, waiters, cashiers, sales per hour, cancelled/removed items, and the end-of-day cash count (`day_closings`), printable as a Z report.
- Screens load only open orders and the last 3 days; older days are fetched on the Orders page when you pick a date.
- Each device can lock itself after 2/5/10/30 minutes or never (Staff page → This device).

### Floor plan (Tables tab)

- **Everyone** sees the live floor: table colours come from real open orders (green available, red occupied, orange reserved, blue bill requested, grey disabled). Tapping a table opens its order in the POS.
- **Owner only**: the *Design* mode, where you add, move, resize, rotate, lock and delete tables, walls, doors, the bar and other objects, manage sections (rooms), save named versions, and export PNG/PDF. Waiters and managers can still mark tables reserved.
- Stored in MySQL: `floor_sections`, `floor_objects`, `floor_plan_versions`, plus layout columns on `cafe_tables` (`server/floor.ts`, `server/migrations.ts`). Run `npm run db:migrate` once after updating. Until then the Tables tab falls back to a list.

## Architecture

```
Browser ──/api (httpOnly session cookie)──► server/ (Express) ──mysql2──► MySQL pos_system
```

- `server/schema.sql` — MySQL schema (conversion notes at the top)
- `server/auth.ts` — PIN login, 5-attempts/5-min rate limit, session cookie (replaces Supabase Auth, the `verify-staff-pin` Edge Function and the `verify_cafe_staff_pin` / `check_cafe_pin_rate_limit` SQL functions)
- `server/routes.ts` — data API; every query is scoped to the signed-in staff member's café and role (replaces RLS)
- `src/utils/api.ts` — browser API client; `src/store.ts` syncs through it

## Migration

Scripts in `scripts/migration/` (credentials come from the gitignored `.env.migration`):

1. `1-backup.mjs` — read-only export of Supabase schema + data to `backups/` (gitignored)
2. `2-create-mysql.mjs` — creates `pos_system`, the schema and least-privilege user `pos_app`; refuses if the DB exists
3. `3-migrate-data.mjs` — copies all rows in one transaction; refuses if destination tables are not empty
4. `4-verify.mjs` — row-by-row, column-by-column comparison plus relationship checks

To undo: `DROP DATABASE pos_system; DROP USER 'pos_app'@'localhost';` — the Supabase project was never modified.

---

# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])

```

You can also install [eslint-plugin-react-x](https://npmx.dev/package/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://npmx.dev/package/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])

```
