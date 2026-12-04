-- POS System — MySQL 8.0 schema (converted from Supabase/PostgreSQL 17).
--
-- Conversion notes
--   uuid              -> CHAR(36)        (DEFAULT (UUID()) replaces gen_random_uuid())
--   text (key/unique) -> VARCHAR(191)    (TEXT cannot be a key in MySQL)
--   text              -> TEXT
--   timestamptz       -> DATETIME(6)     stored in UTC (app connects with time_zone '+00:00');
--                                        microsecond precision preserved
--   numeric(p,s)      -> DECIMAL(p,s)
--   boolean           -> TINYINT(1)
--   bigint identity   -> BIGINT AUTO_INCREMENT
--   auth.users        -> users           (only id/email/created_at are needed)
--   partial unique index orders(cafe_id, order_no) WHERE order_no IS NOT NULL
--                     -> plain UNIQUE (MySQL UNIQUE already allows multiple NULLs)
--   RLS policies      -> enforced in server/ (every query is scoped to the session's cafe_id)
--   verify_cafe_staff_pin / check_cafe_pin_rate_limit (PL/pgSQL)
--                     -> server/auth.ts (bcrypt compare + GET_LOCK-based rate limit)
--
-- Database collation is utf8mb4_0900_bin so text comparison, UNIQUE and ORDER BY
-- stay case-sensitive exactly like PostgreSQL.

CREATE TABLE users (
  id          CHAR(36)     NOT NULL DEFAULT (UUID()),
  email       VARCHAR(255) NULL,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY users_email_key (email)
) ENGINE=InnoDB;

CREATE TABLE cafes (
  id          CHAR(36)     NOT NULL DEFAULT (UUID()),
  name        TEXT         NOT NULL,
  slug        VARCHAR(191) NOT NULL,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  active      TINYINT(1)   NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY cafes_slug_key (slug)
) ENGINE=InnoDB;

CREATE TABLE cafe_members (
  id          CHAR(36)     NOT NULL DEFAULT (UUID()),
  cafe_id     CHAR(36)     NOT NULL,
  user_id     CHAR(36)     NOT NULL,
  role        VARCHAR(16)  NOT NULL,
  active      TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY cafe_members_cafe_id_user_id_key (cafe_id, user_id),
  KEY idx_cafe_members_user_id (user_id),
  CONSTRAINT cafe_members_role_check CHECK (role IN ('owner','manager','waiter')),
  CONSTRAINT cafe_members_cafe_id_fkey FOREIGN KEY (cafe_id) REFERENCES cafes(id) ON DELETE CASCADE,
  CONSTRAINT cafe_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE cafe_pin_attempts (
  id            BIGINT       NOT NULL AUTO_INCREMENT,
  attempt_key   VARCHAR(191) NOT NULL,
  attempted_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_cafe_pin_attempts_key_time (attempt_key, attempted_at)
) ENGINE=InnoDB;

CREATE TABLE cafe_staff (
  id            CHAR(36)     NOT NULL DEFAULT (UUID()),
  cafe_id       CHAR(36)     NOT NULL,
  auth_user_id  CHAR(36)     NOT NULL,
  name          TEXT         NOT NULL,
  role          VARCHAR(16)  NOT NULL,
  pin_hash      TEXT         NOT NULL,
  pin_enc       TEXT         NULL,      -- AES-256-GCM copy of the PIN so the admin panel can show it (see server/admin.ts)
  active        TINYINT(1)   NOT NULL DEFAULT 1,
  created_at    DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  deleted_at    DATETIME(6)  NULL,      -- deleted staff who took orders: kept (name only) for the order history
  PRIMARY KEY (id),
  UNIQUE KEY cafe_staff_cafe_id_auth_user_id_key (cafe_id, auth_user_id),
  KEY idx_cafe_staff_auth_user_id (auth_user_id),
  KEY idx_cafe_staff_cafe_id (cafe_id),
  CONSTRAINT cafe_staff_role_check CHECK (role IN ('owner','manager','waiter')),
  CONSTRAINT cafe_staff_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT cafe_staff_cafe_id_fkey FOREIGN KEY (cafe_id) REFERENCES cafes(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Floor plan sections (rooms). Each has its own layout; see server/floor.ts.
CREATE TABLE floor_sections (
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
) ENGINE=InnoDB;

-- pos_x/pos_y are the table centre on its section; chairs is JSON ({around} or {top,right,bottom,left}), NULL = automatic.
CREATE TABLE cafe_tables (
  id          VARCHAR(191) NOT NULL,
  name        TEXT         NOT NULL,
  seats       INT          NOT NULL DEFAULT 4,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  cafe_id     CHAR(36)     NULL,
  section_id  VARCHAR(64)  NULL,
  shape       VARCHAR(8)   NOT NULL DEFAULT 'square',
  pos_x       DOUBLE       NULL,
  pos_y       DOUBLE       NULL,
  width       DOUBLE       NOT NULL DEFAULT 90,
  height      DOUBLE       NOT NULL DEFAULT 90,
  rotation    DOUBLE       NOT NULL DEFAULT 0,
  chairs      TEXT         NULL,
  locked      TINYINT(1)   NOT NULL DEFAULT 0,
  reserved    TINYINT(1)   NOT NULL DEFAULT 0,
  disabled    TINYINT(1)   NOT NULL DEFAULT 0,
  z_index     INT          NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_cafe_tables_cafe_id (cafe_id),
  CONSTRAINT cafe_tables_seats_check CHECK (seats >= 1),
  CONSTRAINT cafe_tables_cafe_id_fkey FOREIGN KEY (cafe_id) REFERENCES cafes(id),
  CONSTRAINT cafe_tables_section_id_fkey FOREIGN KEY (section_id) REFERENCES floor_sections(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- Everything on the plan that is not a table (walls, doors, bar, plants…). x/y are the centre.
CREATE TABLE floor_objects (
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
) ENGINE=InnoDB;

-- Named snapshots of a section layout (JSON) that the owner can restore.
CREATE TABLE floor_plan_versions (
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
) ENGINE=InnoDB;

CREATE TABLE menu_categories (
  id          VARCHAR(191) NOT NULL,
  name        VARCHAR(191) NOT NULL,
  sort_order  INT          NOT NULL DEFAULT 0,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  cafe_id     CHAR(36)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY menu_categories_name_key (name),
  KEY idx_menu_categories_cafe_id (cafe_id),
  CONSTRAINT menu_categories_cafe_id_fkey FOREIGN KEY (cafe_id) REFERENCES cafes(id)
) ENGINE=InnoDB;

CREATE TABLE menu_items (
  id          VARCHAR(191)  NOT NULL,
  name        TEXT          NOT NULL,
  price       DECIMAL(10,2) NOT NULL DEFAULT 0,
  category    TEXT          NOT NULL,
  sold_out    TINYINT(1)    NOT NULL DEFAULT 0,
  mods        TEXT          NOT NULL DEFAULT (''),
  image       MEDIUMTEXT    NULL,
  created_at  DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  cafe_id     CHAR(36)      NULL,
  PRIMARY KEY (id),
  KEY idx_menu_items_cafe_id (cafe_id),
  CONSTRAINT menu_items_price_check CHECK (price >= 0),
  CONSTRAINT menu_items_cafe_id_fkey FOREIGN KEY (cafe_id) REFERENCES cafes(id)
) ENGINE=InnoDB;

CREATE TABLE orders (
  id              CHAR(36)      NOT NULL DEFAULT (UUID()),
  cafe_id         CHAR(36)      NOT NULL,
  table_id        VARCHAR(191)  NULL,
  order_type      VARCHAR(16)   NOT NULL DEFAULT 'dine-in',
  status          VARCHAR(16)   NOT NULL DEFAULT 'open',
  subtotal        DECIMAL(12,2) NOT NULL DEFAULT 0,
  discount_type   VARCHAR(8)    NULL,
  discount_value  DECIMAL(12,2) NOT NULL DEFAULT 0,
  total           DECIMAL(12,2) NOT NULL DEFAULT 0,
  notes           TEXT          NULL,
  created_by      CHAR(36)      NULL,
  created_at      DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at      DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  order_no        INT           NULL,
  paid_at         DATETIME(6)   NULL,
  bill_requested  TINYINT(1)    NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY orders_cafe_order_no_unique (cafe_id, order_no),
  KEY idx_orders_cafe_id (cafe_id),
  KEY idx_orders_cafe_status (cafe_id, status),
  KEY idx_orders_cafe_created (cafe_id, created_at),
  CONSTRAINT orders_discount_type_check CHECK (discount_type IS NULL OR discount_type IN ('pct','amt')),
  CONSTRAINT orders_order_type_check CHECK (order_type IN ('dine-in','takeaway','qr')),
  CONSTRAINT orders_status_check CHECK (status IN ('open','paid','cancelled')),
  CONSTRAINT orders_cafe_id_fkey FOREIGN KEY (cafe_id) REFERENCES cafes(id) ON DELETE CASCADE,
  CONSTRAINT orders_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE order_items (
  id            CHAR(36)      NOT NULL DEFAULT (UUID()),
  cafe_id       CHAR(36)      NOT NULL,
  order_id      CHAR(36)      NOT NULL,
  product_id    VARCHAR(191)  NULL,
  product_name  TEXT          NOT NULL,
  quantity      INT           NOT NULL DEFAULT 1,
  unit_price    DECIMAL(12,2) NOT NULL DEFAULT 0,
  modifiers     TEXT          NULL,
  line_total    DECIMAL(12,2) NOT NULL DEFAULT 0,
  created_at    DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  note          TEXT          NULL,
  is_paid       TINYINT(1)    NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_order_items_cafe_id (cafe_id),
  KEY idx_order_items_order_id (order_id),
  CONSTRAINT order_items_quantity_check CHECK (quantity > 0),
  CONSTRAINT order_items_cafe_id_fkey FOREIGN KEY (cafe_id) REFERENCES cafes(id) ON DELETE CASCADE,
  CONSTRAINT order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE payments (
  id              CHAR(36)      NOT NULL DEFAULT (UUID()),
  cafe_id         CHAR(36)      NOT NULL,
  order_id        CHAR(36)      NOT NULL,
  payment_method  VARCHAR(8)    NOT NULL,
  amount          DECIMAL(12,2) NOT NULL,
  status          VARCHAR(16)   NOT NULL DEFAULT 'completed',
  created_by      CHAR(36)      NULL,
  created_at      DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  reason          TEXT          NULL,
  tendered        DECIMAL(12,2) NULL,      -- cash handed over (change = tendered - amount)
  PRIMARY KEY (id),
  KEY idx_payments_cafe_id (cafe_id),
  KEY idx_payments_order_id (order_id),
  CONSTRAINT payments_amount_check CHECK (amount > 0),
  CONSTRAINT payments_payment_method_check CHECK (payment_method IN ('cash','card')),
  CONSTRAINT payments_status_check CHECK (status IN ('pending','completed','refunded')),
  CONSTRAINT payments_cafe_id_fkey FOREIGN KEY (cafe_id) REFERENCES cafes(id) ON DELETE CASCADE,
  CONSTRAINT payments_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT payments_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB;

-- Admin panel accounts (email + bcrypt password hash). Managed with `npm run admin:account`.
CREATE TABLE admin_accounts (
  id             CHAR(36)      NOT NULL,
  email          VARCHAR(255)  NOT NULL,
  password_hash  VARCHAR(100)  NOT NULL,
  created_at     DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at     DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  last_login_at  DATETIME(6)   NULL,
  PRIMARY KEY (id),
  UNIQUE KEY admin_accounts_email_key (email)
) ENGINE=InnoDB;

-- Order history (audit log): removed items, discounts, moves, merges, cancellations, refunds, and who did them.
-- No foreign key to orders on purpose: the history must survive a merged/deleted order.
CREATE TABLE order_events (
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
) ENGINE=InnoDB;

-- End-of-day cash count (Z report).
CREATE TABLE day_closings (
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
) ENGINE=InnoDB;
