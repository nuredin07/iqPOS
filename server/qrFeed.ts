// Live feed of what QR guests just did (new order, more items, bill requested), so every signed-in
// POS screen can ring and show who needs attention. Kept in memory: it only has to cover the last
// few minutes, and the orders themselves are in MySQL. Sequence numbers start from the server's
// start time, so a restarted server never repeats an old number.

export type QrEvent = {
  seq: number;
  at: string;
  kind: "order" | "items" | "bill";
  tableId: string;
  tableName: string;
  orderNo: number;
  items: number;
};

const KEEP = 100;
const MAX_AGE = 10 * 60_000;
let seq = Date.now();
const feeds = new Map<string, QrEvent[]>();

export function pushQrEvent(cafeId: string, e: Omit<QrEvent, "seq" | "at">) {
  const list = (feeds.get(cafeId) ?? []).filter((x) => Date.now() - Date.parse(x.at) < MAX_AGE);
  list.push({ ...e, seq: ++seq, at: new Date().toISOString() });
  feeds.set(cafeId, list.slice(-KEEP));
}

/** Events after `since`. Without `since`, only the current position (a screen that just opened doesn't ring for old orders). */
export function qrEventsSince(cafeId: string, since?: number) {
  const list = feeds.get(cafeId) ?? [];
  if (since === undefined || !Number.isFinite(since)) return { seq, events: [] as QrEvent[] };
  return { seq, events: list.filter((e) => e.seq > since && Date.now() - Date.parse(e.at) < MAX_AGE) };
}
