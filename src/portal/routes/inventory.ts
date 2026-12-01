// Inventory: stock on the shelves, part by part and shelf by shelf (src/shared/inventory.ts has the rules).
// Modeled on the stock tools rated best by their users (research note in project files, "Inventory software.md").
//
// Who: inventory.view to look, .edit to put stock in, take it out or move it, .adjust to correct a count,
// change a part's details or import a stock list, .prices to see or set costs and stock value.
// Every change in quantity is a row in stock_moves that is never edited; stock_levels is the running
// total, changed in the same batch, and a shelf can't go below zero. Costs never go to someone without
// .prices and never into the audit log.
import { Hono } from "hono";
import { randomId } from "../../shared/crypto";
import { MAX_COUNT_LINES, MAX_IMPORT, available, isLow, isOut, toOrder } from "../../shared/inventory";
import type { AppEnv } from "../env";
import { audit, now } from "../lib/db";
import { body, fail, has, requirePerm } from "../lib/http";

export const inventory = new Hono<AppEnv>();

type Row = Record<string, any>;

function num(v: unknown, what: string, opts: { max?: number; positive?: boolean } = {}): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[$\s]/g, "").replace(",", ".")) : NaN;
  if (!Number.isFinite(n)) fail(400, `${what} must be a number.`);
  if (n < 0) fail(400, `${what} can't be less than 0.`);
  if (opts.positive && n <= 0) fail(400, `${what} must be more than 0.`);
  if (n > (opts.max ?? 1_000_000)) fail(400, `${what} can't be more than ${opts.max ?? 1_000_000}.`);
  return Math.round(n * 1000) / 1000;
}
function text(v: unknown, max: number, what: string): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") fail(400, `${what} must be text.`);
  const t = v.trim();
  if (t.length > max) fail(400, `${what} is too long (limit ${max} characters).`);
  return t || null;
}
const code = (v: unknown): string => {
  const c = text(v, 60, "Part number")?.toUpperCase().replace(/\s+/g, "");
  if (!c) fail(400, "Part number is required.");
  return c;
};
const shelf = (v: unknown, what = "Shelf"): string => text(v, 60, what) ?? fail(400, `${what} is required.`);

/** Do another section's tables exist? (Each section can go live on its own.) */
async function tables(db: D1Database, ...names: string[]): Promise<boolean> {
  const r = await db.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN (${names.map(() => "?").join(",")})`).bind(...names).first<{ n: number }>();
  return r?.n === names.length;
}

/** Held by confirmed parts orders, not yet shipped: parts they take from our stock, and parts bought
 *  for them that have come in and are waiting on the shelf to go out. */
const FOR_LINE = `FROM shipment_lines sl JOIN shipments s ON s.id = sl.shipment_id WHERE sl.source_type = 'parts_order_line' AND sl.source_id = l.id AND s.removed_at IS NULL`;
/** Shipped: typed on the order, plus what its shipments carried. Came in: checked in on its deliveries and not on quality hold. */
const SHIPPED = `(l.qty_shipped + COALESCE((SELECT SUM(sl.qty) ${FOR_LINE} AND s.direction = 'out' AND s.status IN ('shipped', 'delivered')), 0))`;
const CAME_IN = `COALESCE((SELECT SUM(sl.qty_received) ${FOR_LINE} AND s.direction = 'in' AND sl.hold = 0), 0)`;
const HELD = `CASE WHEN l.supplier LIKE '%stock%' THEN MAX(l.qty - ${SHIPPED}, 0)
                   WHEN l.drop_ship THEN 0
                   ELSE MAX(MIN(${CAME_IN}, l.qty) - ${SHIPPED}, 0) END`;
const RESERVED = `SELECT l.part_code AS part_code, SUM(${HELD}) AS qty
  FROM parts_order_lines l JOIN parts_orders o ON o.id = l.order_id
 WHERE o.removed_at IS NULL AND o.status IN ('ordered', 'sourcing', 'ready') AND l.part_code IS NOT NULL`;
/** Expected on deliveries not yet checked in. */
const INCOMING = `SELECT l.part_code AS part_code, SUM(MAX(l.qty - l.qty_received, 0)) AS qty
  FROM shipment_lines l JOIN shipments s ON s.id = l.shipment_id
 WHERE s.removed_at IS NULL AND s.direction = 'in' AND s.status NOT IN ('received', 'cancelled') AND l.part_code IS NOT NULL`;

async function sideTotals(db: D1Database, one?: string): Promise<{ reserved: Map<string, number>; incoming: Map<string, number> }> {
  const reserved = new Map<string, number>(), incoming = new Map<string, number>();
  const where = one ? " AND l.part_code = ? COLLATE NOCASE" : "";
  const bind = one ? [one] : [];
  if (await tables(db, "parts_orders", "parts_order_lines", "shipments", "shipment_lines")) {
    for (const r of (await db.prepare(`${RESERVED}${where} GROUP BY l.part_code COLLATE NOCASE`).bind(...bind).all<{ part_code: string; qty: number }>()).results) reserved.set(r.part_code.toUpperCase(), r.qty);
  }
  if (await tables(db, "shipments", "shipment_lines")) {
    for (const r of (await db.prepare(`${INCOMING}${where} GROUP BY l.part_code COLLATE NOCASE`).bind(...bind).all<{ part_code: string; qty: number }>()).results) incoming.set(r.part_code.toUpperCase(), r.qty);
  }
  return { reserved, incoming };
}

function shape(i: Row, side: { reserved: Map<string, number>; incoming: Map<string, number> }, prices: boolean): Row {
  const key = String(i.part_code).toUpperCase();
  const row: Row = { ...i, active: !!i.active, on_hand: i.on_hand ?? 0, reserved: side.reserved.get(key) ?? 0, incoming: side.incoming.get(key) ?? 0 };
  row.available = available(row as never);
  row.low = isLow(row as never);
  row.out = isOut(row as never);
  row.to_order = toOrder(row as never);
  if (prices) row.value = row.unit_cost == null ? null : Math.round(row.on_hand * row.unit_cost * 100) / 100;
  else delete row.unit_cost;
  return row;
}

inventory.get("/", async (c) => {
  const u = requirePerm(c, "inventory.view");
  const { results } = await c.env.DB.prepare(
    `SELECT i.part_code, i.description, i.bin, i.reorder_point, i.reorder_qty, i.unit_cost, i.active, i.updated_at,
            COALESCE((SELECT SUM(l.qty) FROM stock_levels l WHERE l.part_code = i.part_code), 0) AS on_hand,
            (SELECT group_concat(l.location, ', ') FROM stock_levels l WHERE l.part_code = i.part_code AND l.qty > 0) AS shelves
       FROM stock_items i ORDER BY i.part_code LIMIT 10000`,
  ).all<Row>();
  const side = await sideTotals(c.env.DB);
  const prices = has(u, "inventory.prices");
  return c.json({ items: results.map((i) => shape(i, side, prices)) });
});

/**
 * Reports: parts that have not moved in 90 or 180 days, what came in and went out between two days,
 * and what went to each customer and machine (through shipments) in that time.
 * Costs and values only for inventory.prices; customers and machines only for shipping.view.
 */
inventory.get("/reports", async (c) => {
  const u = requirePerm(c, "inventory.view");
  const db = c.env.DB;
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const from = c.req.query("from") ?? "", to = c.req.query("to") ?? "";
  if (!day.test(from) || !day.test(to) || from > to) fail(400, "Pick the first and last day.");
  const end = to + "T23:59:59.999Z";
  const prices = has(u, "inventory.prices");
  const mayShip = has(u, "shipping.view") && (await tables(db, "shipments"));
  const [idle, flow, usage] = await Promise.all([
    db.prepare(
      `SELECT i.part_code, i.description, i.bin, i.unit_cost,
              (SELECT SUM(l.qty) FROM stock_levels l WHERE l.part_code = i.part_code) AS on_hand,
              (SELECT MAX(m.at) FROM stock_moves m WHERE m.part_code = i.part_code AND m.type = 'issue') AS last_out,
              (SELECT MIN(m.at) FROM stock_moves m WHERE m.part_code = i.part_code) AS first_in
         FROM stock_items i WHERE i.active = 1 ORDER BY i.part_code LIMIT 10000`,
    ).all<{ part_code: string; description: string | null; bin: string | null; unit_cost: number | null; on_hand: number | null; last_out: string | null; first_in: string | null }>(),
    db.prepare(
      `SELECT m.part_code, i.description,
              SUM(CASE WHEN m.type IN ('receive', 'opening') THEN m.delta ELSE 0 END) AS came_in,
              SUM(CASE WHEN m.type = 'issue' THEN -m.delta ELSE 0 END) AS went_out,
              SUM(CASE WHEN m.type = 'issue' AND m.reason = 'Scrapped' THEN -m.delta ELSE 0 END) AS scrapped,
              SUM(CASE WHEN m.type = 'adjust' THEN m.delta ELSE 0 END) AS corrected
         FROM stock_moves m LEFT JOIN stock_items i ON i.part_code = m.part_code
        WHERE m.at >= ? AND m.at <= ? AND m.type != 'move'
        GROUP BY m.part_code ORDER BY went_out DESC, m.part_code LIMIT 5000`,
    ).bind(from, end).all<Row>(),
    mayShip
      ? db.prepare(
          `SELECT s.party, s.machine, m.part_code, i.description, -SUM(m.delta) AS qty
             FROM stock_moves m JOIN shipments s ON s.id = m.source_id LEFT JOIN stock_items i ON i.part_code = m.part_code
            WHERE m.source_type = 'shipment' AND s.direction = 'out' AND m.at >= ? AND m.at <= ?
            GROUP BY s.party, s.machine, m.part_code HAVING qty > 0 ORDER BY s.party, s.machine, qty DESC LIMIT 5000`,
        ).bind(from, end).all<Row>()
      : Promise.resolve({ results: [] as Row[] }),
  ]);
  // Idle: in stock, and nothing has gone out for 90 days (counted from the day it first came in when it never went out).
  const nowMs = Date.now();
  const slow = idle.results.flatMap((i) => {
    const since = i.last_out ?? i.first_in;
    if (!since || !(i.on_hand && i.on_hand > 0)) return [];
    const days = Math.floor((nowMs - Date.parse(since)) / 86_400_000);
    if (days < 90) return [];
    const row: Row = { part_code: i.part_code, description: i.description, bin: i.bin, on_hand: i.on_hand, last_out: i.last_out, days };
    if (prices) row.value = i.unit_cost == null ? null : Math.round(i.on_hand * i.unit_cost * 100) / 100;
    return [row];
  }).sort((a, b) => b.days - a.days);
  return c.json({ from, to, slow, flow: flow.results, usage: usage.results, mayShip, prices });
});

/** Shelf names already in use, for the pick lists. */
inventory.get("/shelves", async (c) => {
  requirePerm(c, "inventory.view");
  const { results } = await c.env.DB.prepare("SELECT location FROM stock_levels UNION SELECT bin FROM stock_items WHERE bin IS NOT NULL ORDER BY 1 LIMIT 2000").all<{ location: string }>();
  return c.json({ shelves: results.map((r) => r.location) });
});

inventory.get("/part/:code", async (c) => {
  const u = requirePerm(c, "inventory.view");
  const pc = code(c.req.param("code"));
  const db = c.env.DB;
  const i = await db.prepare("SELECT i.*, COALESCE((SELECT SUM(l.qty) FROM stock_levels l WHERE l.part_code = i.part_code), 0) AS on_hand FROM stock_items i WHERE i.part_code = ?").bind(pc).first<Row>();
  if (!i) fail(404, "Not found.");
  const [levels, moves] = await db.batch([
    db.prepare("SELECT location, qty FROM stock_levels WHERE part_code = ? AND qty > 0 ORDER BY location").bind(pc),
    db.prepare("SELECT m.id, m.at, m.location, m.delta, m.type, m.reason, m.note, m.po_number, m.job_number, m.source_type, m.source_id, m.source_line, u.name AS who FROM stock_moves m LEFT JOIN users u ON u.id = m.user_id WHERE m.part_code = ? ORDER BY m.at DESC, m.rowid DESC LIMIT 300").bind(pc),
  ]);
  const side = await sideTotals(db, pc);
  // Which orders hold it, for people who may see parts orders.
  const holding = has(u, "partsorders.view") && (await tables(db, "parts_orders", "parts_order_lines", "shipments", "shipment_lines"))
    ? (await db.prepare(
        `SELECT o.id, 'P-' || o.seq AS number, o.customer, o.status, ${HELD} AS qty
           FROM parts_order_lines l JOIN parts_orders o ON o.id = l.order_id
          WHERE o.removed_at IS NULL AND o.status IN ('ordered', 'sourcing', 'ready') AND l.part_code = ? COLLATE NOCASE AND ${HELD} > 0
          ORDER BY o.seq LIMIT 50`,
      ).bind(pc).all<Row>()).results
    : [];
  const name = await db.prepare("SELECT name_en FROM catalog_parts WHERE code = ?").bind(pc).first<{ name_en: string }>().catch(() => null);
  // Scrap total: everything ever taken out as Scrapped, so it stays visible after the history scrolls on.
  const scrap = await db.prepare("SELECT COALESCE(-SUM(delta), 0) AS n FROM stock_moves WHERE part_code = ? AND type = 'issue' AND reason = 'Scrapped'").bind(pc).first<{ n: number }>();
  return c.json({ item: shape(i, side, has(u, "inventory.prices")), levels: levels!.results, moves: moves!.results, holding, catalogName: name?.name_en || null, scrapped: scrap?.n ?? 0 });
});

/**
 * What is behind a part's Held and On the way numbers, for the stock list: the orders holding it (only for
 * people who may see parts orders) and the deliveries bringing it (only for people who may see shipments).
 */
inventory.get("/part/:code/behind", async (c) => {
  const u = requirePerm(c, "inventory.view");
  const pc = code(c.req.param("code"));
  const db = c.env.DB;
  const mayOrders = has(u, "partsorders.view"), mayShip = has(u, "shipping.view");
  const holding = mayOrders && (await tables(db, "parts_orders", "parts_order_lines", "shipments", "shipment_lines"))
    ? (await db.prepare(
        `SELECT o.id, 'P-' || o.seq AS number, o.customer, o.status, ${HELD} AS qty
           FROM parts_order_lines l JOIN parts_orders o ON o.id = l.order_id
          WHERE o.removed_at IS NULL AND o.status IN ('ordered', 'sourcing', 'ready') AND l.part_code = ? COLLATE NOCASE AND ${HELD} > 0
          ORDER BY o.seq LIMIT 50`,
      ).bind(pc).all<Row>()).results
    : [];
  const arriving = mayShip && (await tables(db, "shipments", "shipment_lines"))
    ? (await db.prepare(
        `SELECT s.id, s.number, s.party, s.status, s.planned_date, SUM(MAX(l.qty - l.qty_received, 0)) AS qty
           FROM shipment_lines l JOIN shipments s ON s.id = l.shipment_id
          WHERE s.removed_at IS NULL AND s.direction = 'in' AND s.status NOT IN ('received', 'cancelled') AND l.part_code = ? COLLATE NOCASE
          GROUP BY s.id HAVING qty > 0 ORDER BY COALESCE(s.planned_date, '9999') LIMIT 50`,
      ).bind(pc).all<Row>()).results
    : [];
  return c.json({ holding, arriving, mayOrders, mayShip });
});

// ---- Engineer kits: a stock location per field service engineer, with a list of what should be in it ----

const MAX_KIT_LINES = 300;

async function loadKit(db: D1Database, id: string): Promise<Row> {
  const k = await db.prepare("SELECT * FROM stock_kits WHERE id = ? AND removed_at IS NULL").bind(id).first<Row>();
  if (!k) fail(404, "Not found.");
  return k;
}

/** Every kit with its list: how many should be in it, how many are, how many are missing, and how many sit on ordinary shelves. */
inventory.get("/kits", async (c) => {
  const u = requirePerm(c, "inventory.view");
  const db = c.env.DB;
  if (!(await tables(db, "stock_kits", "stock_kit_items"))) return c.json({ kits: [], people: [] });
  const [kits, items, people] = await db.batch([
    db.prepare("SELECT k.id, k.name, k.location, k.user_id, u.name AS person FROM stock_kits k LEFT JOIN users u ON u.id = k.user_id WHERE k.removed_at IS NULL ORDER BY k.name COLLATE NOCASE"),
    db.prepare(
      `SELECT ki.kit_id, ki.part_code, ki.qty AS should, i.description,
              COALESCE((SELECT l.qty FROM stock_levels l WHERE l.part_code = ki.part_code AND l.location = k.location), 0) AS have,
              COALESCE((SELECT SUM(l.qty) FROM stock_levels l WHERE l.part_code = ki.part_code
                         AND l.location NOT IN (SELECT location FROM stock_kits WHERE removed_at IS NULL)), 0) AS on_shelves
         FROM stock_kit_items ki JOIN stock_kits k ON k.id = ki.kit_id AND k.removed_at IS NULL
         LEFT JOIN stock_items i ON i.part_code = ki.part_code ORDER BY ki.part_code`,
    ),
    // Who a kit can belong to: only sent to people who may set kits up.
    db.prepare("SELECT id, name FROM users WHERE status = 'active' AND role IN ('tech', 'service') ORDER BY name COLLATE NOCASE"),
  ]);
  const by = new Map<string, Row[]>();
  for (const r of items!.results as Row[]) {
    const missing = Math.max(Math.round((r.should - r.have) * 1000) / 1000, 0);
    (by.get(r.kit_id) ?? by.set(r.kit_id, []).get(r.kit_id)!).push({ part_code: r.part_code, description: r.description ?? null, should: r.should, have: r.have, missing, on_shelves: r.on_shelves });
  }
  return c.json({
    kits: (kits!.results as Row[]).map((k) => {
      const list = by.get(k.id) ?? [];
      return { ...k, items: list, missing: list.filter((i) => i.missing > 0).length };
    }),
    people: has(u, "inventory.adjust") ? people!.results : [],
  });
});

inventory.post("/kits", async (c) => {
  const u = requirePerm(c, "inventory.adjust");
  const db = c.env.DB;
  const b = await body(c);
  let name = text(b.name, 60, "Kit name");
  let userId: string | null = null;
  if (b.user_id !== undefined && b.user_id !== null && b.user_id !== "") {
    const p = typeof b.user_id === "string" ? await db.prepare("SELECT id, name FROM users WHERE id = ? AND status = 'active'").bind(b.user_id).first<{ id: string; name: string }>() : null;
    if (!p) fail(400, "That person wasn't found.");
    userId = p.id;
    name ??= p.name;
  }
  if (!name) fail(400, "Pick whose kit it is, or give it a name.");
  const location = `Kit: ${name}`.slice(0, 60);
  if (await db.prepare("SELECT 1 FROM stock_kits WHERE location = ? AND removed_at IS NULL").bind(location).first()) fail(409, "There is already a kit with that name.");
  const id = randomId();
  await db.prepare("INSERT INTO stock_kits (id, name, location, user_id, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)").bind(id, name, location, userId, now(), u.id).run();
  await audit(db, { userId: u.id, action: "stock.kit.create", targetType: "stock_kit", targetId: id, detail: { name, location }, ip: c.get("ip") });
  return c.json({ id, location });
});

/** Replace a kit's list of what should be in it. */
inventory.put("/kits/:id", async (c) => {
  const u = requirePerm(c, "inventory.adjust");
  const db = c.env.DB;
  const k = await loadKit(db, c.req.param("id"));
  const b = await body(c);
  if (!Array.isArray(b.items) || b.items.length > MAX_KIT_LINES) fail(400, `A kit list can have up to ${MAX_KIT_LINES} parts.`);
  const want = new Map<string, number>();
  for (const raw of b.items as Row[]) {
    const pc = code(raw?.part_code);
    const qty = num(raw?.qty, "Quantity", { positive: true, max: 100_000 }) ?? fail(400, "Quantity is required.");
    want.set(pc, (want.get(pc) ?? 0) + qty);
  }
  await db.batch([
    db.prepare("DELETE FROM stock_kit_items WHERE kit_id = ?").bind(k.id),
    ...[...want].map(([pc, qty]) => db.prepare("INSERT INTO stock_kit_items (kit_id, part_code, qty) VALUES (?, ?, ?)").bind(k.id, pc, qty)),
  ]);
  await audit(db, { userId: u.id, action: "stock.kit.list", targetType: "stock_kit", targetId: k.id, detail: { name: k.name, parts: want.size }, ip: c.get("ip") });
  return c.json({ ok: true, parts: want.size });
});

/** Stop treating a location as a kit. Whatever is in it stays in stock at that location. */
inventory.delete("/kits/:id", async (c) => {
  const u = requirePerm(c, "inventory.adjust");
  const db = c.env.DB;
  const k = await loadKit(db, c.req.param("id"));
  await db.prepare("UPDATE stock_kits SET removed_at = ? WHERE id = ?").bind(now(), k.id).run();
  await audit(db, { userId: u.id, action: "stock.kit.remove", targetType: "stock_kit", targetId: k.id, detail: { name: k.name }, ip: c.get("ip") });
  return c.json({ ok: true });
});

/**
 * Restock a kit from the ordinary shelves: for each part the kit is short of, move what the shelves have
 * (the part's usual shelf first, never from another kit) into the kit. Returns what moved and what is still short.
 */
inventory.post("/kits/:id/restock", async (c) => {
  const u = requirePerm(c, "inventory.edit");
  const db = c.env.DB;
  const k = await loadKit(db, c.req.param("id"));
  const { results: short } = await db.prepare(
    `SELECT ki.part_code, ki.qty - COALESCE((SELECT l.qty FROM stock_levels l WHERE l.part_code = ki.part_code AND l.location = ?), 0) AS missing, i.bin
       FROM stock_kit_items ki LEFT JOIN stock_items i ON i.part_code = ki.part_code WHERE ki.kit_id = ?`,
  ).bind(k.location, k.id).all<{ part_code: string; missing: number; bin: string | null }>();
  const at = now();
  const stmts: D1PreparedStatement[] = [];
  const moved: Row[] = [], still: Row[] = [];
  for (const s of short) {
    let need = Math.round(s.missing * 1000) / 1000;
    if (need <= 0) continue;
    const { results: shelves } = await db.prepare(
      "SELECT location, qty FROM stock_levels WHERE part_code = ? AND qty > 0 AND location NOT IN (SELECT location FROM stock_kits WHERE removed_at IS NULL) ORDER BY (location = ? COLLATE NOCASE) DESC, qty DESC",
    ).bind(s.part_code, s.bin ?? "").all<{ location: string; qty: number }>();
    let got = 0;
    for (const sh of shelves) {
      if (need <= 0) break;
      const take = Math.min(sh.qty, need);
      const pair = randomId();
      stmts.push(
        ...post(db, { part_code: s.part_code, location: sh.location, delta: -take, type: "move", note: `Restock ${k.name}`, pair_id: pair, user: u.id, at }),
        ...post(db, { part_code: s.part_code, location: k.location, delta: take, type: "move", note: `Restock ${k.name}`, pair_id: pair, user: u.id, at }),
      );
      need = Math.round((need - take) * 1000) / 1000;
      got = Math.round((got + take) * 1000) / 1000;
    }
    if (got > 0) moved.push({ part_code: s.part_code, qty: got });
    if (need > 0) still.push({ part_code: s.part_code, qty: need });
  }
  if (stmts.length) {
    try {
      await db.batch(stmts);
    } catch (e) {
      if (belowZero(e)) fail(409, "Someone else just took that stock. Reload and try again.");
      throw e;
    }
    await audit(db, { userId: u.id, action: "stock.kit.restock", targetType: "stock_kit", targetId: k.id, detail: { name: k.name, moved }, ip: c.get("ip") });
  }
  return c.json({ ok: true, moved, still });
});

/** Statements that add `delta` to one shelf and write the ledger row. The CHECK on stock_levels refuses a shelf below zero. */
function post(db: D1Database, m: { part_code: string; location: string; delta: number; type: string; reason?: string | null; note?: string | null; pair_id?: string | null; po_number?: string | null; job_number?: string | null; user: string; at: string }) {
  return [
    // Taking out is an UPDATE: an INSERT of a negative number would trip the CHECK before the shelf's own row is looked at.
    m.delta < 0
      ? db.prepare("UPDATE stock_levels SET qty = ROUND(qty + ?, 3) WHERE part_code = ? AND location = ?").bind(m.delta, m.part_code, m.location)
      : db.prepare("INSERT INTO stock_levels (part_code, location, qty) VALUES (?, ?, ?) ON CONFLICT (part_code, location) DO UPDATE SET qty = ROUND(qty + excluded.qty, 3)").bind(m.part_code, m.location, m.delta),
    db.prepare("INSERT INTO stock_moves (id, at, part_code, location, delta, type, reason, note, pair_id, user_id, po_number, job_number) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(randomId(), m.at, m.part_code, m.location, m.delta, m.type, m.reason ?? null, m.note ?? null, m.pair_id ?? null, m.user, m.po_number ?? null, m.job_number ?? null),
  ];
}

/** Make the part's stock record if there is none yet, naming it from the parts catalog when it is in there. */
function ensureItem(db: D1Database, pc: string, description: string | null, location: string, user: string, at: string) {
  return db.prepare(
    `INSERT INTO stock_items (part_code, description, bin, created_at, updated_at, updated_by)
     VALUES (?, COALESCE(?, (SELECT NULLIF(name_en, '') FROM catalog_parts WHERE code = ?)), ?, ?, ?, ?) ON CONFLICT (part_code) DO NOTHING`,
  ).bind(pc, description, pc, location, at, at, user);
}

const belowZero = (e: unknown) => /CHECK constraint/i.test(String(e));

/** Put stock in, take it out, move it between shelves, or correct a count. */
inventory.post("/move", async (c) => {
  const b = await body(c);
  const type = String(b.type);
  if (!["receive", "issue", "move", "adjust"].includes(type)) fail(400, "Pick what you are doing.");
  const u = requirePerm(c, type === "adjust" ? "inventory.adjust" : "inventory.edit");
  const db = c.env.DB;
  const pc = code(b.part_code);
  const location = shelf(b.location);
  const note = text(b.note, 500, "Note");
  const reason = text(b.reason, 80, "Reason");
  // Parts checked out by hand are for a PO or a job (Aaron, 2026-12-01). Scrapping is not a check-out.
  const po = type === "issue" ? text(b.po_number, 60, "PO number") : null;
  const job = type === "issue" ? text(b.job_number, 60, "Job number") : null;
  if (type === "issue" && reason !== "Scrapped" && !po && !job) fail(400, "Type the PO number or the job number these parts are for.");
  const at = now();
  const have = await db.prepare("SELECT qty FROM stock_levels WHERE part_code = ? AND location = ?").bind(pc, location).first<{ qty: number }>();
  const onShelf = have?.qty ?? 0;
  const exists = await db.prepare("SELECT 1 FROM stock_items WHERE part_code = ?").bind(pc).first();
  if (!exists && type !== "receive" && type !== "adjust") fail(404, "That part is not in stock.");
  const stmts: D1PreparedStatement[] = [ensureItem(db, pc, text(b.description, 300, "Description"), location, u.id, at)];
  let detail: Row;
  if (type === "adjust") {
    const counted = num(b.qty, "Counted quantity") ?? fail(400, "Counted quantity is required.");
    if (!reason) fail(400, "Pick a reason for the correction.");
    const delta = Math.round((counted - onShelf) * 1000) / 1000;
    if (delta === 0) return c.json({ ok: true, on_shelf: onShelf });
    stmts.push(...post(db, { part_code: pc, location, delta, type, reason, note, user: u.id, at }));
    detail = { type, location, from: onShelf, to: counted, reason };
  } else {
    const qty = num(b.qty, "Quantity", { positive: true }) ?? fail(400, "Quantity is required.");
    if (type !== "receive" && qty > onShelf) fail(400, `Only ${onShelf} on shelf ${location}. To fix a wrong count, correct the count first.`);
    if (type === "move") {
      const to = shelf(b.to_location, "New shelf");
      if (to.toLowerCase() === location.toLowerCase()) fail(400, "Pick a different shelf to move to.");
      const pair = randomId();
      stmts.push(...post(db, { part_code: pc, location, delta: -qty, type, note, pair_id: pair, user: u.id, at }), ...post(db, { part_code: pc, location: to, delta: qty, type, note, pair_id: pair, user: u.id, at }));
      detail = { type, from: location, to, qty };
    } else {
      stmts.push(...post(db, { part_code: pc, location, delta: type === "receive" ? qty : -qty, type, reason, note, po_number: po, job_number: job, user: u.id, at }));
      detail = { type, location, qty, reason, ...(po ? { po_number: po } : {}), ...(job ? { job_number: job } : {}) };
    }
  }
  try {
    await db.batch(stmts);
  } catch (e) {
    if (belowZero(e)) fail(409, "Someone else just took that stock. Reload and try again.");
    throw e;
  }
  await audit(db, { userId: u.id, action: "stock.move", targetType: "stock_item", targetId: pc, detail, ip: c.get("ip") });
  return c.json({ ok: true });
});

/** Change a part's stock details: description, usual shelf, reorder point and quantity, cost, notes, kept in stock. */
inventory.patch("/part/:code", async (c) => {
  const u = requirePerm(c, "inventory.adjust");
  const pc = code(c.req.param("code"));
  const b = await body(c);
  const before = await c.env.DB.prepare("SELECT * FROM stock_items WHERE part_code = ?").bind(pc).first<Row>();
  if (!before) fail(404, "Not found.");
  const set: Row = {};
  if ("description" in b) set.description = text(b.description, 300, "Description");
  if ("bin" in b) set.bin = text(b.bin, 60, "Usual shelf");
  if ("notes" in b) set.notes = text(b.notes, 2000, "Notes");
  if ("reorder_point" in b) set.reorder_point = num(b.reorder_point, "Reorder point");
  if ("reorder_qty" in b) set.reorder_qty = num(b.reorder_qty, "Reorder quantity");
  if ("active" in b) set.active = b.active === false || b.active === 0 ? 0 : 1;
  if ("unit_cost" in b && has(u, "inventory.prices")) set.unit_cost = num(b.unit_cost, "Cost each", { max: 10_000_000 });
  const keys = Object.keys(set).filter((k) => (before[k] ?? null) !== (set[k] ?? null));
  if (!keys.length) return c.json({ ok: true });
  await c.env.DB.prepare(`UPDATE stock_items SET ${keys.map((k) => `${k} = ?, `).join("")}updated_at = ?, updated_by = ? WHERE part_code = ?`).bind(...keys.map((k) => set[k] ?? null), now(), u.id, pc).run();
  const changes = Object.fromEntries(keys.map((k) => [k, k === "unit_cost" ? [null, "changed"] : [before[k] ?? null, set[k] ?? null]]));
  await audit(c.env.DB, { userId: u.id, action: "stock.item", targetType: "stock_item", targetId: pc, detail: { changes }, ip: c.get("ip") });
  return c.json({ ok: true });
});

/**
 * Bring in a stock list (the opening stock, or a full recount): each row sets what is on one shelf for
 * one part. The difference from what the portal had goes into the ledger as Opening stock.
 */
inventory.post("/import", async (c) => {
  const u = requirePerm(c, "inventory.adjust");
  const prices = has(u, "inventory.prices");
  const b = await body(c);
  if (!Array.isArray(b.rows) || !b.rows.length) fail(400, "The list is empty.");
  if (b.rows.length > MAX_IMPORT) fail(400, `A list can have up to ${MAX_IMPORT} lines. Split it in two.`);
  const db = c.env.DB;
  const at = now();
  const seen = new Set<string>();
  const rows = (b.rows as Row[]).map((r, i) => {
    const what = (s: string) => `Line ${i + 1}: ${s}`;
    if (!r || typeof r !== "object") fail(400, what("is empty."));
    const pc = code(r.part_code);
    const location = text(r.location, 60, what("shelf")) ?? "Main";
    const key = `${pc}|${location.toLowerCase()}`;
    if (seen.has(key)) fail(400, what(`${pc} is on shelf ${location} twice.`));
    seen.add(key);
    return {
      pc, location, qty: num(r.qty, what("quantity")) ?? fail(400, what("quantity is required.")),
      description: text(r.description, 300, what("description")), reorder_point: num(r.reorder_point, what("reorder point")), reorder_qty: num(r.reorder_qty, what("reorder quantity")),
      unit_cost: prices ? num(r.unit_cost, what("cost"), { max: 10_000_000 }) : null,
    };
  });
  const levels = new Map<string, number>();
  for (const l of (await db.prepare("SELECT part_code, location, qty FROM stock_levels").all<{ part_code: string; location: string; qty: number }>()).results) levels.set(`${l.part_code.toUpperCase()}|${l.location.toLowerCase()}`, l.qty);
  let changed = 0;
  const stmts: D1PreparedStatement[] = [];
  for (const r of rows) {
    stmts.push(ensureItem(db, r.pc, r.description, r.location, u.id, at));
    stmts.push(db.prepare("UPDATE stock_items SET description = COALESCE(?, description), reorder_point = COALESCE(?, reorder_point), reorder_qty = COALESCE(?, reorder_qty), unit_cost = COALESCE(?, unit_cost), active = 1, updated_at = ?, updated_by = ? WHERE part_code = ?")
      .bind(r.description, r.reorder_point, r.reorder_qty, r.unit_cost, at, u.id, r.pc));
    const delta = Math.round((r.qty - (levels.get(`${r.pc}|${r.location.toLowerCase()}`) ?? 0)) * 1000) / 1000;
    if (delta !== 0) {
      changed++;
      stmts.push(...post(db, { part_code: r.pc, location: r.location, delta, type: "opening", user: u.id, at }));
    }
  }
  for (let i = 0; i < stmts.length; i += 80) await db.batch(stmts.slice(i, i + 80));
  await audit(db, { userId: u.id, action: "stock.import", targetType: "stock_item", detail: { lines: rows.length, changed }, ip: c.get("ip") });
  return c.json({ ok: true, lines: rows.length, changed });
});

/**
 * Stock count, one shelf at a time. GET lists what the portal has on the shelf (and the parts that
 * usually live there); POST takes what was counted and corrects each part that differs, as "Counted".
 * A part left out of the count is not touched.
 */
inventory.get("/count", async (c) => {
  requirePerm(c, "inventory.adjust");
  const location = shelf(c.req.query("shelf"));
  const { results } = await c.env.DB.prepare(
    `SELECT i.part_code, i.description, COALESCE(l.qty, 0) AS qty
       FROM stock_items i LEFT JOIN stock_levels l ON l.part_code = i.part_code AND l.location = ?1 COLLATE NOCASE
      WHERE l.qty > 0 OR (i.active = 1 AND i.bin = ?1 COLLATE NOCASE)
      ORDER BY i.part_code LIMIT ${MAX_COUNT_LINES}`,
  ).bind(location).all<Row>();
  return c.json({ shelf: location, lines: results });
});

inventory.post("/count", async (c) => {
  const u = requirePerm(c, "inventory.adjust");
  const b = await body(c);
  const db = c.env.DB;
  const typed = shelf(b.location);
  if (!Array.isArray(b.lines) || !b.lines.length) fail(400, "Type what you counted for at least one part.");
  if (b.lines.length > MAX_COUNT_LINES) fail(400, `A count can have up to ${MAX_COUNT_LINES} parts. Count the shelf in two halves.`);
  const note = text(b.note, 500, "Note");
  const seen = new Set<string>();
  const lines = (b.lines as Row[]).map((r) => {
    if (!r || typeof r !== "object") fail(400, "A line is empty.");
    const pc = code(r.part_code);
    if (seen.has(pc)) fail(400, `${pc} is in the count twice.`);
    seen.add(pc);
    return { pc, qty: num(r.qty, `Counted quantity of ${pc}`) ?? fail(400, `Counted quantity of ${pc} is required.`), description: text(r.description, 300, "Description") };
  });
  // Shelf names are matched without regard to capitals, and the spelling already in use is kept.
  const { results: have } = await db.prepare("SELECT part_code, location, qty FROM stock_levels WHERE location = ? COLLATE NOCASE").bind(typed).all<{ part_code: string; location: string; qty: number }>();
  const location = have[0]?.location ?? typed;
  const onShelf = new Map(have.map((l) => [l.part_code.toUpperCase(), l.qty]));
  const at = now();
  const stmts: D1PreparedStatement[] = [];
  const differences: { part_code: string; from: number; to: number }[] = [];
  for (const l of lines) {
    const from = onShelf.get(l.pc) ?? 0;
    const delta = Math.round((l.qty - from) * 1000) / 1000;
    if (delta === 0) continue;
    stmts.push(ensureItem(db, l.pc, l.description, location, u.id, at), ...post(db, { part_code: l.pc, location, delta, type: "adjust", reason: "Counted", note, user: u.id, at }));
    differences.push({ part_code: l.pc, from, to: l.qty });
  }
  try {
    for (let i = 0; i < stmts.length; i += 90) await db.batch(stmts.slice(i, i + 90)); // 3 statements per part, kept together
  } catch (e) {
    if (belowZero(e)) fail(409, "Someone else just took that stock. Reload and try again.");
    throw e;
  }
  await audit(db, { userId: u.id, action: "stock.count", targetType: "stock_item", detail: { location, counted: lines.length, changed: differences.length }, ip: c.get("ip") });
  return c.json({ ok: true, counted: lines.length, changed: differences.length, differences });
});
