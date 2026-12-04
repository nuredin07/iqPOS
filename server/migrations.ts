// Additive, idempotent schema migrations (mirrors server/schema.sql).
// They need DDL rights, which the app user (pos_app) deliberately does not have,
// so they are applied by `npm run db:migrate` with an admin account. The server only checks them.

type Query = (sql: string, params?: unknown[]) => Promise<unknown>;
type Conn = { query: Query };

async function has(conn: Conn, sql: string, params: unknown[]) {
  const [r] = (await conn.query(sql, params)) as [unknown[]];
  return r.length > 0;
}
const hasColumn = (conn: Conn, table: string, column: string) =>
  has(conn, "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?", [table, column]);
const hasTable = (conn: Conn, table: string) =>
  has(conn, "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [table]);

const TABLE_COLUMNS: [string, string][] = [
  ["section_id", "VARCHAR(64) NULL"],
  ["shape", "VARCHAR(8) NOT NULL DEFAULT 'square'"],
  ["pos_x", "DOUBLE NULL"], // x/y are the table's centre
  ["pos_y", "DOUBLE NULL"],
  ["width", "DOUBLE NOT NULL DEFAULT 90"],
  ["height", "DOUBLE NOT NULL DEFAULT 90"],
  ["rotation", "DOUBLE NOT NULL DEFAULT 0"],
  ["chairs", "TEXT NULL"],
  ["locked", "TINYINT(1) NOT NULL DEFAULT 0"],
  ["reserved", "TINYINT(1) NOT NULL DEFAULT 0"],
  ["disabled", "TINYINT(1) NOT NULL DEFAULT 0"],
  ["z_index", "INT NOT NULL DEFAULT 0"],
];

/** True when every floor-plan table and column exists. */
export async function floorSchemaReady(conn: Conn) {
  for (const t of ["floor_sections", "floor_objects", "floor_plan_versions"]) if (!(await hasTable(conn, t))) return false;
  for (const [c] of TABLE_COLUMNS) if (!(await hasColumn(conn, "cafe_tables", c))) return false;
  return hasColumn(conn, "menu_items", "image");
}

/** Applies every missing change. `log` receives one line per change made. */
export async function migrate(conn: Conn, log: (s: string) => void = () => {}) {
  if (!(await hasColumn(conn, "menu_items", "image"))) {
    await conn.query("ALTER TABLE menu_items ADD COLUMN image MEDIUMTEXT NULL AFTER mods");
    log("Added menu_items.image");
  }

  if (!(await hasTable(conn, "floor_sections"))) {
    await conn.query(`CREATE TABLE floor_sections (
      id          VARCHAR(64)  NOT NULL,
      cafe_id     CHAR(36)     NOT NULL,
      name        VARCHAR(80)  NOT NULL,
      sort_order  INT          NOT NULL DEFAULT 0,
      width       INT          NOT NULL DEFAULT 1600,
      height      INT          NOT NULL DEFAULT 1000,
      floor_color VARCHAR(16)  NOT NULL DEFAULT '#f3ead9',
      created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      PRIMARY KEY (id),
      KEY idx_floor_sections_cafe_id (cafe_id),
      CONSTRAINT floor_sections_size_check CHECK (width BETWEEN 200 AND 20000 AND height BETWEEN 200 AND 20000),
      CONSTRAINT floor_sections_cafe_id_fkey FOREIGN KEY (cafe_id) REFERENCES cafes(id) ON DELETE CASCADE
    ) ENGINE=InnoDB`);
    log("Created floor_sections");
  }

  for (const [c, def] of TABLE_COLUMNS) {
    if (!(await hasColumn(conn, "cafe_tables", c))) {
      await conn.query(`ALTER TABLE cafe_tables ADD COLUMN \`${c}\` ${def}`);
      log(`Added cafe_tables.${c}`);
    }
  }
  if (!(await has(conn, "SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cafe_tables' AND CONSTRAINT_NAME = 'cafe_tables_section_id_fkey'", []))) {
    await conn.query("UPDATE cafe_tables t LEFT JOIN floor_sections s ON s.id = t.section_id SET t.section_id = NULL WHERE t.section_id IS NOT NULL AND s.id IS NULL");
    await conn.query("ALTER TABLE cafe_tables ADD CONSTRAINT cafe_tables_section_id_fkey FOREIGN KEY (section_id) REFERENCES floor_sections(id) ON DELETE SET NULL");
    log("Added cafe_tables.section_id foreign key");
  }

  if (!(await hasTable(conn, "floor_objects"))) {
    await conn.query(`CREATE TABLE floor_objects (
      id          VARCHAR(64)   NOT NULL,
      cafe_id     CHAR(36)      NOT NULL,
      section_id  VARCHAR(64)   NOT NULL,
      kind        VARCHAR(24)   NOT NULL,
      label       VARCHAR(120)  NULL,
      pos_x       DOUBLE        NOT NULL,
      pos_y       DOUBLE        NOT NULL,
      width       DOUBLE        NOT NULL,
      height      DOUBLE        NOT NULL,
      rotation    DOUBLE        NOT NULL DEFAULT 0,
      color       VARCHAR(16)   NULL,
      locked      TINYINT(1)    NOT NULL DEFAULT 0,
      z_index     INT           NOT NULL DEFAULT 0,
      props       TEXT          NULL,
      PRIMARY KEY (id),
      KEY idx_floor_objects_section (cafe_id, section_id),
      CONSTRAINT floor_objects_cafe_id_fkey FOREIGN KEY (cafe_id) REFERENCES cafes(id) ON DELETE CASCADE,
      CONSTRAINT floor_objects_section_id_fkey FOREIGN KEY (section_id) REFERENCES floor_sections(id) ON DELETE CASCADE
    ) ENGINE=InnoDB`);
    log("Created floor_objects");
  }

  if (!(await hasTable(conn, "floor_plan_versions"))) {
    await conn.query(`CREATE TABLE floor_plan_versions (
      id          CHAR(36)      NOT NULL,
      cafe_id     CHAR(36)      NOT NULL,
      section_id  VARCHAR(64)   NOT NULL,
      name        VARCHAR(120)  NOT NULL,
      snapshot    MEDIUMTEXT    NOT NULL,
      created_by  CHAR(36)      NULL,
      created_at  DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      PRIMARY KEY (id),
      KEY idx_floor_plan_versions_section (cafe_id, section_id),
      CONSTRAINT floor_plan_versions_cafe_id_fkey FOREIGN KEY (cafe_id) REFERENCES cafes(id) ON DELETE CASCADE,
      CONSTRAINT floor_plan_versions_section_id_fkey FOREIGN KEY (section_id) REFERENCES floor_sections(id) ON DELETE CASCADE
    ) ENGINE=InnoDB`);
    log("Created floor_plan_versions");
  }

  if (!(await hasTable(conn, "admin_accounts"))) {
    await conn.query(`CREATE TABLE admin_accounts (
      id             CHAR(36)      NOT NULL,
      email          VARCHAR(255)  NOT NULL,
      password_hash  VARCHAR(100)  NOT NULL,
      created_at     DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at     DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      last_login_at  DATETIME(6)   NULL,
      PRIMARY KEY (id),
      UNIQUE KEY admin_accounts_email_key (email)
    ) ENGINE=InnoDB`);
    log("Created admin_accounts");
  }

  await migrateOps(conn, log);
}

/** True when the admin login table exists (admin sign-in needs it). */
export const adminSchemaReady = (conn: Conn) => hasTable(conn, "admin_accounts");

/* ---------- v2: audit log, cash given, day closing, kept staff names ---------- */

const OPS_COLUMNS: [string, string, string][] = [
  ["payments", "tendered", "DECIMAL(12,2) NULL"],                       // cash handed over (change = tendered - amount)
  ["cafe_staff", "deleted_at", "DATETIME(6) NULL"],                    // deleted staff keep their name on old orders
];

/** True when every v2 table and column exists. */
export async function opsSchemaReady(conn: Conn) {
  for (const t of ["order_events", "day_closings"]) if (!(await hasTable(conn, t))) return false;
  for (const [t, c] of OPS_COLUMNS) if (!(await hasColumn(conn, t, c))) return false;
  return true;
}

async function migrateOps(conn: Conn, log: (s: string) => void) {
  for (const [t, c, def] of OPS_COLUMNS) {
    if (!(await hasColumn(conn, t, c))) {
      await conn.query(`ALTER TABLE \`${t}\` ADD COLUMN \`${c}\` ${def}`);
      log(`Added ${t}.${c}`);
    }
  }
  if (!(await has(conn, "SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders' AND INDEX_NAME = 'idx_orders_cafe_created'", []))) {
    await conn.query("ALTER TABLE orders ADD KEY idx_orders_cafe_created (cafe_id, created_at)");
    log("Added index orders(cafe_id, created_at)");
  }

  // Who did what to an order: removed items, discounts, moves, merges, cancellations, refunds.
  // No foreign key to orders on purpose: the history must survive a merged/deleted order.
  if (!(await hasTable(conn, "order_events"))) {
    await conn.query(`CREATE TABLE order_events (
      id          BIGINT        NOT NULL AUTO_INCREMENT,
      cafe_id     CHAR(36)      NOT NULL,
      order_id    CHAR(36)      NOT NULL,
      order_no    INT           NULL,
      type        VARCHAR(24)   NOT NULL,
      detail      TEXT          NULL,
      actor_id    CHAR(36)      NULL,
      actor_name  VARCHAR(80)   NULL,
      created_at  DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      PRIMARY KEY (id),
      KEY idx_order_events_order (cafe_id, order_id),
      KEY idx_order_events_time (cafe_id, created_at),
      CONSTRAINT order_events_cafe_id_fkey FOREIGN KEY (cafe_id) REFERENCES cafes(id) ON DELETE CASCADE
    ) ENGINE=InnoDB`);
    log("Created order_events");
  }

  // End-of-day cash count (Z report).
  if (!(await hasTable(conn, "day_closings"))) {
    await conn.query(`CREATE TABLE day_closings (
      id             CHAR(36)       NOT NULL,
      cafe_id        CHAR(36)       NOT NULL,
      business_date  DATE           NOT NULL,
      from_ts        DATETIME(6)    NOT NULL,
      to_ts          DATETIME(6)    NOT NULL,
      expected_cash  DECIMAL(12,2)  NOT NULL,
      counted_cash   DECIMAL(12,2)  NOT NULL,
      note           TEXT           NULL,
      totals         TEXT           NULL,
      closed_by      CHAR(36)       NULL,
      closed_by_name VARCHAR(80)    NULL,
      created_at     DATETIME(6)    NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      PRIMARY KEY (id),
      KEY idx_day_closings_cafe_date (cafe_id, business_date),
      CONSTRAINT day_closings_cafe_id_fkey FOREIGN KEY (cafe_id) REFERENCES cafes(id) ON DELETE CASCADE
    ) ENGINE=InnoDB`);
    log("Created day_closings");
  }

  await removeLeftovers(conn, log);
}

/** Columns and tables of features that were removed (VAT, kitchen screen, cleaning status, template todos). */
const LEFTOVER_COLUMNS: [string, string][] = [
  ["order_items", "vat_rate"],
  ["menu_items", "vat_rate"],
  ["order_items", "status"],
  ["cafe_tables", "cleaning"],
];

async function removeLeftovers(conn: Conn, log: (s: string) => void) {
  for (const [t, c] of LEFTOVER_COLUMNS) {
    if (await hasColumn(conn, t, c)) {
      await conn.query(`ALTER TABLE \`${t}\` DROP COLUMN \`${c}\``);
      log(`Removed unused column ${t}.${c}`);
    }
  }
  if (await hasTable(conn, "todos")) {
    await conn.query("DROP TABLE todos");
    log("Removed the unused todos table");
  }
}
