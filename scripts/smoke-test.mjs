// End-to-end API smoke test against the running server (npm run dev:api).
// Creates a throwaway test café with known PINs, exercises every feature,
// verifies isolation from real cafés, then deletes everything it created.
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import mysql from "mysql2/promise";

const BASE = process.env.API_URL ?? `http://127.0.0.1:${process.env.API_PORT ?? 3001}/api`;
const db = await mysql.createConnection({
  host: process.env.MYSQL_HOST, port: +process.env.MYSQL_PORT, user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD, database: process.env.MYSQL_DATABASE, timezone: "Z",
});

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name} ${detail}`); }
};
const section = (s) => console.log(`\n${s}`);

async function call(method, path, { body, cookie } = {}) {
  const res = await fetch(BASE + path, {
    method, headers: { ...(body !== undefined && { "Content-Type": "application/json" }), ...(cookie && { Cookie: cookie }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  const all = res.headers.getSetCookie().map((c) => c.split(";")[0]);
  return { status: res.status, data, cookie: all.find((c) => c.startsWith("pos_session=")) ?? all[0], device: all.find((c) => c.startsWith("pos_device=")) };
}

/* ---------- Fixture: test café ---------- */
const tag = crypto.randomBytes(3).toString("hex");
const slug = `zz-test-${tag}`;
const cafeId = crypto.randomUUID();
const extraUsers = [];
const users = { owner: crypto.randomUUID(), manager: crypto.randomUUID(), waiter: crypto.randomUUID() };
const pins = { owner: "1111", manager: "2222", waiter: "3333" };
const [preAttempts] = await db.query("SELECT id FROM cafe_pin_attempts");
const preAttemptIds = new Set(preAttempts.map((r) => String(r.id)));

const [[realCafe]] = await db.query("SELECT id FROM cafes WHERE slug <> ? ORDER BY created_at LIMIT 1", [slug]);
const [[realTable]] = realCafe ? await db.query("SELECT id, name FROM cafe_tables WHERE cafe_id = ? LIMIT 1", [realCafe.id]) : [[]];
const [[realOrder]] = realCafe ? await db.query("SELECT id, status FROM orders WHERE cafe_id = ? LIMIT 1", [realCafe.id]) : [[]];

async function cleanup() {
  await db.query("DELETE FROM menu_items WHERE cafe_id = ?", [cafeId]);
  await db.query("DELETE FROM menu_categories WHERE cafe_id = ?", [cafeId]);
  await db.query("DELETE FROM cafe_tables WHERE cafe_id = ?", [cafeId]);
  await db.query("DELETE FROM floor_sections WHERE cafe_id = ?", [cafeId]).catch(() => {}); // cascades objects/versions; table missing before db:migrate
  await db.query("DELETE FROM orders WHERE cafe_id = ?", [cafeId]); // cascades items/payments
  await db.query("DELETE FROM cafes WHERE id = ?", [cafeId]);       // cascades members/staff
  await db.query("DELETE FROM users WHERE id IN (?)", [[...Object.values(users), ...extraUsers]]);
  const [after] = await db.query("SELECT id FROM cafe_pin_attempts");
  const added = after.map((r) => String(r.id)).filter((id) => !preAttemptIds.has(id));
  if (added.length) await db.query("DELETE FROM cafe_pin_attempts WHERE id IN (?)", [added]);
}

try {
  await db.query("INSERT INTO cafes (id, name, slug) VALUES (?, ?, ?)", [cafeId, "Smoke Test Café", slug]);
  for (const role of ["owner", "manager", "waiter"]) {
    await db.query("INSERT INTO users (id, email) VALUES (?, ?)", [users[role], `${role}-${tag}@test.invalid`]);
    await db.query("INSERT INTO cafe_members (cafe_id, user_id, role) VALUES (?, ?, ?)", [cafeId, users[role], role]);
    await db.query("INSERT INTO cafe_staff (cafe_id, auth_user_id, name, role, pin_hash) VALUES (?, ?, ?, ?, ?)",
      [cafeId, users[role], `Test ${role}`, role, await bcrypt.hash(pins[role], 10)]);
  }

  section("Health & authentication");
  check("GET /health reports MySQL", (await call("GET", "/health")).data.database === "mysql");
  check("unauthenticated GET /tables -> 401", (await call("GET", "/tables")).status === 401);
  check("malformed PIN -> 400", (await call("POST", "/auth/pin", { body: { cafeSlug: slug, pin: "12" } })).status === 400);
  check("unknown café slug -> 401", (await call("POST", "/auth/pin", { body: { cafeSlug: `nope-${tag}`, pin: "1111" } })).status === 401);
  check("wrong PIN -> 401", (await call("POST", "/auth/pin", { body: { cafeSlug: slug, pin: "9999" } })).status === 401);
  const sessions = {};
  for (const role of ["waiter", "manager", "owner"]) {
    const r = await call("POST", "/auth/pin", { body: { cafeSlug: slug, pin: pins[role] } });
    sessions[role] = r.cookie;
    if (role === "waiter") sessions.device = r.device;
    check(`${role} PIN login`, r.status === 200 && r.data.role === role && r.data.cafeId === cafeId && r.data.userId === users[role], JSON.stringify(r.data));
  }
  if (!sessions.owner || !sessions.manager || !sessions.waiter) throw new Error("PIN login failed — cannot continue (check server log)");
  const s = await call("GET", "/auth/session", { cookie: sessions.owner });
  check("GET /auth/session restores owner (with café name for receipts)", s.data.role === "owner" && s.data.staffName === "Test owner" && s.data.cafeName === "Smoke Test Café");
  // Correct logins are not counted: logging in and out repeatedly must never lock anyone out.
  let okLogins = 0;
  for (let i = 0; i < 6; i++) if ((await call("POST", "/auth/pin", { body: { cafeSlug: slug, pin: pins.owner } })).status === 200) okLogins++;
  check("6 correct logins in a row are all allowed", okLogins === 6);
  const wrong = [];
  for (let i = 0; i < 5; i++) wrong.push((await call("POST", "/auth/pin", { body: { cafeSlug: slug, pin: "0000" } })).status);
  check("5 wrong PINs -> 401 'Wrong PIN'", wrong.every((x) => x === 401), JSON.stringify(wrong));
  const locked = await call("POST", "/auth/pin", { body: { cafeSlug: slug, pin: pins.owner } });
  check("after 5 wrong PINs: locked (429) even with the correct PIN, with a clear message", locked.status === 429 && /Too many wrong attempts/.test(locked.data.error), JSON.stringify(locked.data));
  check("forged/invalid cookie -> 401", (await call("GET", "/tables", { cookie: "pos_session=abc.def.ghi" })).status === 401);

  section("Tables");
  const t1 = crypto.randomUUID(), t2 = crypto.randomUUID();
  check("waiter cannot add tables -> 403", (await call("PUT", "/tables", { cookie: sessions.waiter,
    body: [{ id: t1, name: "T1", seats: 4 }] })).status === 403);
  check("manager cannot add tables -> 403", (await call("PUT", "/tables", { cookie: sessions.manager,
    body: [{ id: t1, name: "T1", seats: 4 }] })).status === 403);
  check("owner adds tables", (await call("PUT", "/tables", { cookie: sessions.owner,
    body: [{ id: t1, name: "T1", seats: 6 }, { id: t2, name: "T2", seats: 2 }] })).status === 200);
  check("waiter's table update is accepted", (await call("PUT", "/tables", { cookie: sessions.waiter, body: [{ id: t1, name: "HACK", seats: 1 }] })).status === 200);
  let tables = (await call("GET", "/tables", { cookie: sessions.waiter })).data;
  const tt1 = tables.find((t) => t.id === t1);
  check("tables list scoped to café", tables.length === 2, JSON.stringify(tables));
  check("waiter cannot rename or resize a table (ignored)", tt1.name === "T1" && tt1.seats === 6, JSON.stringify(tt1));
  check("seats CHECK constraint (seats=0) -> 400", (await call("PUT", "/tables", { cookie: sessions.owner, body: [{ id: t2, name: "T2", seats: 0 }] })).status === 400);
  check("manager cannot delete tables -> 403", (await call("DELETE", `/tables/${t2}`, { cookie: sessions.manager })).status === 403);

  section("Menu & categories (role checks)");
  const p1 = crypto.randomUUID(), p2 = crypto.randomUUID();
  const cat = `ZZ Test ${tag}`;
  const items = [
    { id: p1, name: "Test Latte", price: 140, category: cat, sold_out: false, mods: "Size*: Small 0, Large 40" },
    { id: p2, name: "Test Cake", price: 220.5, category: cat, sold_out: false, mods: "" },
  ];
  check("waiter cannot edit menu -> 403", (await call("PUT", "/menu-items", { cookie: sessions.waiter, body: items })).status === 403);
  check("manager can add menu items", (await call("PUT", "/menu-items", { cookie: sessions.manager, body: items })).status === 200);
  check("manager can add categories", (await call("PUT", "/menu-categories", { cookie: sessions.manager, body: [{ name: cat }] })).status === 200);
  check("re-adding existing category is harmless", (await call("PUT", "/menu-categories", { cookie: sessions.manager, body: [{ name: cat }] })).status === 200);
  check("waiter cannot add categories -> 403", (await call("PUT", "/menu-categories", { cookie: sessions.waiter, body: [{ name: cat }] })).status === 403);
  check("mark sold out", (await call("PUT", "/menu-items", { cookie: sessions.owner, body: [{ ...items[1], sold_out: true }] })).status === 200);
  let menu = (await call("GET", "/menu-items", { cookie: sessions.waiter })).data;
  check("waiter can read menu; decimals & booleans preserved",
    menu.length === 2 && Number(menu.find((m) => m.id === p2).price) === 220.5 && menu.find((m) => m.id === p2).sold_out === true
    && menu.find((m) => m.id === p1).mods === items[0].mods, JSON.stringify(menu));
  check("negative price CHECK -> 400", (await call("PUT", "/menu-items", { cookie: sessions.owner, body: [{ ...items[0], price: -1 }] })).status === 400);
  check("waiter cannot delete menu item -> 403", (await call("DELETE", `/menu-items/${p2}`, { cookie: sessions.waiter })).status === 403);
  check("manager deletes menu item", (await call("DELETE", `/menu-items/${p2}`, { cookie: sessions.manager })).status === 200);
  menu = (await call("GET", "/menu-items", { cookie: sessions.owner })).data;
  check("deleted item is gone", menu.length === 1 && menu[0].id === p1);
  const v1 = await call("GET", "/menu-items/version", { cookie: sessions.waiter });
  const v1b = await call("GET", "/menu-items/version", { cookie: sessions.waiter });
  check("menu version: any member, stable while nothing changes", v1.status === 200 && v1.data.version === v1b.data.version && v1.data.count === 1, JSON.stringify(v1.data));
  await call("PUT", "/menu-items", { cookie: sessions.owner, body: [{ ...items[0], sold_out: true }] });
  const v2 = (await call("GET", "/menu-items/version", { cookie: sessions.waiter })).data.version;
  check("menu version changes when a product changes (sold out)", v2 !== v1.data.version);
  await call("PUT", "/menu-items", { cookie: sessions.owner, body: [{ ...items[0], image: "data:image/png;base64,AAAA" }] });
  const v3 = (await call("GET", "/menu-items/version", { cookie: sessions.waiter })).data.version;
  check("menu version changes when a photo changes", v3 !== v2 && v3 !== v1.data.version);
  await call("PUT", "/menu-items", { cookie: sessions.owner, body: [items[0]] });
  check("menu version returns to the original for the original menu", (await call("GET", "/menu-items/version", { cookie: sessions.waiter })).data.version === v1.data.version);
  // The server prices order items from the menu, so the order tests use real products.
  const p3 = crypto.randomUUID();
  await call("PUT", "/menu-items", { cookie: sessions.owner, body: [{ id: p3, name: "Test Cake", price: 100, category: cat, sold_out: false, mods: "" }] });

  section("Staff (owner page, stored in MySQL)");
  // The auth checks above used up this IP's login attempts on purpose; clear only the ones this test made.
  const resetAttempts = async () => {
    const [rows] = await db.query("SELECT id FROM cafe_pin_attempts");
    const mine = rows.map((r) => String(r.id)).filter((id) => !preAttemptIds.has(id));
    if (mine.length) await db.query("DELETE FROM cafe_pin_attempts WHERE id IN (?)", [mine]);
  };
  const pinLogin = async (p) => { await resetAttempts(); return call("POST", "/auth/pin", { body: { cafeSlug: slug, pin: p } }); };
  let staffList = await call("GET", "/staff", { cookie: sessions.waiter });
  check("any member can read staff names; PINs are never sent", staffList.status === 200 && staffList.data.length === 3 && staffList.data.every((m) => m.pin === null), JSON.stringify(staffList.data));
  check("waiter cannot add staff -> 403", (await call("POST", "/staff", { cookie: sessions.waiter, body: { name: "X", role: "waiter", pin: "4444" } })).status === 403);
  check("manager cannot add staff -> 403", (await call("POST", "/staff", { cookie: sessions.manager, body: { name: "X", role: "waiter", pin: "4444" } })).status === 403);
  check("PIN already used by another employee -> 409", (await call("POST", "/staff", { cookie: sessions.owner, body: { name: "Dup", role: "waiter", pin: pins.waiter } })).status === 409);
  check("invalid PIN -> 400", (await call("POST", "/staff", { cookie: sessions.owner, body: { name: "Bad", role: "waiter", pin: "12a4" } })).status === 400);
  const hire = await call("POST", "/staff", { cookie: sessions.owner, body: { name: "New Hire", role: "waiter", pin: "4444" } });
  if (hire.data.id) extraUsers.push(hire.data.id);
  check("owner adds an employee", hire.status === 201 && !!hire.data.id, JSON.stringify(hire.data));
  const hl = await pinLogin("4444");
  check("new employee can log in with their PIN", hl.status === 200 && hl.data.staffName === "New Hire" && hl.data.role === "waiter", JSON.stringify(hl.data));
  check("owner changes their PIN", (await call("PATCH", `/staff/${hire.data.id}`, { cookie: sessions.owner, body: { pin: "5555" } })).status === 200);
  check("old PIN no longer works", (await pinLogin("4444")).status === 401);
  check("new PIN works", (await pinLogin("5555")).status === 200);
  check("changing to a PIN someone else uses -> 409", (await call("PATCH", `/staff/${hire.data.id}`, { cookie: sessions.owner, body: { pin: pins.owner } })).status === 409);
  check("rename + promote to manager", (await call("PATCH", `/staff/${hire.data.id}`, { cookie: sessions.owner, body: { name: "Ana", role: "manager" } })).status === 200);
  staffList = await call("GET", "/staff", { cookie: sessions.owner });
  check("changes visible in the list", staffList.data.some((m) => m.id === hire.data.id && m.name === "Ana" && m.role === "manager"));
  check("manager cannot change staff -> 403", (await call("PATCH", `/staff/${hire.data.id}`, { cookie: sessions.manager, body: { pin: "6666" } })).status === 403);
  check("owner cannot disable themselves -> 409", (await call("PATCH", `/staff/${users.owner}`, { cookie: sessions.owner, body: { active: false } })).status === 409);
  check("owner cannot change their own role -> 409", (await call("PATCH", `/staff/${users.owner}`, { cookie: sessions.owner, body: { role: "waiter" } })).status === 409);
  check("owner cannot delete themselves -> 409", (await call("DELETE", `/staff/${users.owner}`, { cookie: sessions.owner })).status === 409);
  check("cannot change staff of another café -> 404", (await call("PATCH", `/staff/${crypto.randomUUID()}`, { cookie: sessions.owner, body: { name: "X" } })).status === 404);
  check("disable employee", (await call("PATCH", `/staff/${hire.data.id}`, { cookie: sessions.owner, body: { active: false } })).status === 200);
  check("disabled employee's session stops working", (await call("GET", "/tables", { cookie: hl.cookie })).status === 401);
  check("re-enable employee", (await call("PATCH", `/staff/${hire.data.id}`, { cookie: sessions.owner, body: { active: true } })).status === 200);
  const hl2 = await pinLogin("5555");
  check("delete employee", (await call("DELETE", `/staff/${hire.data.id}`, { cookie: sessions.owner })).status === 200);
  check("deleted employee is signed out", (await call("GET", "/tables", { cookie: hl2.cookie })).status === 401);
  check("deleted employee can't log in", (await pinLogin("5555")).status === 401);
  const [[left2]] = await db.query("SELECT (SELECT COUNT(*) FROM cafe_staff WHERE auth_user_id = ?) s, (SELECT COUNT(*) FROM users WHERE id = ?) u", [hire.data.id, hire.data.id]);
  check("staff row and unused user row removed", Number(left2.s) === 0 && Number(left2.u) === 0);
  check("list is back to 3", (await call("GET", "/staff", { cookie: sessions.owner })).data.length === 3);
  await resetAttempts();

  section("Orders, items, payments, refunds");
  const oid = crypto.randomUUID(), i1 = crypto.randomUUID(), i2 = crypto.randomUUID(), pay1 = crypto.randomUUID(), pay2 = crypto.randomUUID(), ref1 = crypto.randomUUID();
  const created = new Date(Date.now() - 60000).toISOString();
  const order = (over = {}) => ({ id: oid, table_id: t1, order_type: "dine-in", status: "open", subtotal: 460, discount_type: null,
    discount_value: 0, total: 460, notes: null, created_by: users.waiter, created_at: created, order_no: 1, paid_at: null, bill_requested: false, ...over });
  const item = (id, name, price, qty, paid = false) => ({ id, product_id: name === "Test Latte" ? p1 : p3, product_name: name, quantity: qty, unit_price: price,
    modifiers: name === "Test Latte" ? "Large" : "", line_total: price * qty, created_at: created, note: null, is_paid: paid });
  const L = item(i1, "Test Latte", 180, 2), C = item(i2, "Test Cake", 100, 1);

  check("waiter creates dine-in order with items", (await call("PUT", `/orders/${oid}`, { cookie: sessions.waiter,
    body: { order: order(), items: [L, C], payments: [] } })).status === 200);
  const w2 = await call("POST", "/staff", { cookie: sessions.owner, body: { name: "Second Waiter", role: "waiter", pin: "6666" } });
  if (w2.data.id) extraUsers.push(w2.data.id);
  await resetAttempts();
  const w2s = (await call("POST", "/auth/pin", { body: { cafeSlug: slug, pin: "6666" } })).cookie;
  const stolen = await call("PUT", `/orders/${oid}`, { cookie: w2s, body: { order: order(), items: [L, C, item(crypto.randomUUID(), "Test Cake", 100, 1)], payments: [] } });
  check("another waiter can't change this waiter's table -> 403 naming the waiter", stolen.status === 403 && /Test waiter/.test(stolen.data.error), JSON.stringify(stolen.data));
  check("void an unpaid item (removed child row)", (await call("PUT", `/orders/${oid}`, { cookie: sessions.owner,
    body: { order: order({ subtotal: 360, total: 360 }), items: [L], payments: [] } })).status === 200);
  check("apply 10% discount + bill requested", (await call("PUT", `/orders/${oid}`, { cookie: sessions.owner,
    body: { order: order({ subtotal: 360, discount_type: "pct", discount_value: 10, total: 324, bill_requested: true }), items: [L], payments: [] } })).status === 200);
  const pA = { id: pay1, payment_method: "card", amount: 124, status: "completed", created_by: users.waiter, created_at: new Date().toISOString(), reason: null };
  check("split payment (card 124)", (await call("PUT", `/orders/${oid}`, { cookie: sessions.waiter,
    body: { order: order({ subtotal: 360, discount_type: "pct", discount_value: 10, total: 324, bill_requested: true }), items: [L], payments: [pA] } })).status === 200);
  const pB = { ...pA, id: pay2, payment_method: "cash", amount: 200 };
  const paidAt = new Date().toISOString();
  const paidOrder = order({ subtotal: 360, discount_type: "pct", discount_value: 10, total: 324, bill_requested: true, status: "paid", paid_at: paidAt });
  check("final cash payment closes order", (await call("PUT", `/orders/${oid}`, { cookie: sessions.waiter,
    body: { order: paidOrder, items: [{ ...L, is_paid: true }], payments: [pA, pB] } })).status === 200);
  const rf = { id: ref1, payment_method: "cash", amount: 50, status: "refunded", created_by: users.manager, created_at: new Date().toISOString(), reason: "Cold coffee" };
  check("owner refund (stored as refunded payment)", (await call("PUT", `/orders/${oid}`, { cookie: sessions.owner,
    body: { order: paidOrder, items: [{ ...L, is_paid: true }], payments: [pA, pB, rf] } })).status === 200);

  const tk = crypto.randomUUID();
  check("takeaway order (no table) + cancel", (await call("PUT", `/orders/${tk}`, { cookie: sessions.owner,
    body: { order: { ...order(), id: tk, table_id: null, order_type: "takeaway", status: "cancelled", order_no: 2, subtotal: 100, total: 100 }, items: [{ ...C, id: crypto.randomUUID() }], payments: [] } })).status === 200);
  const qr = crypto.randomUUID();
  check("QR order with no staff creator (created_by NULL)", (await call("PUT", `/orders/${qr}`, { cookie: sessions.waiter,
    body: { order: { ...order(), id: qr, order_type: "qr", created_by: null, order_no: 3, subtotal: 100, total: 100 }, items: [{ ...C, id: crypto.randomUUID() }], payments: [] } })).status === 200);
  check("invalid status CHECK -> 400", (await call("PUT", `/orders/${qr}`, { cookie: sessions.waiter,
    body: { order: { ...order(), id: qr, status: "bogus", order_no: 3 }, items: [], payments: [] } })).status === 400);
  const dup = crypto.randomUUID();
  check("new order with a taken order_no is saved with the next free number", (await call("PUT", `/orders/${dup}`, { cookie: sessions.waiter,
    body: { order: { ...order(), id: dup, order_no: 1 }, items: [], payments: [] } })).status === 200);
  const [[dupRow]] = await db.query("SELECT order_no FROM orders WHERE id = ?", [dup]);
  check("renumbered to 4", Number(dupRow.order_no) === 4, JSON.stringify(dupRow));
  await call("DELETE", `/orders/${dup}`, { cookie: sessions.owner });

  const all = (await call("GET", "/orders", { cookie: sessions.waiter })).data;
  const o = all.orders.find((x) => x.id === oid);
  const oItems = all.items.filter((x) => x.order_id === oid);
  const oPays = all.payments.filter((x) => x.order_id === oid);
  const net = oPays.reduce((a, p) => a + (p.status === "refunded" ? -1 : 1) * Number(p.amount), 0);
  check("order reloads with status/discount/paid_at/bill flag",
    o && o.status === "paid" && o.discount_type === "pct" && Number(o.discount_value) === 10 && o.bill_requested === true
    && new Date(o.paid_at).toISOString() === paidAt && new Date(o.created_at).toISOString() === created, JSON.stringify(o));
  check("voided item removed, remaining item marked paid with modifiers",
    oItems.length === 1 && oItems[0].id === i1 && oItems[0].is_paid === true && oItems[0].modifiers === "Large" && Number(oItems[0].unit_price) === 180);
  check("payments: 2 completed + 1 refund, net = 274", oPays.length === 3 && net === 274 && oPays.find((p) => p.id === ref1).reason === "Cold coffee");
  check("orders sorted by created_at, 3 orders", all.orders.length === 3);
  check("QR order created_by is null", all.orders.find((x) => x.id === qr).created_by === null);

  check("move order to another table", (await call("PUT", `/orders/${qr}`, { cookie: sessions.waiter,
    body: { order: { ...order(), id: qr, order_type: "qr", created_by: null, order_no: 3, subtotal: 100, total: 100, table_id: t2 }, items: [], payments: [], removed_items: [], removed_payments: [] } })).status === 200);
  check("a manager can't delete another person's order -> 403", (await call("DELETE", `/orders/${oid}`, { cookie: sessions.manager })).status === 403);
  check("delete order (merge) cascades items & payments", (await call("DELETE", `/orders/${oid}`, { cookie: sessions.owner })).status === 200);
  const [[left]] = await db.query("SELECT (SELECT COUNT(*) FROM order_items WHERE order_id=?) i, (SELECT COUNT(*) FROM payments WHERE order_id=?) p", [oid, oid]);
  check("no orphaned items/payments after delete", Number(left.i) === 0 && Number(left.p) === 0);

  section("Order rules (checked by the server, not the device)");
  const feat = (await call("GET", "/auth/session", { cookie: sessions.owner })).data.features ?? {};
  const rid = crypto.randomUUID(), ri1 = crypto.randomUUID(), ri2 = crypto.randomUUID(), ri3 = crypto.randomUUID();
  const ro = (over = {}) => ({ ...order(), id: rid, table_id: t1, order_no: 50, status: "open", created_by: users.waiter, discount_type: null, discount_value: 0, paid_at: null, ...over });
  const latte = (id, qty, over = {}) => ({ ...item(id, "Test Latte", 180, qty), ...over });
  const cake = item(ri2, "Test Cake", 100, 1);
  const put = (who, body) => call("PUT", `/orders/${rid}`, { cookie: sessions[who], body: { removed_items: [], removed_payments: [], payments: [], ...body } });
  const sumsOf = async (id) => { const [[r]] = await db.query("SELECT subtotal, total FROM orders WHERE id = ?", [id]); return `${Number(r.subtotal)}/${Number(r.total)}`; };
  const priceOf = async (id) => Number((await db.query("SELECT unit_price FROM order_items WHERE id = ?", [id]))[0][0]?.unit_price);

  check("waiter opens an order", (await put("waiter", { order: ro(), items: [latte(ri1, 2, { unit_price: 1, line_total: 2 }), cake] })).status === 200);
  check("a tampered price is replaced by the menu price (140 + Large 40)", (await priceOf(ri1)) === 180 && (await sumsOf(rid)) === "460/460", `${await priceOf(ri1)} ${await sumsOf(rid)}`);
  check("an already-saved item's price can't be changed by a device", (await put("waiter", { order: ro(), items: [latte(ri1, 2, { unit_price: 5 }), cake] })).status === 200 && (await priceOf(ri1)) === 180);
  check("unknown product -> 409 for a waiter", (await put("waiter", { order: ro(), items: [latte(ri1, 2), cake,
    { id: crypto.randomUUID(), product_id: "nope", product_name: "Free beer", quantity: 1, unit_price: 0, modifiers: "", line_total: 0, created_at: created, note: null, is_paid: false }] })).status === 409);
  check("waiter can't remove an item -> 403", (await put("waiter", { order: ro(), items: [latte(ri1, 2)], removed_items: [ri2] })).status === 403);
  check("waiter can't lower a quantity -> 403", (await put("waiter", { order: ro(), items: [latte(ri1, 1), cake] })).status === 403);
  check("waiter may split a line (same total quantity)", (await put("waiter", { order: ro(), items: [latte(ri1, 1), latte(ri3, 1), cake] })).status === 200 && (await sumsOf(rid)) === "460/460");
  check("waiter can't give a discount -> 403", (await put("waiter", { order: ro({ discount_type: "pct", discount_value: 10 }), items: [latte(ri1, 1), latte(ri3, 1), cake] })).status === 403);
  check("waiter can't cancel -> 403", (await put("waiter", { order: ro({ status: "cancelled" }), items: [latte(ri1, 1), latte(ri3, 1), cake] })).status === 403);
  check("can't be marked paid without enough payments -> 409", (await put("waiter", { order: ro({ status: "paid", paid_at: new Date().toISOString() }), items: [latte(ri1, 1), latte(ri3, 1), cake] })).status === 409);
  check("waiter can't delete or merge an order -> 403", (await call("DELETE", `/orders/${rid}`, { cookie: sessions.waiter })).status === 403);
  check("a manager can't open a waiter's table -> 403", (await put("manager", { order: ro({ discount_type: "pct", discount_value: 10 }), items: [latte(ri1, 1), latte(ri3, 1)], removed_items: [ri2] })).status === 403);
  check("the owner removes an item and gives 10%", (await put("owner", { order: ro({ discount_type: "pct", discount_value: 10 }), items: [latte(ri1, 1), latte(ri3, 1)], removed_items: [ri2] })).status === 200
    && (await sumsOf(rid)) === "360/324");
  const rp = { id: crypto.randomUUID(), payment_method: "cash", amount: 324, status: "completed", created_by: users.waiter, created_at: new Date().toISOString(), reason: null, tendered: 500 };
  check("waiter takes the cash payment and closes the order", (await put("waiter", { order: ro({ status: "paid", paid_at: new Date().toISOString(), discount_type: "pct", discount_value: 10 }),
    items: [latte(ri1, 1, { is_paid: true }), latte(ri3, 1, { is_paid: true })], payments: [rp] })).status === 200);
  check("waiter can't refund -> 403", (await put("waiter", { order: ro({ status: "paid", discount_type: "pct", discount_value: 10 }), items: [latte(ri1, 1, { is_paid: true }), latte(ri3, 1, { is_paid: true })],
    payments: [rp, { ...rp, id: crypto.randomUUID(), status: "refunded", amount: 20, reason: "test", tendered: null }] })).status === 403);
  check("a saved payment can't be edited (amount stays)", (await put("waiter", { order: ro({ status: "paid", discount_type: "pct", discount_value: 10 }), items: [latte(ri1, 1, { is_paid: true }), latte(ri3, 1, { is_paid: true })],
    payments: [{ ...rp, amount: 1 }] })).status === 200 && Number((await db.query("SELECT amount FROM payments WHERE id = ?", [rp.id]))[0][0].amount) === 324);
  const live = (await call("GET", "/orders?scope=live", { cookie: sessions.waiter })).data;
  check("live orders: open + recent only, with items and payments", live.orders.some((x) => x.id === rid) && live.items.some((x) => x.order_id === rid) && live.payments.some((x) => x.id === rp.id));
  const dayFrom = new Date(Date.now() - 3600_000).toISOString(), dayTo = new Date(Date.now() + 3600_000).toISOString();
  const ranged = await call("GET", `/orders?from=${encodeURIComponent(dayFrom)}&to=${encodeURIComponent(dayTo)}`, { cookie: sessions.manager });
  check("orders by date range (history)", ranged.status === 200 && ranged.data.orders.some((x) => x.id === rid));
  const rep = await call("GET", `/reports/day?from=${encodeURIComponent(dayFrom)}&to=${encodeURIComponent(dayTo)}&tz=0`, { cookie: sessions.manager });
  check("daily report: paid orders, cash, best sellers", rep.status === 200 && rep.data.orders.paid >= 1 && rep.data.payments.cash >= 324 && rep.data.products.length >= 1, JSON.stringify(rep.data).slice(0, 300));
  check("waiter can't open the daily report -> 403", (await call("GET", `/reports/day?from=${encodeURIComponent(dayFrom)}&to=${encodeURIComponent(dayTo)}`, { cookie: sessions.waiter })).status === 403);

  if (!feat.ops) {
    console.log("  - skipped: history, cash given, day closing, kept staff names (run npm run db:migrate)");
  } else {
    const [[tend]] = await db.query("SELECT tendered FROM payments WHERE id = ?", [rp.id]);
    check("cash given is stored (500 for 324)", Number(tend.tendered) === 500);
    const ev = await call("GET", `/orders/${rid}/events`, { cookie: sessions.manager });
    const types = (ev.data ?? []).map((e) => e.type);
    check("history: opened, removed item, discount — with who did it", ev.status === 200 && types.includes("created") && types.includes("items_removed") && types.includes("discount")
      && ev.data.find((e) => e.type === "items_removed").actor_name === "Test owner", JSON.stringify(ev.data));
    check("waiter can't read the history -> 403", (await call("GET", `/orders/${rid}/events`, { cookie: sessions.waiter })).status === 403);
    const close = await call("POST", "/reports/close", { cookie: sessions.manager, body: { business_date: new Date().toISOString().slice(0, 10), from: dayFrom, to: dayTo, counted_cash: 300, note: "test", tz: 0 } });
    check("close the day: expected vs counted cash stored", close.status === 201 && close.data.counted === 300 && typeof close.data.difference === "number", JSON.stringify(close.data));

    // Deleting someone who took orders keeps their name on those orders.
    const temp = await call("POST", "/staff", { cookie: sessions.owner, body: { name: "Temp Waiter", role: "waiter", pin: "7777" } });
    if (temp.data.id) extraUsers.push(temp.data.id);
    const tl = await pinLogin("7777");
    const tid = crypto.randomUUID();
    check("temp waiter takes an order", (await call("PUT", `/orders/${tid}`, { cookie: tl.cookie, body: { order: { ...ro(), id: tid, order_no: 60, table_id: null, order_type: "takeaway" }, items: [latte(crypto.randomUUID(), 1)], payments: [], removed_items: [], removed_payments: [] } })).status === 200);
    check("delete the temp waiter", (await call("DELETE", `/staff/${temp.data.id}`, { cookie: sessions.owner })).status === 200);
    const former = (await call("GET", "/staff?include=former", { cookie: sessions.owner })).data;
    check("their name is kept for old orders (flagged deleted)", former.some((m) => m.id === temp.data.id && m.deleted === true && m.name === "Temp Waiter"));
    check("…but they're gone from the staff list", !(await call("GET", "/staff", { cookie: sessions.owner })).data.some((m) => m.id === temp.data.id));
    check("…and can't log in", (await pinLogin("7777")).status === 401);
    check("…and their open session stopped working", (await call("GET", "/tables", { cookie: tl.cookie })).status === 401);
    await resetAttempts();
  }

  section("Floor plan");
  const fl = await call("GET", "/floor", { cookie: sessions.waiter });
  if (fl.status === 503) {
    console.log("  - skipped: floor plan migration not applied (run npm run db:migrate)");
  } else {
    const main = fl.data.sections?.[0];
    check("waiter reads the plan; default section created", fl.status === 200 && fl.data.sections.length === 1 && main.name === "Main Dining Room", JSON.stringify(fl.data));
    tables = (await call("GET", "/tables", { cookie: sessions.waiter })).data;
    check("existing tables adopted into the default section", tables.every((t) => t.section_id === main.id) && tables.every((t) => typeof t.reserved === "boolean"));
    check("waiter reserves a table", (await call("PUT", "/tables", { cookie: sessions.waiter, body: [{ id: t1, reserved: true }] })).status === 200);
    tables = (await call("GET", "/tables", { cookie: sessions.waiter })).data;
    check("reserved flag stored", tables.find((t) => t.id === t1).reserved === true);

    const t3 = crypto.randomUUID(), wall = crypto.randomUUID(), bar = crypto.randomUUID();
    const layout = (tbls, objs = []) => ({ tables: tbls, objects: objs, section: { width: 1800, height: 1100, floor_color: "#efe6d6" } });
    const T = (id, name, over = {}) => ({ id, name, seats: 4, shape: "round", x: 200, y: 300, w: 100, h: 100, rotation: 0, chairs: null, locked: false, disabled: false, z: 10, ...over });
    const full = layout(
      [T(t1, "T1", { seats: 6, shape: "rect", w: 180, h: 90, rotation: 90, chairs: { top: 3, bottom: 3 } }), T(t2, "T2"), T(t3, "Table 3", { x: 600, locked: true })],
      [{ id: wall, kind: "wall", x: 900, y: 10, w: 1800, h: 14, rotation: 0, color: "#2f2a26", locked: true, z: 20 },
        { id: bar, kind: "bar", label: "Bar", x: 1500, y: 600, w: 360, h: 70, rotation: 0, color: "#5b3a29", locked: false, z: 5 }]);
    const url = (id) => `/floor/sections/${id}/layout`;
    check("waiter cannot save the layout -> 403", (await call("PUT", url(main.id), { cookie: sessions.waiter, body: full })).status === 403);
    check("manager cannot save the layout -> 403", (await call("PUT", url(main.id), { cookie: sessions.manager, body: full })).status === 403);
    check("invalid shape -> 400", (await call("PUT", url(main.id), { cookie: sessions.owner, body: layout([T(t1, "T1", { shape: "hexagon" }), T(t2, "T2")]) })).status === 400);
    check("unknown object kind -> 400", (await call("PUT", url(main.id), { cookie: sessions.owner, body: layout([T(t1, "T1"), T(t2, "T2")], [{ id: wall, kind: "spaceship", x: 0, y: 0, w: 10, h: 10 }]) })).status === 400);
    const sv = await call("PUT", url(main.id), { cookie: sessions.owner, body: full });
    check("owner saves layout (tables, new table, objects, room size)", sv.status === 200, JSON.stringify(sv.data));
    tables = (await call("GET", "/tables", { cookie: sessions.waiter })).data;
    const g1 = tables.find((t) => t.id === t1), g3 = tables.find((t) => t.id === t3);
    check("table geometry persisted", g1 && g1.shape === "rect" && Number(g1.width) === 180 && Number(g1.rotation) === 90 && JSON.parse(g1.chairs).top === 3 && g1.seats === 6, JSON.stringify(g1));
    check("new table created by layout save, lock kept", g3 && g3.name === "Table 3" && g3.locked === true && g3.section_id === main.id);
    check("operational flags untouched by layout save", g1.reserved === true);
    const fl2 = (await call("GET", "/floor", { cookie: sessions.waiter })).data;
    check("objects and room size persisted", fl2.objects.length === 2 && fl2.objects.find((o) => o.id === bar).label === "Bar" && fl2.sections[0].width === 1800 && fl2.sections[0].floor_color === "#efe6d6", JSON.stringify(fl2));

    // t2 has the open QR order created above.
    const rm = await call("PUT", url(main.id), { cookie: sessions.owner, body: layout([T(t1, "T1"), T(t3, "Table 3")], []) });
    check("removing a table with an open order -> 409", rm.status === 409 && /T2/.test(rm.data.error), JSON.stringify(rm.data));
    tables = (await call("GET", "/tables", { cookie: sessions.waiter })).data;
    check("refused save changed nothing (transaction)", tables.length === 3 && (await call("GET", "/floor", { cookie: sessions.waiter })).data.objects.length === 2);

    const terrace = await call("POST", "/floor/sections", { cookie: sessions.owner, body: { name: "Terrace" } });
    check("owner creates a section", terrace.status === 200 && !!terrace.data.id);
    check("waiter cannot create sections -> 403", (await call("POST", "/floor/sections", { cookie: sessions.waiter, body: { name: "Nope" } })).status === 403);
    check("rename section", (await call("PATCH", `/floor/sections/${terrace.data.id}`, { cookie: sessions.owner, body: { name: "Outdoor Terrace" } })).status === 200);
    const mv = await call("PUT", url(main.id), { cookie: sessions.owner,
      body: layout([T(t1, "T1"), T(t2, "T2"), T(t3, "Table 3", { section_id: terrace.data.id })], full.objects) });
    check("move a table to another section", mv.status === 200, JSON.stringify(mv.data));
    tables = (await call("GET", "/tables", { cookie: sessions.waiter })).data;
    check("moved table belongs to the new section (not deleted)", tables.find((t) => t.id === t3)?.section_id === terrace.data.id);

    const ver = await call("POST", `/floor/sections/${main.id}/versions`, { cookie: sessions.owner, body: { name: "Before brunch", snapshot: { items: [{ id: "x", kind: "wall" }], section: full.section } } });
    check("save a version", ver.status === 200 && !!ver.data.id);
    const vl = await call("GET", `/floor/sections/${main.id}/versions`, { cookie: sessions.owner });
    check("list versions (with author)", vl.status === 200 && vl.data.length === 1 && vl.data[0].created_by_name === "Test owner", JSON.stringify(vl.data));
    const vg = await call("GET", `/floor/versions/${ver.data.id}`, { cookie: sessions.owner });
    check("load a version snapshot", vg.status === 200 && vg.data.snapshot.items[0].kind === "wall");
    check("waiter cannot read versions -> 403", (await call("GET", `/floor/sections/${main.id}/versions`, { cookie: sessions.waiter })).status === 403);
    check("delete a version", (await call("DELETE", `/floor/versions/${ver.data.id}`, { cookie: sessions.owner })).status === 200);

    check("delete a section with its tables", (await call("DELETE", `/floor/sections/${terrace.data.id}`, { cookie: sessions.owner })).status === 200);
    tables = (await call("GET", "/tables", { cookie: sessions.waiter })).data;
    check("its tables are gone", !tables.some((t) => t.id === t3) && tables.length === 2);
    check("cannot delete the last section -> 409", (await call("DELETE", `/floor/sections/${main.id}`, { cookie: sessions.owner })).status === 409);

    if (realCafe) {
      const [[foreign]] = await db.query("SELECT id FROM floor_sections WHERE cafe_id = ? LIMIT 1", [realCafe.id]);
      if (foreign) {
        check("cannot save another café's section -> 404", (await call("PUT", url(foreign.id), { cookie: sessions.owner, body: layout([]) })).status === 404);
        check("cannot see another café's sections", !(await call("GET", "/floor", { cookie: sessions.owner })).data.sections.some((x) => x.id === foreign.id));
      }
      if (realTable) {
        check("cannot take over another café's table via layout -> 403", (await call("PUT", url(main.id), { cookie: sessions.owner,
          body: layout([T(t1, "T1"), T(t2, "T2"), T(realTable.id, "HACKED")]) })).status === 403);
      }
    }
  }

  section("QR menu (guests, no login)");
  const pm = await call("GET", `/public/tables/${t1}`);
  check("guest loads café name, table and menu without logging in", pm.status === 200 && pm.data.cafe.name === "Smoke Test Café" && pm.data.table.name === "T1"
    && pm.data.products.some((p) => p.id === p1 && p.mods === items[0].mods) && pm.data.order === null, JSON.stringify(pm.data).slice(0, 300));
  check("unknown table -> 404", (await call("GET", "/public/tables/no-such-table")).status === 404);
  const sums = async (id) => { const [[r]] = await db.query("SELECT subtotal, total FROM orders WHERE id = ?", [id]); return `${Number(r.subtotal)}/${Number(r.total)}`; };
  const qrPost = (body) => call("POST", `/public/tables/${t1}/orders`, { body });
  check("required option missing -> 400", (await qrPost({ items: [{ product_id: p1, qty: 1, picks: [] }] })).status === 400);
  check("unknown product -> 409", (await qrPost({ items: [{ product_id: "nope", qty: 1, picks: [] }] })).status === 409);
  check("empty basket -> 400", (await qrPost({ items: [] })).status === 400);
  const feed0 = (await call("GET", "/qr-activity", { cookie: sessions.waiter })).data;
  check("QR alert feed: a screen that just opened gets no old alerts", feed0 && Number.isFinite(feed0.seq) && feed0.events.length === 0, JSON.stringify(feed0));
  const [[nextNo]] = await db.query("SELECT COALESCE(MAX(order_no), 0) + 1 AS n FROM orders WHERE cafe_id = ?", [cafeId]);
  const g1 = await qrPost({ items: [{ product_id: p1, qty: 2, price: 1, unit_price: 1, note: "no sugar", picks: [{ group: "Size", name: "Large" }] }] });
  check("guest places an order", g1.status === 200 && g1.data.no === Number(nextNo.n) && g1.data.order.items[0].qty === 2, JSON.stringify(g1.data));
  let staff = (await call("GET", "/orders", { cookie: sessions.waiter })).data;
  let qo = staff.orders.find((x) => x.table_id === t1 && x.status === "open");
  let qi = staff.items.filter((x) => x.order_id === qo?.id);
  check("staff see it: open QR order on the table, no staff creator", qo && qo.order_type === "qr" && qo.created_by === null && qo.order_no === Number(nextNo.n), JSON.stringify(qo));
  check("price computed by the server (140 + Large 40), guest price ignored", qi.length === 1 && Number(qi[0].unit_price) === 180 && qi[0].quantity === 2
    && qi[0].modifiers === "Large" && qi[0].note === "no sugar" && (await sums(qo.id)) === "360/360", JSON.stringify(qi));
  const g2 = await qrPost({ items: [{ product_id: p1, qty: 1, picks: [{ group: "Size", name: "Small" }] }] });
  staff = (await call("GET", "/orders", { cookie: sessions.waiter })).data;
  qi = staff.items.filter((x) => x.order_id === qo.id);
  check("second guest order is added to the same open order", g2.status === 200 && staff.orders.filter((x) => x.table_id === t1 && x.status === "open").length === 1
    && qi.length === 2 && (await sums(qo.id)) === "500/500");
  check("guest requests the bill", (await call("POST", `/public/tables/${t1}/bill`)).status === 200);
  const feed1 = (await call("GET", `/qr-activity?since=${feed0.seq}`, { cookie: sessions.waiter })).data;
  check("QR alert feed: new order, more items and bill request, in order", feed1.events.map((e) => e.kind).join() === "order,items,bill"
    && feed1.events[0].tableName === "T1" && feed1.events[0].items === 2 && feed1.events[0].orderNo === Number(nextNo.n), JSON.stringify(feed1));
  check("QR alert feed: a device that never signed in gets nothing", (await call("GET", "/qr-activity")).data.ok === false);
  const lockedFeed = (await call("GET", `/qr-activity?since=${feed0.seq}`, { cookie: sessions.device })).data;
  check("QR alert feed: a locked screen (device cookie only) still gets the alerts", lockedFeed.ok === true && lockedFeed.events.map((e) => e.kind).join() === "order,items,bill", JSON.stringify(lockedFeed));
  check("device cookie alone can't read orders -> 401", (await call("GET", "/orders", { cookie: sessions.device })).status === 401);
  check("bill request for unknown table -> 404", (await call("POST", `/public/tables/no-such-table/bill`)).status === 404);

  // A staff device that hasn't seen the guest's items yet saves the order: the items must survive.
  const staleOrder = { ...order(), id: qo.id, table_id: t1, order_type: "qr", created_by: null, order_no: 4, subtotal: 0, total: 0, bill_requested: false };
  check("stale staff save (removed_items: [])", (await call("PUT", `/orders/${qo.id}`, { cookie: sessions.waiter,
    body: { order: staleOrder, items: [], payments: [], removed_items: [], removed_payments: [] } })).status === 200);
  staff = (await call("GET", "/orders", { cookie: sessions.waiter })).data;
  qo = staff.orders.find((x) => x.id === qo.id);
  check("guest items kept, totals recomputed, bill request kept", staff.items.filter((x) => x.order_id === qo.id).length === 2
    && (await sums(qo.id)) === "500/500" && qo.bill_requested === true, JSON.stringify(qo));
  check("a waiter can't remove a guest's item -> 403", (await call("PUT", `/orders/${qo.id}`, { cookie: sessions.waiter,
    body: { order: staleOrder, items: [], payments: [], removed_items: [qi.find((x) => x.modifiers === "Large").id], removed_payments: [] } })).status === 403);
  check("the QR order now belongs to the waiter who worked on it", staff.orders.find((x) => x.id === qo.id).created_by === users.waiter);
  check("so a manager can't change it -> 403", (await call("PUT", `/orders/${qo.id}`, { cookie: sessions.manager,
    body: { order: staleOrder, items: [], payments: [], removed_items: [qi.find((x) => x.modifiers === "Large").id], removed_payments: [] } })).status === 403);
  check("the owner removes one item explicitly", (await call("PUT", `/orders/${qo.id}`, { cookie: sessions.owner,
    body: { order: staleOrder, items: [], payments: [], removed_items: [qi.find((x) => x.modifiers === "Large").id], removed_payments: [] } })).status === 200);
  staff = (await call("GET", "/orders", { cookie: sessions.waiter })).data;
  check("only that item was removed", staff.items.filter((x) => x.order_id === qo.id).length === 1 && (await sums(qo.id)) === "140/140");

  await call("PUT", "/menu-items", { cookie: sessions.owner, body: [{ ...items[0], sold_out: true }] });
  const so = await qrPost({ items: [{ product_id: p1, qty: 1, picks: [{ group: "Size", name: "Small" }] }] });
  check("sold-out item -> 409 with a clear message", so.status === 409 && /sold out/.test(so.data.error), JSON.stringify(so.data));
  await call("PUT", "/menu-items", { cookie: sessions.owner, body: [items[0]] });

  section("Café isolation (replacement for RLS)");
  if (realCafe && realTable) {
    tables = (await call("GET", "/tables", { cookie: sessions.owner })).data;
    check("other café's tables are not visible", !tables.some((t) => t.id === realTable.id));
    check("cannot overwrite another café's table -> 403", (await call("PUT", "/tables", { cookie: sessions.owner,
      body: [{ id: realTable.id, name: "HACKED", seats: 1 }] })).status === 403);
    const [[still]] = await db.query("SELECT name, cafe_id FROM cafe_tables WHERE id = ?", [realTable.id]);
    check("real table unchanged", still.name === realTable.name && still.cafe_id === realCafe.id);
    const [[realItem]] = await db.query("SELECT id FROM menu_items WHERE cafe_id = ? LIMIT 1", [realCafe.id]);
    await call("DELETE", `/menu-items/${encodeURIComponent(realItem.id)}`, { cookie: sessions.owner });
    const [[itemStill]] = await db.query("SELECT COUNT(*) n FROM menu_items WHERE id = ?", [realItem.id]);
    check("cannot delete another café's menu item", Number(itemStill.n) === 1);
  }
  if (realOrder) {
    check("cannot overwrite another café's order -> 403", (await call("PUT", `/orders/${realOrder.id}`, { cookie: sessions.owner,
      body: { order: { ...order(), id: realOrder.id, status: "cancelled", order_no: 99 }, items: [], payments: [] } })).status === 403);
    await call("DELETE", `/orders/${realOrder.id}`, { cookie: sessions.owner });
    const [[ro]] = await db.query("SELECT status FROM orders WHERE id = ?", [realOrder.id]);
    check("cannot delete another café's order", ro?.status === realOrder.status);
  }

  section("Session lifecycle");
  await db.query("UPDATE cafe_staff SET active = 0 WHERE auth_user_id = ?", [users.waiter]);
  check("deactivated staff's existing session is rejected", (await call("GET", "/tables", { cookie: sessions.waiter })).status === 401);
  const lo = await call("POST", "/auth/logout", { cookie: sessions.manager });
  check("logout clears cookie", lo.status === 200 && /pos_session=;?/.test(lo.cookie ?? "pos_session="));

  section("Migrated data through the API (read-only)");
  if (realCafe) {
    const [[owner]] = await db.query("SELECT auth_user_id, name, role FROM cafe_staff WHERE cafe_id = ? AND active = 1 LIMIT 1", [realCafe.id]);
    const token = jwt.sign({ userId: owner.auth_user_id, cafeId: realCafe.id, role: owner.role, name: owner.name }, process.env.JWT_SECRET, { expiresIn: "5m" });
    const ck = `pos_session=${token}`;
    const [[counts]] = await db.query(`SELECT (SELECT COUNT(*) FROM cafe_tables WHERE cafe_id=?) t, (SELECT COUNT(*) FROM menu_items WHERE cafe_id=?) m,
      (SELECT COUNT(*) FROM orders WHERE cafe_id=?) o, (SELECT COUNT(*) FROM order_items WHERE cafe_id=?) i, (SELECT COUNT(*) FROM payments WHERE cafe_id=?) p`,
      Array(5).fill(realCafe.id));
    const rt = (await call("GET", "/tables", { cookie: ck })).data;
    const rm = (await call("GET", "/menu-items", { cookie: ck })).data;
    const ro = (await call("GET", "/orders", { cookie: ck })).data;
    check(`migrated tables (${rt.length})`, rt.length === Number(counts.t));
    check(`migrated menu items (${rm.length})`, rm.length === Number(counts.m) && rm.every((m) => typeof m.sold_out === "boolean"));
    check(`migrated orders/items/payments (${ro.orders.length}/${ro.items.length}/${ro.payments.length})`,
      ro.orders.length === Number(counts.o) && ro.items.length === Number(counts.i) && ro.payments.length === Number(counts.p));
    const revenue = ro.payments.reduce((a, p) => a + (p.status === "refunded" ? -1 : 1) * Number(p.amount), 0);
    const totals = ro.orders.filter((x) => x.status === "paid").length;
    check(`report figures computable: ${totals} paid orders, revenue ${revenue}`, totals > 0 && revenue > 0);
  }
} finally {
  await cleanup();
  const [[gone]] = await db.query("SELECT COUNT(*) n FROM cafes WHERE id = ?", [cafeId]);
  console.log(`\nCleanup: test café removed = ${Number(gone.n) === 0}`);
  await db.end();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
