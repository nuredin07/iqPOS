
import { useSyncExternalStore } from "react";
import { api, ApiError, setUnauthorizedHandler } from "./utils/api";
import { getConnection } from "./connection";

export type Role = "owner" | "manager" | "waiter";
export type Staff = {
  id: string;
  name: string;
  role: Role;
  pinHash: string;
  active: boolean;
  /** Deleted, kept only so old orders still show who took them. */
  deleted?: boolean;
};
export type Choice = { group: string; name: string; price: number };
export type Product = {
  id: string;
  name: string;
  price: number;
  category: string;
  soldOut: boolean;
  mods: string;
  /** Photo as a data URL or http(s) link; empty when none. */
  image?: string;
};
export type Item = {
  id: string;
  name: string;
  price: number;
  qty: number;
  note: string;
  mods: string[];
  paid: boolean;
  /** Menu product this was sold as (kept even if the product is renamed later). */
  productId?: string | null;
  /** When the item was added to the order. */
  at?: number;
};
export type Payment = {
  id: string;
  method: "cash" | "card";
  amount: number;
  at: number;
  by: string;
  refund?: boolean;
  reason?: string;
  /** Cash handed over by the guest (change = tendered - amount). */
  tendered?: number;
};
export type Discount = { type: "pct" | "amt"; value: number };
export type Order = {
  id: string;
  no: number;
  tableId: string | null;
  type: "dine-in" | "takeaway" | "qr";
  items: Item[];
  status: "open" | "paid" | "cancelled";
  payments: Payment[];
  createdAt: number;
  paidAt?: number;
  billRequested?: boolean;
  discount?: Discount;
  by: string;
};
export type TableShape = "round" | "square" | "rect";
/** Chair arrangement: `around` for round tables, a count per side otherwise. Absent = automatic from seats. */
export type Chairs = { around?: number; top?: number; right?: number; bottom?: number; left?: number };
export type Table = {
  id: string;
  name: string;
  seats: number;
  /** Set by staff when a booking is held for this table. */
  reserved?: boolean;
  /** Owner switched the table off (not bookable or orderable). */
  disabled?: boolean;
  /* Floor plan geometry (see server/floor.ts). x/y are the centre; undefined x = not placed yet. */
  sectionId?: string | null;
  shape?: TableShape;
  x?: number | null;
  y?: number | null;
  w?: number;
  h?: number;
  rotation?: number;
  chairs?: Chairs | null;
  locked?: boolean;
  z?: number;
};
export type Line = {
  p: Product;
  qty: number;
  note: string;
  picks: Choice[];
};
export type Group = {
  name: string;
  required: boolean;
  multi: boolean;
  opts: { name: string; price: number }[];
};

type State = {
  products: Product[];
  tables: Table[];
  orders: Order[];
  staff: Staff[];
  nextNo: number;
};

export const CAFE_NAME = "My Café";
const CAFE_NAME_KEY = "cafe-name";
/** The signed-in café's real name (from the server), for receipts. */
export const cafeName = () => localStorage.getItem(CAFE_NAME_KEY) || CAFE_NAME;
const rememberCafeName = (n: unknown) => { if (typeof n === "string" && n.trim()) localStorage.setItem(CAFE_NAME_KEY, n.trim()); };
export const uid = () => crypto.randomUUID();
export const money = (n: number) => `${n.toLocaleString("en-US")} ден`;


/* ---------- Menu options ---------- */

export function groupsOf(p: Product): Group[] {
  return (p.mods || "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [head, rest = ""] = l.split(":");

      return {
        name: head.replace(/[*+]/g, "").trim(),
        required: head.includes("*"),
        multi: head.includes("+"),
        opts: rest
          .split(",")
          .map((o) => o.trim())
          .filter(Boolean)
          .map((o) => {
            const m = o.match(/^(.*?)\s+(-?\d+)$/);
            return m
              ? { name: m[1], price: +m[2] }
              : { name: o, price: 0 };
          }),
      };
    })
    .filter((g) => g.name && g.opts.length);
}

/* ---------- Money maths ---------- */

export const unit = (l: Line) =>
  l.p.price + l.picks.reduce((a, x) => a + x.price, 0);

export const lineTotal = (l: Line) => unit(l) * l.qty;

export const subtotal = (o: Order) =>
  o.items.reduce((a, i) => a + i.price * i.qty, 0);

export const discountOf = (o: Order) => {
  const d = o.discount;
  if (!d) return 0;

  const sub = subtotal(o);

  return Math.min(
    sub,
    d.type === "pct" ? Math.round((sub * d.value) / 100) : d.value
  );
};

export const total = (o: Order) => subtotal(o) - discountOf(o);

// Refunds are negative payments.
export const paid = (o: Order) =>
  o.payments.reduce((a, p) => a + p.amount, 0);

export const balance = (o: Order) => total(o) - paid(o);

export function shareOf(o: Order, ids: string[]) {
  const sub = subtotal(o);
  if (!sub) return 0;

  const rest = o.items.filter((i) => !i.paid);
  const chosen = rest.filter((i) => ids.includes(i.id));

  if (!chosen.length) return 0;
  if (chosen.length === rest.length) return balance(o);

  return Math.min(
    balance(o),
    Math.round(
      (chosen.reduce((a, i) => a + i.price * i.qty, 0) * total(o)) / sub
    )
  );
}

/* ---------- Seed data ---------- */

const P = (
  name: string,
  price: number,
  category: string,
  mods = ""
): Product => ({
  id: uid(),
  name,
  price,
  category,
  soldOut: false,
  mods,
});

const seed: State = { nextNo: 1, orders: [], staff: [], tables: [], products: [] };

/* ---------- Local store ---------- */

const KEY = "cafe-pos-v2";
const SK = "cafe-session";

function load(): State {
  try {
    const s = localStorage.getItem(KEY);
    if (s) return JSON.parse(s) as State;
  } catch {
    // Ignore invalid local storage data.
  }

  return seed;
}

let state: State = load();
// Migrate payments created by older versions of the local POS store.
state = {
  ...state,
  orders: (state.orders ?? []).map((order) => ({
    ...order,
    payments: (order.payments ?? []).map((payment) => ({
      ...payment,
      id: payment.id || uid(),
    })),
  })),
};
let sid: string | null = null;
let authenticatedStaff: Staff | undefined;
let authReady = false;
let currentCafeId: string | null = null;

// These values only restore the UI after refresh. The server session cookie and
// the API's per-café checks remain the actual security boundary.
try {
  const savedStaff = sessionStorage.getItem("cafe-auth-staff");
  if (savedStaff) authenticatedStaff = JSON.parse(savedStaff) as Staff;
  currentCafeId = sessionStorage.getItem("cafe-auth-cafe-id");
  sid = sessionStorage.getItem(SK);
} catch {
  sessionStorage.removeItem("cafe-auth-staff");
  sessionStorage.removeItem("cafe-auth-cafe-id");
  sessionStorage.removeItem(SK);
  authenticatedStaff = undefined;
  currentCafeId = null;
  sid = null;
}

const subs = new Set<() => void>();

const sub = (cb: () => void) => {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
};

const notify = () => subs.forEach((f) => f());

/* ---------- Server (MySQL) product sync ---------- */

type MenuItemRow = { id: string; name: string; price: string | number; category: string; sold_out: boolean; mods: string | null; image?: string | null };
type TableRow = {
  id: string; name: string; seats: number;
  // Present once the floor-plan migration has run.
  reserved?: boolean; disabled?: boolean; section_id?: string | null; shape?: TableShape;
  pos_x?: number | null; pos_y?: number | null; width?: number; height?: number; rotation?: number;
  chairs?: string | null; locked?: boolean; z_index?: number;
};

const parseChairs = (s: string | null | undefined): Chairs | null => {
  if (!s) return null;
  try { return JSON.parse(s) as Chairs; } catch { return null; }
};

export const tableFromRow = (t: TableRow): Table => ({
  id: t.id,
  name: t.name,
  seats: Number(t.seats),
  reserved: !!t.reserved,
  disabled: !!t.disabled,
  sectionId: t.section_id ?? null,
  shape: t.shape ?? "square",
  x: t.pos_x == null ? null : Number(t.pos_x),
  y: t.pos_y == null ? null : Number(t.pos_y),
  w: t.width == null ? undefined : Number(t.width),
  h: t.height == null ? undefined : Number(t.height),
  rotation: Number(t.rotation ?? 0),
  chairs: parseChairs(t.chairs),
  locked: !!t.locked,
  z: Number(t.z_index ?? 0),
});

const productToRow = (p: Product) => ({
  id: p.id,
  name: p.name,
  price: p.price,
  category: p.category,
  sold_out: p.soldOut,
  mods: p.mods,
  image: p.image || null,
});

const tableToRow = (t: Table) => ({
  id: t.id,
  name: t.name,
  seats: t.seats,
  reserved: !!t.reserved,
});

async function saveCategories(products: Product[]) {
  // Keep the category table populated too.
  const categories = [...new Set(products.map((p) => p.category.trim()).filter(Boolean))];
  if (categories.length > 0) {
    await api("/menu-categories", { method: "PUT", body: categories.map((name) => ({ name })) });
  }
}

/**
 * Loads the menu. `poll` = an automatic refresh: the server is the truth (an empty menu stays empty)
 * and the result is dropped if this device changed something meanwhile (`since`).
 * Returns true when the server's menu was applied.
 */
async function syncProductsWithServer(opts: { since?: number; poll?: boolean } = {}): Promise<boolean> {
  if (!currentCafeId) return false;

  let data: MenuItemRow[];
  try {
    data = await api<MenuItemRow[]>("/menu-items");
  } catch (error) {
    console.error("Could not load menu products:", error);
    return false;
  }
  if (opts.since !== undefined && opts.since !== commits) return false;

  if (data.length > 0 || opts.poll) {
    const pend = new Set(outbox.products), gone = new Set(outbox.deletedProducts);
    const fromServer = data.filter((p) => !pend.has(p.id) && !gone.has(p.id));
    state = {
      ...state,
      products: [...fromServer.map((p) => ({
        id: p.id,
        name: p.name,
        price: Number(p.price),
        category: p.category,
        soldOut: !!p.sold_out,
        mods: p.mods ?? "",
        image: p.image ?? "",
      })), ...state.products.filter((p) => pend.has(p.id))],
    };
    localStorage.setItem(KEY, JSON.stringify(state));
    notify();
    return true;
  }

  // First load into an empty database: upload the current local products.
  if (state.products.length > 0) {
    try {
      await api("/menu-items", { method: "PUT", body: state.products.map(productToRow) });
      await saveCategories(state.products).catch((e) => console.error("Initial category upload failed:", e));
    } catch (error) {
      console.error("Initial product upload failed:", error);
    }
  }
  return false;
}

/** Fingerprint of the menu last loaded from the server; the full menu is re-downloaded only when it changes. */
let menuVersion: string | null = null;

async function refreshMenuIfChanged(since: number) {
  if (!currentCafeId) return;
  let version: string;
  try {
    version = (await api<{ version: string }>("/menu-items/version")).version;
  } catch {
    return; // try again on the next refresh
  }
  if (version === menuVersion) return;
  if (await syncProductsWithServer({ since, poll: true })) menuVersion = version;
}

/* ---------- Server (MySQL) table sync ---------- */

async function syncTablesWithServer(since?: number) {
  if (!currentCafeId) return;

  let data: TableRow[];
  try {
    data = await api<TableRow[]>("/tables");
  } catch (error) {
    console.error("Could not load cafe tables:", error);
    return;
  }

  // The database is the source of truth: an empty list means the owner removed every table
  // in the floor plan designer, so local (seed) tables are not re-uploaded.
  if (since !== undefined && since !== commits) return; // changed locally meanwhile; the next refresh catches up
  const pend = new Set(outbox.tables);
  state = { ...state, tables: [...data.filter((t) => !pend.has(t.id)).map(tableFromRow), ...state.tables.filter((t) => pend.has(t.id))] };
  localStorage.setItem(KEY, JSON.stringify(state));
  notify();
}

/** Sends this device's pending changes, then re-reads tables, orders, staff and (if changed) the menu from MySQL. */
export async function refreshLive() {
  await flushOutbox().catch(() => undefined);
  const since = commits;
  await Promise.all([syncTablesWithServer(since), syncOrdersWithServer(since), syncStaffWithServer(since), refreshMenuIfChanged(since)]);
}

/** Re-reads only the tables (e.g. after the floor plan was saved). */
export const reloadTables = () => syncTablesWithServer();


/* ---------- Server (MySQL) order and payment sync ---------- */


function orderToRow(o: Order) {
  return {
    id: o.id,
    table_id: o.tableId,
    order_type: o.type,
    status: o.status,
    subtotal: subtotal(o),
    discount_type: o.discount?.type ?? null,
    discount_value: o.discount?.value ?? 0,
    total: total(o),
    notes: null,
    created_by: o.by === "qr" ? null : o.by,
    created_at: new Date(o.createdAt).toISOString(),
    order_no: o.no,
    paid_at: o.paidAt ? new Date(o.paidAt).toISOString() : null,
    bill_requested: !!o.billRequested,
  };
}

function itemToRow(item: Item, order: Order) {
  return {
    id: item.id,
    product_id: item.productId ?? null,
    product_name: item.name,
    quantity: item.qty,
    unit_price: item.price,
    modifiers: item.mods.join(", "),
    line_total: item.price * item.qty,
    created_at: new Date(item.at ?? order.createdAt).toISOString(),
    note: item.note || null,
    is_paid: !!item.paid,
  };
}

function paymentToRow(payment: Payment) {
  return {
    id: payment.id,
    payment_method: payment.method,
    amount: Math.abs(payment.amount),
    status: payment.refund || payment.amount < 0 ? "refunded" : "completed",
    created_by: payment.by === "qr" ? null : payment.by,
    created_at: new Date(payment.at).toISOString(),
    reason: payment.reason ?? null,
    tendered: payment.tendered ?? null,
  };
}

/* ---------- Outbox: changes waiting to be saved ----------
 * Every change is first written here (and to localStorage), then sent. If the server can't be reached it stays
 * here and is sent again on the next refresh, after a reload, or when the network comes back: nothing is lost.
 * A change the server refuses (e.g. not allowed for this role) is dropped, shown to the user, and the screen
 * is refreshed from the database.
 */
type Outbox = {
  cafeId: string | null;
  orders: Record<string, { removedItems: string[]; removedPayments: string[] }>;
  deletedOrders: string[];
  tables: string[];
  products: string[];
  deletedProducts: string[];
};
const OUTBOX_KEY = "cafe-outbox";
const emptyOutbox = (): Outbox => ({ cafeId: currentCafeId, orders: {}, deletedOrders: [], tables: [], products: [], deletedProducts: [] });
function loadOutbox(): Outbox {
  try {
    const o = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "null");
    if (o && typeof o === "object") return { ...emptyOutbox(), ...o };
  } catch {
    // ignore a damaged outbox
  }
  return emptyOutbox();
}
let outbox: Outbox = loadOutbox();
const saveOutbox = () => localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox));
const uniq = (a: string[]) => [...new Set(a)];

export type SyncStatus = { pending: number; failing: boolean; error: string; refused: string };
let syncStatus: SyncStatus = { pending: 0, failing: false, error: "", refused: "" };
const pendingCount = () =>
  Object.keys(outbox.orders).length + outbox.deletedOrders.length + outbox.tables.length + outbox.products.length + outbox.deletedProducts.length;
function setSync(patch: Partial<SyncStatus>) {
  syncStatus = { ...syncStatus, pending: pendingCount(), ...patch };
  notify();
}
/** Saving state for the status line: how many changes are waiting, and why if the server can't be reached. */
export const useSyncStatus = () => useSyncExternalStore(sub, () => syncStatus);
export const dismissRefused = () => setSync({ refused: "" });

function queueOrder(id: string, removedItems: string[], removedPayments: string[]) {
  const e = outbox.orders[id] ?? { removedItems: [], removedPayments: [] };
  // Always a new object: a save that is running for the old one won't clear this newer change.
  outbox.orders[id] = { removedItems: uniq([...e.removedItems, ...removedItems]), removedPayments: uniq([...e.removedPayments, ...removedPayments]) };
}

let flushing: Promise<void> | null = null;
let retryTimer = 0;
export function flushOutbox(): Promise<void> {
  if (!flushing) flushing = runFlush().finally(() => { flushing = null; });
  return flushing;
}

async function runFlush() {
  if (!currentCafeId || !authenticatedStaff) return;
  if (outbox.cafeId && outbox.cafeId !== currentCafeId) { outbox = emptyOutbox(); saveOutbox(); }
  outbox.cafeId = currentCafeId;
  if (!pendingCount()) { if (syncStatus.failing || syncStatus.pending) setSync({ failing: false, error: "" }); return; }
  const refused: string[] = [];
  /** true = done (saved, or refused for good); throws when it should be tried again later. */
  const send = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status)) {
        refused.push(`${label}: ${e.message}`);
        return;
      }
      throw e;
    }
  };
  const enc = encodeURIComponent;
  try {
    for (const id of [...outbox.tables]) {
      const t = state.tables.find((x) => x.id === id);
      if (t) await send(`Table ${t.name}`, () => api("/tables", { method: "PUT", body: [tableToRow(t)] }));
      outbox.tables = outbox.tables.filter((x) => x !== id); saveOutbox();
    }
    if (outbox.products.length) {
      const ids = [...outbox.products];
      const list = state.products.filter((x) => ids.includes(x.id));
      if (list.length) {
        await send("Menu", () => api("/menu-items", { method: "PUT", body: list.map(productToRow) }));
        await saveCategories(list).catch(() => undefined);
      }
      outbox.products = outbox.products.filter((x) => !ids.includes(x)); saveOutbox();
    }
    for (const id of [...outbox.deletedProducts]) {
      await send("Menu", () => api(`/menu-items/${enc(id)}`, { method: "DELETE" }));
      outbox.deletedProducts = outbox.deletedProducts.filter((x) => x !== id); saveOutbox();
    }
    // Saves before deletes: when two bills are merged, the kept order takes over items and payments first.
    for (const id of Object.keys(outbox.orders)) {
      const entry = outbox.orders[id];
      const o = state.orders.find((x) => x.id === id);
      if (o) {
        await send(`Order #${o.no}`, () => api(`/orders/${enc(id)}`, {
          method: "PUT",
          body: {
            order: orderToRow(o),
            items: o.items.map((item) => itemToRow(item, o)),
            payments: o.payments.map(paymentToRow),
            removed_items: entry.removedItems,
            removed_payments: entry.removedPayments,
          },
        }));
      }
      if (outbox.orders[id] === entry) delete outbox.orders[id];
      saveOutbox();
    }
    for (const id of [...outbox.deletedOrders]) {
      await send("Order", () => api(`/orders/${enc(id)}`, { method: "DELETE" }));
      outbox.deletedOrders = outbox.deletedOrders.filter((x) => x !== id); saveOutbox();
    }
    setSync({ failing: false, error: "", ...(refused.length ? { refused: refused.join(" · ") } : {}) });
    // Something was refused: show the database's version again.
    if (refused.length) void Promise.all([syncOrdersWithServer(), syncTablesWithServer(), syncProductsWithServer({ poll: true })]);
  } catch (e) {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    setSync({ failing: true, error: offline ? "No internet connection" : e instanceof ApiError ? e.message : "Can't reach the server" });
    if (!retryTimer) retryTimer = window.setTimeout(() => { retryTimer = 0; void flushOutbox(); }, 5000);
  }
}
window.addEventListener("online", () => { void flushOutbox(); });

type OrderRow = {
  id: string; table_id: string | null; order_type: Order["type"]; status: Order["status"];
  discount_type: Discount["type"] | null; discount_value: string | number; created_by: string | null;
  created_at: string; order_no: number | null; paid_at: string | null; bill_requested: boolean;
};
type ItemRow = {
  id: string; order_id: string; product_name: string; quantity: number; unit_price: string | number;
  modifiers: string | null; note: string | null; is_paid: boolean;
  product_id?: string | null; created_at?: string;
};
type PaymentRow = {
  id: string; order_id: string; payment_method: Payment["method"]; amount: string | number; status: string;
  created_by: string | null; created_at: string; reason: string | null; tendered?: string | number | null;
};
type OrdersPayload = { orders: OrderRow[]; items: ItemRow[]; payments: PaymentRow[] };

/** Server rows -> orders (shared by the live refresh and the Orders page history). */
function toOrders({ orders: orderRows, items: itemRows, payments: paymentRows }: OrdersPayload): Order[] {
  return orderRows.map((row) => {
    const items: Item[] = itemRows.filter((item) => item.order_id === row.id).map((item) => ({
      id: item.id,
      name: item.product_name,
      price: Number(item.unit_price),
      qty: Number(item.quantity),
      note: item.note ?? "",
      mods: item.modifiers ? String(item.modifiers).split(", ").filter(Boolean) : [],
      paid: !!item.is_paid,
      productId: item.product_id ?? null,
      at: item.created_at ? new Date(item.created_at).getTime() : undefined,
    }));
    const payments: Payment[] = paymentRows.filter((payment) => payment.order_id === row.id).map((payment) => {
      const refunded = payment.status === "refunded";
      return {
        id: payment.id,
        method: payment.payment_method,
        amount: refunded ? -Number(payment.amount) : Number(payment.amount),
        at: new Date(payment.created_at).getTime(),
        by: payment.created_by ?? "qr",
        refund: refunded,
        reason: payment.reason ?? undefined,
        tendered: payment.tendered == null ? undefined : Number(payment.tendered),
      };
    });
    return {
      id: row.id,
      no: Number(row.order_no ?? 0),
      tableId: row.table_id,
      type: row.order_type,
      items,
      status: row.status,
      payments,
      createdAt: new Date(row.created_at).getTime(),
      paidAt: row.paid_at ? new Date(row.paid_at).getTime() : undefined,
      billRequested: !!row.bill_requested,
      discount: row.discount_type ? { type: row.discount_type, value: Number(row.discount_value) } : undefined,
      by: row.created_by ?? "qr",
    };
  });
}

/** Orders created or paid in [from, to) — for the Orders page history (not kept in the live store). */
export async function loadOrderHistory(from: Date, to: Date): Promise<Order[]> {
  const q = `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;
  return toOrders(await api<OrdersPayload>(`/orders?${q}`));
}

export type OrderEvent = { id: number; type: string; detail: unknown; actor_name: string | null; created_at: string };
/** Who did what to an order (managers/owners). */
export const loadOrderEvents = (orderId: string) => api<OrderEvent[]>(`/orders/${encodeURIComponent(orderId)}/events`);

/** Loads the live orders (open + last few days); changes still waiting in the outbox keep their local version. */
async function syncOrdersWithServer(since?: number) {
  if (!currentCafeId) return;
  let data: OrdersPayload;
  try {
    data = await api<OrdersPayload>("/orders?scope=live");
  } catch (error) {
    console.error("Could not load cafe orders:", error);
    return;
  }
  if (since !== undefined && since !== commits) return; // changed locally meanwhile; the next refresh catches up
  const pend = new Set(Object.keys(outbox.orders)), gone = new Set(outbox.deletedOrders);
  const orders = [
    ...toOrders(data).filter((o) => !pend.has(o.id) && !gone.has(o.id)),
    ...state.orders.filter((o) => pend.has(o.id)),
  ].sort((a, b) => a.createdAt - b.createdAt);
  state = { ...state, orders, nextNo: Math.max(0, ...orders.map((order) => order.no)) + 1 };
  localStorage.setItem(KEY, JSON.stringify(state));
  notify();
}

/* ---------- Commit changes ---------- */

/** Counts local changes so a refresh that started before one does not overwrite it. */
let commits = 0;

function commit(fn: (s: State) => State) {
  commits++;
  const previous = state;
  const next = fn(state);

  state = next;
  localStorage.setItem(KEY, JSON.stringify(state));
  notify();

  if (previous.tables !== next.tables) {
    for (const t of next.tables) {
      const old = previous.tables.find((x) => x.id === t.id);
      if (!old || old.name !== t.name || old.seats !== t.seats || !!old.reserved !== !!t.reserved) {
        outbox.tables = uniq([...outbox.tables, t.id]);
      }
    }
  }

  if (previous.products !== next.products) {
    for (const p of next.products) {
      const old = previous.products.find((x) => x.id === p.id);
      if (!old || JSON.stringify(old) !== JSON.stringify(p)) outbox.products = uniq([...outbox.products, p.id]);
    }
    for (const p of previous.products) {
      if (!next.products.some((x) => x.id === p.id)) {
        outbox.deletedProducts = uniq([...outbox.deletedProducts, p.id]);
        outbox.products = outbox.products.filter((x) => x !== p.id);
      }
    }
  }

  if (previous.orders !== next.orders) {
    const gone = <T extends { id: string }>(before: T[] = [], after: T[]) => before.filter((x) => !after.some((y) => y.id === x.id)).map((x) => x.id);
    for (const old of previous.orders) {
      if (!next.orders.some((o) => o.id === old.id)) {
        outbox.deletedOrders = uniq([...outbox.deletedOrders, old.id]);
        delete outbox.orders[old.id];
      }
    }
    for (const o of next.orders) {
      const old = previous.orders.find((x) => x.id === o.id);
      if (!old || JSON.stringify(old) !== JSON.stringify(o)) queueOrder(o.id, gone(old?.items, o.items), gone(old?.payments, o.payments));
    }
  }

  if (currentCafeId) {
    saveOutbox();
    setSync({});
    void flushOutbox();
  }
}

window.addEventListener("storage", (e) => {
  if (e.key === KEY) {
    state = load();
    notify();
  }
});

export const useStore = () => useSyncExternalStore(sub, () => state);

export const useMe = () => {
  useStore();
  useSyncExternalStore(sub, () => authenticatedStaff);
  useSyncExternalStore(sub, () => authReady);
  return authReady ? authenticatedStaff : undefined;
};

const me = () => (authReady ? authenticatedStaff : undefined);
const allow = (...r: Role[]) => {
  const u = me();
  return !!u && u.active && r.includes(u.role);
};

/* ---------- Server-verified PIN login ---------- */

let lastLoginError = "";
/** Why the last login failed, as told by the server ("Wrong PIN", "Too many wrong attempts…"), or "". */
export const loginError = () => lastLoginError;

export async function login(pin: string): Promise<boolean> {
  lastLoginError = "";
  if (!/^[0-9]{4}$/.test(pin)) return false;

  // Get the Business Code saved on this device.
  const connection = getConnection();
  const businessCode = connection?.businessCode;

  if (!businessCode) {
    console.error("No Business Code has been configured.");
    return false;
  }

  // Ask the POS server to verify the café and staff PIN. On success it sets
  // an httpOnly session cookie (this replaces the Supabase Auth session).
  type LoginResponse = { userId?: string; cafeId?: string; cafeName?: string | null; staffName?: string; role?: string };
  let data: LoginResponse;
  try {
    data = await api<LoginResponse>("/auth/pin", {
      method: "POST",
      body: { cafeSlug: businessCode, pin },
    });
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 429)) lastLoginError = error.message;
    console.error("PIN login failed.", error instanceof Error ? error.message : error);
    return false;
  }
  const staffRole = data.role ?? "";

  if (
    !data.userId ||
    !data.cafeId ||
    !data.staffName ||
    !["owner", "manager", "waiter"].includes(staffRole)
  ) {
    console.error("PIN login failed.", "Invalid response");
    return false;
  }

  const role = staffRole as Role;

  authenticatedStaff = {
    id: data.userId,
    name: String(data.staffName),
    role,
    pinHash: "",
    active: true,
  };

  sid = data.userId;
  currentCafeId = String(data.cafeId);
  authReady = true;

  sessionStorage.setItem(SK, sid);
  sessionStorage.setItem(
    "cafe-auth-staff",
    JSON.stringify(authenticatedStaff)
  );
  sessionStorage.setItem("cafe-auth-cafe-id", currentCafeId);
  rememberCafeName(data.cafeName);
  menuVersion = null; // a different café or user: reload the menu on the next refresh
  void flushOutbox();

  notify();

  // Load only this café's records after successful authentication.
  void syncTablesWithServer();
  void syncProductsWithServer();
  void syncOrdersWithServer();
  void syncStaffWithServer();

  return true;
}

export const logout = () => {
  sid = null;
  authenticatedStaff = undefined;
  currentCafeId = null;
  authReady = true;
  sessionStorage.removeItem(SK);
  sessionStorage.removeItem("cafe-auth-staff");
  sessionStorage.removeItem("cafe-auth-cafe-id");
  notify();
  void api("/auth/logout", { method: "POST" }).catch((error) =>
    console.error("Sign-out failed:", error)
  );
};

/* ---------- Staff (MySQL: cafe_staff; PINs are hashed and checked on the server) ---------- */

type StaffRow = { id: string; name: string; role: Role; active: boolean; created_at?: string; deleted?: boolean };

/** Loads this café's staff (names and roles only; PINs never leave the server). */
async function syncStaffWithServer(since?: number) {
  if (!currentCafeId) return;
  let rows: StaffRow[];
  try {
    rows = await api<StaffRow[]>("/staff?include=former");
  } catch (error) {
    console.error("Could not load staff:", error);
    return;
  }
  if (since !== undefined && since !== commits) return;
  state = { ...state, staff: rows.map((r) => ({ id: r.id, name: r.name, role: r.role, active: !!r.active, pinHash: "", ...(r.deleted ? { deleted: true } : {}) })) };
  localStorage.setItem(KEY, JSON.stringify(state));
  notify();
}
export const reloadStaff = () => syncStaffWithServer();

/** Runs an owner-only staff change on the server, then reloads the list. Returns an error message, or "" on success. */
async function staffChange(fn: () => Promise<unknown>) {
  if (!allow("owner")) return "Only the owner can do this";
  try {
    await fn();
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : "Something went wrong";
  } finally {
    await syncStaffWithServer();
  }
}

export const addStaff = (name: string, role: Role, pin: string) =>
  staffChange(() => api("/staff", { method: "POST", body: { name, role, pin } }));

export const setPin = (id: string, pin: string) =>
  staffChange(() => api(`/staff/${encodeURIComponent(id)}`, { method: "PATCH", body: { pin } }));

export const updateStaff = (id: string, patch: { name?: string; role?: Role }) =>
  staffChange(() => api(`/staff/${encodeURIComponent(id)}`, { method: "PATCH", body: patch }));

export const toggleStaff = (id: string) => {
  const u = state.staff.find((x) => x.id === id);
  return staffChange(() => api(`/staff/${encodeURIComponent(id)}`, { method: "PATCH", body: { active: !u?.active } }));
};

export const deleteStaff = (id: string) =>
  staffChange(() => api(`/staff/${encodeURIComponent(id)}`, { method: "DELETE" }));

/* ---------- Tables ---------- */

export const openOrderOf = (s: State, tableId: string) =>
  s.orders.find((o) => o.tableId === tableId && o.status === "open");

export type TableStatus = "Available" | "Occupied" | "Bill requested" | "Reserved" | "Disabled";

/** Live status, derived from the real open orders plus the table's flags. An open order always wins. */
export function tableStatus(s: State, t: Table): TableStatus {
  const o = openOrderOf(s, t.id);

  if (o) return o.billRequested ? "Bill requested" : "Occupied";
  if (t.disabled) return "Disabled";

  return t.reserved ? "Reserved" : "Available";
}

/** Any staff member can hold or release a table for a booking. */
export const setReserved = (id: string, reserved: boolean) =>
  commit((s) => ({
    ...s,
    tables: s.tables.map((t) => (t.id === id ? { ...t, reserved } : t)),
  }));

export const orderLabel = (s: State, o: Order) =>
  o.tableId
    ? s.tables.find((t) => t.id === o.tableId)?.name ?? "Table"
    : `Takeaway #${o.no}`;

/**
 * Name of the person an open order belongs to, when the signed-in person may not open it: a table belongs
 * to whoever opened its order. Only the owner may open everyone's tables; a QR order nobody has worked on
 * yet is open to all, and the first staff member who adds to it takes it.
 */
export const servedByOther = (s: State, o: Order | undefined, who: { id: string; role: Role } | null | undefined) =>
  o && who && who.role !== "owner" && o.by !== "qr" && o.by !== who.id ? staffName(s, o.by) : null;

export const staffName = (s: State, id: string) =>
  s.staff.find((x) => x.id === id)?.name ??
  (authenticatedStaff?.id === id ? authenticatedStaff.name : undefined) ??
  (id === "qr" ? "QR customer" : "—");

/** Owner only (the floor plan designer is the normal way to add tables). */
export const addTable = (name: string, seats: number) => {
  if (allow("owner")) {
    commit((s) => ({
      ...s,
      tables: [...s.tables, { id: uid(), name, seats }],
    }));
  }
};

/** Moves an order to another table. */
export function moveOrder(oid: string, target: string) {
  commit((s) => {
    const o = s.orders.find((x) => x.id === oid);

    if (!o || o.status !== "open" || o.tableId === target) return s;

    const t = s.orders.find(
      (x) => x.tableId === target && x.status === "open"
    );

    if (!t) {
      // The old table has no open order any more, so it shows as Available right away.
      return {
        ...s,
        orders: s.orders.map((x) =>
          x.id === oid ? { ...x, tableId: target, type: x.type === "takeaway" ? "dine-in" : x.type } : x
        ),
        tables: s.tables.map((x) => (x.id === target && x.reserved ? { ...x, reserved: false } : x)),
      };
    }

    if (!allow("owner", "manager")) return s;

    const merged = {
      ...t,
      items: [...t.items, ...o.items],
      payments: [...t.payments, ...o.payments],
    };

    return {
      ...s,
      orders: s.orders
        .filter((x) => x.id !== oid)
        .map((x) => (x.id === t.id ? merged : x)),
    };
  });
}

/* ---------- Orders ---------- */

export function addLine(c: Line[], l: Line): Line[] {
  const key = (x: Line) =>
    x.p.id + x.picks.map((p) => p.group + p.name).join("|");

  return !l.note && c.some((x) => key(x) === key(l) && !x.note)
    ? c.map((x) =>
        key(x) === key(l) && !x.note ? { ...x, qty: x.qty + l.qty } : x
      )
    : [...c, l];
}

/** Re-prices every line from the current menu before saving the order. */
export function addItems(
  orderId: string | undefined,
  tableId: string | null,
  type: Order["type"],
  lines: Line[]
): string {
  const by = me()?.id ?? "qr";
  let id = orderId;

  commit((s) => {
    const items: Item[] = lines.flatMap((l) => {
      const cur = s.products.find((p) => p.id === l.p.id);

      if (!cur || cur.soldOut || l.qty < 1) return [];

      const groups = groupsOf(cur);

      const picks = l.picks.flatMap((c) => {
        const o = groups
          .find((g) => g.name === c.group)
          ?.opts.find((o) => o.name === c.name);

        return o ? [{ ...c, price: o.price }] : [];
      });

      return [
        {
          id: uid(),
          name: cur.name,
          productId: cur.id,
          at: Date.now(),
          price: cur.price + picks.reduce((a, x) => a + x.price, 0),
          qty: l.qty,
          note: l.note,
          mods: picks.map((x) => x.name),
          paid: false,
        },
      ];
    });

    if (!items.length) return s;

    if (id && s.orders.some((o) => o.id === id && o.status === "open")) {
      return {
        ...s,
        orders: s.orders.map((o) =>
          o.id === id ? { ...o, by: o.by === "qr" ? by : o.by, items: [...o.items, ...items] } : o
        ),
      };
    }

    id = uid();

    return {
      ...s,
      // The guests for a held table have arrived: the booking is fulfilled.
      tables: tableId && s.tables.some((t) => t.id === tableId && t.reserved)
        ? s.tables.map((t) => (t.id === tableId ? { ...t, reserved: false } : t))
        : s.tables,
      nextNo: s.nextNo + 1,
      orders: [
        ...s.orders,
        {
          id,
          no: s.nextNo,
          tableId,
          type,
          items,
          status: "open",
          payments: [],
          createdAt: Date.now(),
          by,
        },
      ],
    };
  });

  return id!;
}

const upd = (id: string, f: (o: Order) => Order) =>
  commit((s) => ({
    ...s,
    orders: s.orders.map((o) => (o.id === id ? f(o) : o)),
  }));

export const requestBill = (id: string) =>
  upd(id, (o) => ({ ...o, billRequested: true }));

export const voidItem = (oid: string, iid: string) => {
  if (allow("owner", "manager")) {
    upd(oid, (o) =>
      o.status !== "open"
        ? o
        : {
            ...o,
            items: o.items.filter((i) => !(i.id === iid && !i.paid)),
          }
    );
  }
};

/**
 * Splits `qty` units off an unpaid order line into a new line with the same price, options and note
 * (e.g. 4× espresso → 3× + 1×), so part of a line can be paid on its own. Returns the new line's id,
 * or the original id when the whole line is taken.
 */
export function splitItem(orderId: string, itemId: string, qty: number): string | undefined {
  const o = state.orders.find((x) => x.id === orderId && x.status === "open");
  const it = o?.items.find((i) => i.id === itemId && !i.paid);
  if (!o || !it || qty < 1) return undefined;
  if (qty >= it.qty) return it.id;
  const part: Item = { ...it, id: uid(), qty };
  upd(orderId, (x) => ({
    ...x,
    items: x.items.flatMap((i) => (i.id === itemId ? [{ ...i, qty: i.qty - qty }, part] : [i])),
  }));
  return part.id;
}

export const cancelOrder = (id: string) => {
  if (allow("owner", "manager")) {
    upd(id, (o) =>
      o.payments.length || o.status !== "open"
        ? o
        : { ...o, status: "cancelled" }
    );
  }
};

export function setDiscount(id: string, d?: Discount) {
  if (!allow("owner", "manager")) return;

  if (d && (!(d.value > 0) || (d.type === "pct" && d.value > 100))) return;

  upd(id, (o) =>
    o.status === "open" ? { ...o, discount: d } : o
  );
}

/* ---------- Payments ---------- */

export function pay(
  id: string,
  method: "cash" | "card",
  amount: number,
  itemIds: string[] = [],
  /** Cash handed over (only stored when more than the amount charged). */
  tendered?: number
): string | undefined {
  const u = me();
  if (!u) return;
  const pid = uid();
  let recorded = false;

  commit((s) => {
    const o = s.orders.find((x) => x.id === id);

    if (!o || o.status !== "open") return s;

    const amt = Math.max(0, Math.min(Math.round(amount), balance(o)));

    if (amt <= 0 && balance(o) > 0) return s;

    const n: Order = {
      ...o,
      items: o.items.map((i) =>
        itemIds.includes(i.id) ? { ...i, paid: true } : i
      ),
      payments:
        amt > 0
          ? (recorded = true, [...o.payments, { id: pid, method, amount: amt, at: Date.now(), by: u.id, ...(tendered && tendered > amt ? { tendered } : {}) }])
          : o.payments,
    };

    const done = balance(n) <= 0;

    const next: Order = done
      ? {
          ...n,
          status: "paid",
          paidAt: Date.now(),
          items: n.items.map((i) => ({ ...i, paid: true })),
        }
      : n;

    return {
      ...s,
      orders: s.orders.map((x) => (x.id === id ? next : x)),
    };
  });

  /** Id of the payment just recorded (for its receipt), or undefined if nothing was charged. */
  return recorded ? pid : undefined;
}

export function refund(
  id: string,
  amount: number,
  method: "cash" | "card",
  reason: string,
  /** An older order opened from the history, not in the live list. */
  fromHistory?: Order
) {
  const u = me();

  if (!u || !allow("owner", "manager")) return "Manager or owner only";

  if (fromHistory && !state.orders.some((x) => x.id === id)) {
    state = { ...state, orders: [...state.orders, fromHistory] };
  }
  const o = state.orders.find((x) => x.id === id);

  if (!o || o.status !== "paid") {
    return "Only paid orders can be refunded";
  }

  if (!(amount > 0) || amount > paid(o)) {
    return `Refund must be between 1 and ${paid(o)}`;
  }

  if (!reason.trim()) return "A reason is required";

  upd(id, (x) => ({
    ...x,
    payments: [
      ...x.payments,
      {
        id: uid(),
        method,
        amount: -Math.round(amount),
        at: Date.now(),
        by: u.id,
        refund: true,
        reason: reason.trim(),
      },
    ],
  }));

  return "";
}

/* ---------- Menu ---------- */

export const saveProduct = (p: Product) => {
  if (!allow("owner", "manager")) return;

  commit((s) => ({
    ...s,
    products: s.products.some((x) => x.id === p.id)
      ? s.products.map((x) => (x.id === p.id ? p : x))
      : [...s.products, p],
  }));
};

export const deleteProduct = (id: string) => {
  if (!allow("owner", "manager")) return;

  commit((s) => ({
    ...s,
    products: s.products.filter((p) => p.id !== id),
  }));
};

export const newProduct = (): Product => P("", 0, "Coffee");

const LOCK_KEY = "auto-lock-minutes";
/** Minutes without use before this device locks itself (0 = never). Default 5. */
export const autoLockMinutes = () => {
  const n = Number(localStorage.getItem(LOCK_KEY) ?? 5);
  return Number.isFinite(n) && n >= 0 ? n : 5;
};
export const setAutoLockMinutes = (n: number) => { localStorage.setItem(LOCK_KEY, String(n)); notify(); };

/* ---------- Restore server session ---------- */

function clearLocalSession() {
  sid = null;
  authenticatedStaff = undefined;
  currentCafeId = null;
  sessionStorage.removeItem(SK);
  sessionStorage.removeItem("cafe-auth-staff");
  sessionStorage.removeItem("cafe-auth-cafe-id");
  authReady = true;
  notify();
}

// Replaces supabase.auth.onAuthStateChange: any 401 from the API signs out locally.
setUnauthorizedHandler(() => {
  if (authenticatedStaff) clearLocalSession();
});

void api<{ userId: string; cafeId: string; cafeName?: string | null }>("/auth/session")
  .then((session) => {
    rememberCafeName(session.cafeName);
    const savedId = sessionStorage.getItem(SK);
    if (
      savedId === session.userId &&
      authenticatedStaff?.id === session.userId &&
      currentCafeId === session.cafeId
    ) {
      sid = session.userId;
      authReady = true;
      notify();
      void syncTablesWithServer();
      void syncProductsWithServer();
      void syncOrdersWithServer();
      void syncStaffWithServer();
    } else {
      clearLocalSession();
    }
  })
  .catch(() => clearLocalSession());

// Sync is intentionally not started anonymously. Login/session restoration
// starts it only after a valid server session is present.
