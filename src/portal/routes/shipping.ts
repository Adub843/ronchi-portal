// Shipping and receiving (Aaron, 2026-11-25): everything going out of Ronchi America and everything
// coming in, in one list. The fields, steps and carrier list are in src/shared/shipping.ts.
//
// Out: make a shipment (often from a parts order, change-part order or job, which fills in the customer,
// address and packing list), pack it, mark it shipped with the tracking numbers, then delivered.
// In: make an expected receipt (parts from Italy, a supplier PO, a customer return, sample bottles),
// then check items in as they arrive, a bit at a time if needed, noting the shelf or bin and any damage.
//
// The rest of the portal hears about it: shipping a change-part order fills the order's ship date
// (and status), receiving a customer's samples fills "samples received", and the parts order, change-part
// order, job and machine pages list their shipments. Parts orders read these tables themselves.
//
// Who: shipping.view to look (all staff by default), shipping.edit to change. The whole section can be
// switched off in the admin controls (section "shipping").
import { Hono, type Context } from "hono";
import { isOpen, isShipped } from "../../shared/change-parts";
import { randomId } from "../../shared/crypto";
import { cleanName, fileInfo, fileProblem, MAX_FILES_PER_MESSAGE, MAX_MESSAGE_BYTES } from "../../shared/files";
import {
  cleanCustomsLine, cleanPackages, DONE_STATUSES, EXPORT_REASONS, INCOTERMS, type CustomsLine, firstStatus, FREIGHT_OPTIONS, isCarrier, isDirection, isKindFor, isMode, isProblem, isSource, isStatusFor,
  MAX_LINES, nextNumber, nextRma, isReturnOutcome, isSampleEnd, landedCosts, packageTotals, receiveStatus, SHIP_MAX, SHIP_TEXT_FIELDS, trackingLinks, type Direction, type Package, type Source,
} from "../../shared/shipping";
import type { AppEnv, SessionUser } from "../env";
import { partsOrdersOnShipment, syncPartsOrdersForShipment } from "./parts-orders";
import { audit, now } from "../lib/db";
import { body, fail, has, requirePerm } from "../lib/http";
import { isEmail } from "../lib/mail";
import { serveFile } from "../lib/serve-file";
import { stockForShipment } from "../lib/stock";
import { loadSettings } from "../lib/settings-store";

export const shipping = new Hono<AppEnv>();

interface ShipmentRow {
  id: string; number: string; direction: Direction; kind: string; status: string; party: string; machine: string | null;
  carrier: string | null; tracking: string | null; packages: string; freight_options: string; source_type: string | null; source_id: string | null;
  shipped_date: string | null; done_date: string | null; revision: number; [k: string]: unknown;
}
interface LineRow { id: string; line_no: number; part_code: string | null; description: string; qty: number; qty_received: number; bin: string | null; hold: number; hold_note: string | null; source_type: string | null; source_id: string | null }

const LABELS: Record<string, string> = {
  party: "Customer or supplier", machine: "Machine", reference: "Reference", address: "Address", origin: "Ship from",
  contact_name: "Contact name", contact_phone: "Contact phone", contact_email: "Contact email", carrier_other: "Carrier name",
  service: "Service", tracking: "Tracking numbers", vessel: "Vessel or flight", container: "Container", broker: "Customs broker", bol_number: "Bill of lading number", freight_class: "Freight class",
  problem_note: "Problem note", notes: "Notes", return_reason: "Reason for the return", return_of: "Original shipment number", sample_location: "Where the samples are kept",
};
const MULTI_LINE = new Set(["address", "origin", "tracking", "problem_note", "notes", "return_reason"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const today = () => now().slice(0, 10);
const marks = (n: number) => Array.from({ length: n }, () => "?").join(",");
const isDuplicate = (e: unknown) => /UNIQUE/i.test(String((e as Error)?.message ?? e));
/** Added to a line's change so it only applies if the shipment's own save went through (bind: id, revision + 1). */
const guard = "AND (SELECT revision FROM shipments WHERE id = ?) = ?";
const STALE = "Someone else changed this shipment while you were editing. Reload to see their changes.";

function parseJson<T>(text: string | null | undefined, fallback: T): T {
  try {
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
}
const toShipment = (r: ShipmentRow) => ({ ...r, packages: parseJson<Package[]>(r.packages, []), freight_options: parseJson<string[]>(r.freight_options, []) });

/** Check and tidy the typed fields for a shipment going `direction`. Only fields present in `b` come back. */
function clean(b: Record<string, unknown>, direction: Direction) {
  const f: Record<string, string | number | null> = {};
  for (const k of SHIP_TEXT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) continue;
    const raw = b[k];
    if (raw !== null && raw !== undefined && typeof raw !== "string") fail(400, `${LABELS[k]} must be text.`);
    let v = (raw ?? "").replace(/\r\n/g, "\n").trim();
    if (!MULTI_LINE.has(k)) v = v.replace(/\s+/g, " ");
    if (v.length > SHIP_MAX[k]) fail(400, `${LABELS[k]} is too long (limit ${SHIP_MAX[k]} characters).`);
    if (k === "machine") v = v.toUpperCase();
    if (k === "contact_email" && v && !isEmail(v)) fail(400, "The contact email doesn't look right.");
    f[k] = v || null;
  }
  if ("party" in f && !f.party) fail(400, direction === "out" ? "Who is it going to? Customer is required." : "Who is it coming from? Supplier or sender is required.");
  if (b.kind !== undefined) {
    if (!isKindFor(direction, b.kind)) fail(400, "Pick what kind of shipment it is from the list.");
    f.kind = b.kind as string;
  }
  if (b.status !== undefined) {
    if (!isStatusFor(direction, b.status)) fail(400, "That step doesn't fit this shipment.");
    f.status = b.status;
  }
  if (b.carrier !== undefined) {
    if (b.carrier !== null && b.carrier !== "" && !isCarrier(b.carrier)) fail(400, "Pick the carrier from the list.");
    f.carrier = (b.carrier as string) || null;
  }
  if (b.return_outcome !== undefined) {
    if (b.return_outcome !== null && b.return_outcome !== "" && !isReturnOutcome(b.return_outcome)) fail(400, "Pick what was decided from the list.");
    f.return_outcome = (b.return_outcome as string) || null;
  }
  if (b.sample_done !== undefined) {
    if (b.sample_done !== null && b.sample_done !== "" && !isSampleEnd(b.sample_done)) fail(400, "Pick returned or disposed of.");
    f.sample_done = (b.sample_done as string) || null;
  }
  if ("return_of" in f && f.return_of) f.return_of = String(f.return_of).toUpperCase();
  for (const k of ["planned_date", "shipped_date", "done_date", "sample_due"] as const) {
    if (b[k] === undefined) continue;
    if (b[k] !== null && b[k] !== "" && (typeof b[k] !== "string" || !DAY.test(b[k] as string))) fail(400, "Use the date picker for dates.");
    f[k] = (b[k] as string) || null;
  }
  if (b.mode !== undefined) {
    if (b.mode !== null && b.mode !== "" && !isMode(b.mode)) fail(400, "Pick how it travels from the list.");
    f.mode = (b.mode as string) || null;
  }
  if (b.problem !== undefined) {
    if (b.problem !== null && b.problem !== "" && !isProblem(b.problem)) fail(400, "Pick the problem from the list.");
    f.problem = (b.problem as string) || null;
  }
  if (b.packages !== undefined) {
    try {
      f.packages = JSON.stringify(cleanPackages(b.packages));
    } catch (e) {
      fail(400, (e as Error).message);
    }
  }
  if (b.freight_options !== undefined) {
    if (!Array.isArray(b.freight_options) || b.freight_options.some((o) => !(FREIGHT_OPTIONS as readonly string[]).includes(o as string))) fail(400, "Pick freight extras from the list.");
    f.freight_options = JSON.stringify([...new Set(b.freight_options as string[])]);
  }
  return f;
}

/** The packing list (out) or what is expected (in). Existing lines keep what was already received. */
function cleanLines(value: unknown): { id: string | null; part_code: string | null; description: string; qty: number; source_type: string | null; source_id: string | null }[] {
  if (!Array.isArray(value)) fail(400, "The list of items must be a list.");
  if (value.length > MAX_LINES) fail(400, `Up to ${MAX_LINES} items in one shipment.`);
  return value.map((raw) => {
    const l = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
    const description = text(l.description, 300) || text(l.part_code, 80);
    if (!description) fail(400, "Each item needs a description or part number.");
    const qty = Number(l.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 100_000) fail(400, "Each item's quantity must be a whole number from 1 up.");
    const st = l.source_type === "parts_order_line" && typeof l.source_id === "string" && l.source_id.length <= 64 ? l.source_id : null;
    return { id: typeof l.id === "string" ? l.id : null, part_code: text(l.part_code, 80) || null, description, qty, source_type: st ? "parts_order_line" : null, source_id: st };
  });
}

async function tableExists(db: D1Database, name: string) {
  return !!(await db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").bind(name).first());
}

/** What a shipment can be for, read from that part of the portal, or null when it doesn't exist. */
async function loadSource(db: D1Database, type: Source, id: string): Promise<Record<string, any> | null> {
  if (type === "cp_order") return db.prepare("SELECT * FROM cp_orders WHERE id = ? AND removed_at IS NULL").bind(id).first();
  if (type === "job") return db.prepare("SELECT * FROM jobs WHERE id = ?").bind(id).first();
  if (!(await tableExists(db, "parts_orders"))) return null;
  const order = await db.prepare("SELECT * FROM parts_orders WHERE id = ?").bind(id).first<Record<string, any>>();
  if (!order || order.removed_at) return null;
  const lines = (await tableExists(db, "parts_order_lines"))
    ? (await db.prepare(
        `SELECT p.*, (SELECT COALESCE(SUM(l.qty), 0) FROM shipment_lines l JOIN shipments s ON s.id = l.shipment_id
                       WHERE l.source_type = 'parts_order_line' AND l.source_id = p.id AND s.direction = 'out' AND s.removed_at IS NULL AND s.status != 'cancelled') AS already
           FROM parts_order_lines p WHERE p.order_id = ? ORDER BY p.line_no`,
      ).bind(id).all<Record<string, any>>()).results
    : [];
  return { ...order, lines };
}

/**
 * Who may see the thing a shipment is for (each part of the portal keeps its own rules, and a section
 * switched off takes these away). Without it, a person sees that a shipment is for an order, not which one.
 */
const SOURCE_PERM: Record<Source, string> = { cp_order: "orders.view", job: "jobs.view", parts_order: "partsorders.view" };
const mayRead = (u: SessionUser, type: Source) => has(u, SOURCE_PERM[type] as never);

/**
 * Lines tied to parts order lines: the person must be allowed to see parts orders, and every line id must
 * be a real line of a parts order that isn't removed. Shipping those lines moves the order forward.
 */
async function checkPartsLinks(db: D1Database, u: SessionUser, lines: { source_id: string | null }[], shipmentId?: string) {
  // Links already on this shipment were checked when they were added, so anyone shipping can keep them.
  const had = shipmentId
    ? new Set((await db.prepare("SELECT source_id FROM shipment_lines WHERE shipment_id = ? AND source_id IS NOT NULL").bind(shipmentId).all<{ source_id: string }>()).results.map((r) => r.source_id))
    : new Set<string>();
  const ids = [...new Set(lines.map((l) => l.source_id).filter((x): x is string => !!x && !had.has(x)))];
  if (!ids.length) return;
  if (!mayRead(u, "parts_order")) fail(403, "Your role doesn't allow shipping parts orders.");
  const r = await db.prepare(`SELECT COUNT(*) AS n FROM parts_order_lines p JOIN parts_orders o ON o.id = p.order_id WHERE o.removed_at IS NULL AND p.id IN (${marks(ids.length)})`).bind(...ids).first<{ n: number }>();
  if ((r?.n ?? 0) !== ids.length) fail(400, "One of the items isn't on that parts order any more. Reload and try again.");
}

/** A short name for what a shipment is for: "Job J-1042", "Acme · 38 mm star wheels", "PO-2026-0001". */
function sourceLabel(type: Source, src: Record<string, any>): string {
  if (type === "job") return `Job ${src.job_number}`;
  if (type === "cp_order") return [src.customer, src.part].filter(Boolean).join(" · ");
  return src.seq ? `P-${src.seq}` : "Parts order";
}

async function loadShipment(db: D1Database, id: string): Promise<ShipmentRow> {
  const s = await db.prepare("SELECT * FROM shipments WHERE id = ? AND removed_at IS NULL").bind(id).first<ShipmentRow>();
  if (!s) fail(404, "Not found.");
  return s;
}

/**
 * Tell the change-part order this shipment is for: shipping change parts fills its ship date and moves an
 * open order to Shipped; shipping or receiving samples fills the samples dates. Only empty fields are filled,
 * so nothing anyone typed is overwritten. Written to the order's history like any other change.
 */
async function tellChangePartOrder(c: Context<AppEnv>, s: ShipmentRow, u: SessionUser, event: "shipped" | "received") {
  if (s.source_type !== "cp_order" || !s.source_id) return;
  const db = c.env.DB;
  if ((await loadSettings(db)).sections.changeParts === false) return; // Change parts switched off: leave its orders alone
  const o = await db.prepare("SELECT * FROM cp_orders WHERE id = ? AND removed_at IS NULL").bind(s.source_id).first<Record<string, any>>();
  if (!o || o.phase === "sale") return; // a sale not yet sold isn't an order to ship
  const set: Record<string, string> = {};
  if (s.kind === "samples") {
    const k = event === "shipped" ? "samples_shipped" : "samples_received";
    if (!o[k]) set[k] = today();
  } else if (event === "shipped" && s.direction === "out") {
    if (!o.ship_date) set.ship_date = today();
    // Only an order not yet shipped moves on; later steps (dry fit, waiting on approval) stay where they are.
    if (isOpen(o.status) && !isShipped(o.status)) set.status = "Shipped to customer";
  }
  const keys = Object.keys(set);
  if (!keys.length) return;
  const r = await db.prepare(`UPDATE cp_orders SET ${keys.map((k) => `${k} = ?`).join(", ")}, revision = revision + 1, updated_by = ?, updated_at = ? WHERE id = ? AND revision = ?`)
    .bind(...keys.map((k) => set[k]), u.id, now(), o.id, o.revision).run();
  if (!r.meta.changes) return;
  await audit(db, { userId: u.id, action: "cp_order.update", targetType: "cp_order", targetId: o.id, detail: { changes: Object.fromEntries(keys.map((k) => [k, [o[k] ?? null, set[k]]])), by: `shipment ${s.number}` }, ip: c.get("ip") });
}

// ---- Lists ----

shipping.get("/", async (c) => {
  const u = requirePerm(c, "shipping.view");
  const where = ["s.removed_at IS NULL"];
  const args: unknown[] = [];
  const direction = c.req.query("direction");
  if (isDirection(direction)) where.push("s.direction = ?"), args.push(direction);
  const view = c.req.query("view") ?? "all";
  const done = [...DONE_STATUSES];
  if (view === "open") where.push(`s.status NOT IN (${marks(done.length)})`), args.push(...done);
  if (view === "done") where.push(`s.status IN (${marks(done.length)})`), args.push(...done);
  if (view === "week") {
    // Open work planned up to the day asked for (the page sends six days from today), late ones included.
    const until = c.req.query("until") ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) fail(400, "Say which day the week ends.");
    where.push(`s.status NOT IN (${marks(done.length)}) AND s.planned_date IS NOT NULL AND s.planned_date <= ?`), args.push(...done, until);
  }
  if (view === "problems") where.push("s.problem IS NOT NULL");
  if (view === "hold") where.push("s.id IN (SELECT shipment_id FROM shipment_lines WHERE hold = 1)");
  const status = c.req.query("status");
  if (status) where.push("s.status = ?"), args.push(status);
  const machine = c.req.query("machine");
  if (machine) where.push("s.machine = ?"), args.push(machine.trim().toUpperCase());
  // What it's for: ?link=cp_order:<id> or ?source=cp_order&id=<id>
  const link = c.req.query("link")?.split(":") ?? [c.req.query("source"), c.req.query("id")];
  if (link[0] && link[1]) {
    if (!isSource(link[0])) fail(400, "Unknown link.");
    where.push("s.source_type = ? AND s.source_id = ?"), args.push(link[0], link[1]);
  }
  const q = (c.req.query("q") ?? "").trim().slice(0, 100);
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
    const cols = ["s.number", "s.party", "s.machine", "s.reference", "s.tracking", "s.bol_number", "s.address", "s.rma_number"];
    where.push(`(${cols.map((col) => `${col} LIKE ? ESCAPE '\\'`).join(" OR ")} OR s.id IN (SELECT shipment_id FROM shipment_lines WHERE part_code LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\'))`);
    args.push(...cols.map(() => like), like, like);
  }
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.number, s.direction, s.kind, s.status, s.party, s.machine, s.reference, s.carrier, s.carrier_other, s.tracking,
            s.packages, s.planned_date, s.shipped_date, s.done_date, s.problem, s.source_type, s.source_id, s.updated_at,
            s.rma_number, s.return_outcome, s.sample_due, s.sample_done,
            (SELECT COUNT(*) FROM shipment_lines l WHERE l.shipment_id = s.id) AS lines,
            (SELECT COUNT(*) FROM shipment_files f WHERE f.shipment_id = s.id AND f.deleted_at IS NULL) AS files,
            m.id AS machine_id
       FROM shipments s LEFT JOIN machines m ON m.serial = s.machine
      WHERE ${where.join(" AND ")}
      ORDER BY CASE WHEN s.status IN (${marks(done.length)}) THEN 1 ELSE 0 END, COALESCE(s.planned_date, '9999') ASC, s.updated_at DESC LIMIT 2000`,
  ).bind(...args, ...done).all<ShipmentRow & { lines: number; files: number }>();
  // How much is waiting at each step (open work only, both directions), for the counters at the top.
  // One small query over open shipments only (finished ones are never counted), using the status index.
  // Skipped for the short lists on an order, job or machine page, which show no counters.
  const { results: counted } = link[0] || machine ? { results: [] as { status: string; n: number; problems: number; held: number }[] } : await c.env.DB.prepare(
    `SELECT status, COUNT(*) AS n, SUM(problem IS NOT NULL) AS problems,
            SUM(EXISTS (SELECT 1 FROM shipment_lines l WHERE l.shipment_id = shipments.id AND l.hold = 1)) AS held
       FROM shipments WHERE status NOT IN ('delivered','received','cancelled') AND removed_at IS NULL GROUP BY status`,
  ).all<{ status: string; n: number; problems: number; held: number }>();
  const problems = { n: counted.reduce((a, r) => a + (r.problems ?? 0), 0) };
  const held = { n: counted.reduce((a, r) => a + (r.held ?? 0), 0) };
  const counts: Record<string, number> = { to_pack: 0, packed: 0, shipped: 0, expected: 0, arrived: 0, partly_received: 0, on_hold: 0, problems: problems?.n ?? 0, hold: held?.n ?? 0 };
  for (const r of counted) if (r.status in counts) counts[r.status] = r.n;
  // Orders that can ship now and have no shipment yet (only the kinds this person may see).
  if (!(link[0] || machine)) counts.waiting = (await waitingOrders(c.env.DB, u)).filter((o) => o.ready).length;
  return c.json({
    shipments: results.map((s) => {
      const { packages, ...rest } = s;
      return { ...rest, pieces: packageTotals(parseJson<Package[]>(packages, [])).pieces, trackingLinks: trackingLinks(s.carrier, s.tracking) };
    }),
    counts,
  });
});

/** Give a customer return its RMA number, once. Two saves at the same moment: the second takes the next one. */
async function giveRma(db: D1Database, id: string): Promise<void> {
  const year = Number(now().slice(0, 4));
  const prefix = `RMA-${year}-`;
  for (let attempt = 0; attempt < 5; attempt++) {
    const top = await db.prepare("SELECT rma_number FROM shipments WHERE rma_number >= ? AND rma_number < ? ORDER BY length(rma_number) DESC, rma_number DESC LIMIT 1").bind(prefix, prefix + "~").first<{ rma_number: string }>();
    try {
      await db.prepare("UPDATE shipments SET rma_number = ? WHERE id = ? AND rma_number IS NULL AND direction = 'in' AND kind = 'return'").bind(nextRma(year, top?.rma_number ?? null), id).run();
      return;
    } catch (e) {
      if (!isDuplicate(e) || attempt === 4) throw e;
    }
  }
}

/**
 * Orders waiting to ship: confirmed spare parts orders with something still to send, and change-part
 * orders that have no outgoing shipment yet. Each kind shows only to people who may see those orders,
 * and no money is read. "ready" marks the ones that can go now; the rest are still being sourced or built.
 */
interface WaitingRow { type: "parts_order" | "cp_order"; id: string; label: string; customer: string; machine: string | null; status: string; ready: boolean; needed_by: string | null; items: number; priority: string | null }
async function waitingOrders(db: D1Database, u: SessionUser): Promise<WaitingRow[]> {
  const out: WaitingRow[] = [];
  const live = "s.direction = 'out' AND s.removed_at IS NULL AND s.status != 'cancelled'";
  if (mayRead(u, "parts_order") && (await tableExists(db, "parts_orders")) && (await tableExists(db, "parts_order_lines"))) {
    const { results } = await db.prepare(
      `SELECT o.id, o.seq, o.customer, o.machine, o.status, o.priority, COALESCE(o.promised, o.needed_by) AS needed_by,
              (SELECT COUNT(*) FROM parts_order_lines p WHERE p.order_id = o.id AND p.drop_ship = 0
                  AND p.qty > (SELECT COALESCE(SUM(l.qty), 0) FROM shipment_lines l JOIN shipments s ON s.id = l.shipment_id
                                WHERE l.source_type = 'parts_order_line' AND l.source_id = p.id AND ${live})) AS items,
              (SELECT COUNT(*) FROM parts_order_lines p WHERE p.order_id = o.id) AS all_lines,
              (SELECT COUNT(*) FROM shipments s WHERE s.source_type = 'parts_order' AND s.source_id = o.id AND ${live}) AS ships
         FROM parts_orders o WHERE o.removed_at IS NULL AND o.status IN ('ordered','sourcing','ready') LIMIT 500`,
    ).all<Record<string, any>>();
    for (const o of results) {
      // Something still to send, or an order with no lines typed and no shipment made for it yet.
      if (!(o.items > 0 || (o.all_lines === 0 && o.ships === 0))) continue;
      out.push({ type: "parts_order", id: o.id, label: o.seq ? `P-${o.seq}` : "Parts order", customer: o.customer ?? "", machine: o.machine ?? null, status: o.status, ready: o.status === "ready", needed_by: o.needed_by ?? null, items: o.items, priority: o.priority ?? null });
    }
  }
  if (mayRead(u, "cp_order")) {
    const { results } = await db.prepare(
      `SELECT o.id, o.customer, o.machine, o.part, o.status, o.ship_date FROM cp_orders o
        WHERE o.removed_at IS NULL AND o.phase = 'order'
          AND NOT EXISTS (SELECT 1 FROM shipments s WHERE s.source_type = 'cp_order' AND s.source_id = o.id AND ${live}) LIMIT 2000`,
    ).all<Record<string, any>>();
    for (const o of results) {
      const st = String(o.status ?? "").trim();
      if (!isOpen(st) || isShipped(st) || /^on hold/i.test(st)) continue;
      out.push({ type: "cp_order", id: o.id, label: String(o.part ?? "Change parts").slice(0, 120), customer: o.customer ?? "", machine: o.machine ?? null, status: st || "Open", ready: /^(ready to ship|shipping)\b/i.test(st), needed_by: DAY_RE.test(o.ship_date ?? "") ? o.ship_date : null, items: 1, priority: null });
    }
  }
  const rank = (r: WaitingRow) => (r.ready ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b) || (a.needed_by ?? "9999").localeCompare(b.needed_by ?? "9999") || a.customer.localeCompare(b.customer));
}
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

shipping.get("/waiting", async (c) => {
  const u = requirePerm(c, "shipping.view");
  return c.json({ orders: await waitingOrders(c.env.DB, u) });
});

/**
 * What a new shipment starts with: the ship-from address of the last outgoing one, and, when it's for a
 * parts order, change-part order or job (?source=job&id=...), that customer, machine, address and items.
 */
shipping.get("/prefill", async (c) => {
  const u = requirePerm(c, "shipping.edit");
  const db = c.env.DB;
  const last = await db.prepare("SELECT origin FROM shipments WHERE direction = 'out' AND origin IS NOT NULL AND removed_at IS NULL ORDER BY created_at DESC LIMIT 1").first<{ origin: string }>();
  const out: Record<string, unknown> = { origin: last?.origin ?? null };
  const type = c.req.query("source");
  const id = c.req.query("id");
  if (!type || !id) return c.json(out);
  if (!isSource(type)) fail(400, "Unknown link.");
  if (!mayRead(u, type)) fail(403, "Your role doesn't allow this.");
  const src = await loadSource(db, type, id);
  if (!src) fail(404, "Not found.");
  out.source_type = type;
  out.source_id = id;
  out.direction = "out";
  if (type === "cp_order") {
    Object.assign(out, { kind: "change_parts", party: src.customer, machine: src.machine, reference: src.customer_po ?? src.ra_po ?? null, label: sourceLabel(type, src) });
    if (src.part) out.lines = [{ part_code: null, description: String(src.part).slice(0, 300), qty: 1 }];
  } else if (type === "job") {
    Object.assign(out, { kind: "spare_parts", party: src.customer, machine: src.machine, address: src.location, contact_name: src.contact_name, contact_phone: src.contact_phone, contact_email: src.contact_email, reference: src.job_number, label: sourceLabel(type, src) });
  } else {
    Object.assign(out, {
      kind: "spare_parts", party: src.customer, machine: src.machine ?? null, address: src.ship_to ?? null, reference: src.customer_po ?? (src.seq ? `P-${src.seq}` : null), label: sourceLabel(type, src),
      // Only what is still to ship: each line's quantity less what is already on other shipments.
      lines: (src.lines as Record<string, any>[])
        .map((l) => ({ part_code: l.part_code ?? null, description: String(l.description ?? l.part_code ?? "Part").slice(0, 300), qty: Math.ceil(Number(l.qty) - Number(l.already ?? 0)), source_type: "parts_order_line", source_id: l.id }))
        .filter((l) => l.qty > 0),
    });
  }
  return c.json(out);
});

// ---- Files ----

shipping.get("/files/:fileId", async (c) => {
  requirePerm(c, "shipping.view");
  const f = await c.env.DB.prepare(
    "SELECT f.id, f.name FROM shipment_files f JOIN shipments s ON s.id = f.shipment_id WHERE f.id = ? AND f.deleted_at IS NULL AND s.removed_at IS NULL",
  ).bind(c.req.param("fileId")).first<{ id: string; name: string }>();
  if (!f) fail(404, "Not found.");
  return serveFile(c.env.FILES, `shipping/${f.id}`, f.name, { download: c.req.query("download") !== undefined });
});

shipping.delete("/files/:fileId", async (c) => {
  const u = requirePerm(c, "shipping.view");
  const f = await c.env.DB.prepare("SELECT id, shipment_id, user_id, name FROM shipment_files WHERE id = ? AND deleted_at IS NULL").bind(c.req.param("fileId")).first<{ id: string; shipment_id: string; user_id: string; name: string }>();
  if (!f) fail(404, "Not found.");
  if (f.user_id !== u.id && !has(u, "shipping.edit")) fail(403, "Only the person who added a file, or shipping, can remove it.");
  await c.env.DB.prepare("UPDATE shipment_files SET deleted_at = ? WHERE id = ?").bind(now(), f.id).run();
  await c.env.FILES.delete(`shipping/${f.id}`).catch(() => undefined);
  await audit(c.env.DB, { userId: u.id, action: "shipment.file.remove", targetType: "shipment", targetId: f.shipment_id, detail: { name: f.name }, ip: c.get("ip") });
  return c.json({ ok: true });
});

/** Anyone who can see shipments can add photos and papers (proof of delivery, damage photos). */
shipping.post("/:id/files", async (c) => {
  // Part of shipping.view (photos and papers), so it keeps working when Chats and boards is switched off.
  const u = requirePerm(c, "shipping.view");
  const s = await loadShipment(c.env.DB, c.req.param("id"));
  let form: FormData;
  try {
    form = await c.req.raw.formData();
  } catch {
    fail(400, "The upload didn't come through. Try again.");
  }
  const files = form.getAll("files").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f);
  if (!files.length) fail(400, "Choose a file to add.");
  if (files.length > MAX_FILES_PER_MESSAGE) fail(400, `Add up to ${MAX_FILES_PER_MESSAGE} files at a time.`);
  if (files.reduce((n, f) => n + f.size, 0) > MAX_MESSAGE_BYTES) fail(400, "Those files are too big to add together. Add them in two goes.");
  for (const f of files) {
    const problem = fileProblem(f.name, f.size);
    if (problem) fail(400, `${cleanName(f.name)}: ${problem}`);
  }
  const stored = files.map((f) => ({ id: randomId(), file: f, name: cleanName(f.name), info: fileInfo(f.name)! }));
  try {
    for (const x of stored) await c.env.FILES.put(`shipping/${x.id}`, x.file.stream(), { httpMetadata: { contentType: x.info.type }, customMetadata: { shipment: s.id, by: u.id } });
  } catch (e) {
    await Promise.all(stored.map((x) => c.env.FILES.delete(`shipping/${x.id}`).catch(() => undefined)));
    throw e;
  }
  const at = now();
  const add = c.env.DB.prepare("INSERT INTO shipment_files (id, shipment_id, user_id, name, ext, size, created_at) VALUES (?,?,?,?,?,?,?)");
  await c.env.DB.batch(stored.map((x) => add.bind(x.id, s.id, u.id, x.name, x.info.ext, x.file.size, at)));
  await audit(c.env.DB, { userId: u.id, action: "shipment.file.add", targetType: "shipment", targetId: s.id, detail: { names: stored.map((x) => x.name) }, ip: c.get("ip") });
  return c.json({ ids: stored.map((x) => x.id) });
});

// ---- One shipment ----

shipping.get("/:id", async (c) => {
  const u = requirePerm(c, "shipping.view");
  const db = c.env.DB;
  const s = await loadShipment(db, c.req.param("id"));
  const [lines, files, hist, machine] = await Promise.all([
    db.prepare("SELECT * FROM shipment_lines WHERE shipment_id = ? ORDER BY line_no").bind(s.id).all<LineRow>(),
    db.prepare("SELECT f.id, f.name, f.ext, f.size, f.created_at, f.user_id, u.name AS by_name FROM shipment_files f LEFT JOIN users u ON u.id = f.user_id WHERE f.shipment_id = ? AND f.deleted_at IS NULL ORDER BY f.created_at DESC").bind(s.id).all(),
    db.prepare("SELECT a.at, a.action, a.detail, u.name AS who FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.target_type = 'shipment' AND a.target_id = ? ORDER BY a.at DESC LIMIT 200").bind(s.id).all<{ at: string; action: string; detail: string | null; who: string | null }>(),
    s.machine && has(u, "machines.view") ? db.prepare("SELECT id, serial, model FROM machines WHERE serial = ?").bind(s.machine).first() : Promise.resolve(null),
  ]);
  // What it's for, with a link only for people allowed to open that page.
  let source: Record<string, unknown> | null = null;
  if (s.source_type && s.source_id && isSource(s.source_type)) {
    const allowed = mayRead(u, s.source_type);
    const src = allowed ? await loadSource(db, s.source_type, s.source_id) : null;
    source = { type: s.source_type, id: s.source_id, label: src ? sourceLabel(s.source_type, src) : null, open: !!src };
  }
  // A return names the shipment it went out on: link it when that number exists.
  const returnOf = s.return_of ? await db.prepare("SELECT id, number FROM shipments WHERE number = ? AND removed_at IS NULL").bind(s.return_of).first<{ id: string; number: string }>() : null;
  const shipment = toShipment(s);
  return c.json({
    shipment,
    returnOf,
    lines: lines.results,
    files: files.results,
    totals: packageTotals(shipment.packages),
    tracking: trackingLinks(s.carrier, s.tracking),
    machine,
    source,
    history: hist.results.map((h) => ({ at: h.at, action: h.action, who: h.who, detail: parseJson<Record<string, unknown> | null>(h.detail, null) })),
  });
});

shipping.post("/", async (c) => {
  const u = requirePerm(c, "shipping.edit");
  const db = c.env.DB;
  const b = await body(c);
  if (!isDirection(b.direction)) fail(400, "Say whether it's going out or coming in.");
  const direction = b.direction;
  const f = clean({ kind: direction === "out" ? "spare_parts" : "supplier", ...b }, direction);
  if (!f.party) clean({ party: "" }, direction); // says which one is missing
  f.status ??= firstStatus(direction);
  if ((f.status === "shipped" || f.status === "delivered") && direction === "out" && !f.shipped_date) f.shipped_date = today();
  if (f.status === "delivered" && !f.done_date) f.done_date = today();
  const lines = b.lines === undefined ? [] : cleanLines(b.lines);
  await checkPartsLinks(db, u, lines);
  if (b.source_type !== undefined && b.source_type !== null && b.source_type !== "") {
    if (!isSource(b.source_type) || typeof b.source_id !== "string") fail(400, "The order or job this is for wasn't found.");
    if (!mayRead(u, b.source_type)) fail(403, "Your role doesn't allow this.");
    if (!(await loadSource(db, b.source_type, b.source_id))) fail(400, "The order or job this is for wasn't found.");
    f.source_type = b.source_type;
    f.source_id = b.source_id;
  }
  const id = randomId();
  const t = now();
  const year = Number(t.slice(0, 4));
  const addLine = db.prepare("INSERT INTO shipment_lines (id, shipment_id, line_no, part_code, description, qty, source_type, source_id) VALUES (?,?,?,?,?,?,?,?)");
  let number = "";
  // Two people saving at the same moment could pick the same number; the second simply takes the next one.
  for (let attempt = 0; attempt < 5; attempt++) {
    const prefix = `${direction === "out" ? "SH" : "RC"}-${year}-`;
    // A range on the number (not LIKE) so the unique index is used instead of reading every row.
    const top = await db.prepare("SELECT number FROM shipments WHERE number >= ? AND number < ? ORDER BY length(number) DESC, number DESC LIMIT 1").bind(prefix, prefix + "~").first<{ number: string }>();
    number = nextNumber(direction, year, top?.number ?? null);
    const cols = ["direction", ...Object.keys(f)];
    try {
      await db.batch([
        db.prepare(`INSERT INTO shipments (id, number, ${cols.join(", ")}, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ${marks(cols.length)}, ?, ?, ?, ?)`)
          .bind(id, number, direction, ...Object.values(f), u.id, u.id, t, t),
        ...lines.map((l, i) => addLine.bind(randomId(), id, i + 1, l.part_code, l.description, l.qty, l.source_type, l.source_id)),
      ]);
      break;
    } catch (e) {
      if (!isDuplicate(e) || attempt === 4) throw e;
    }
  }
  if (direction === "in" && f.kind === "return") await giveRma(db, id);
  await audit(db, { userId: u.id, action: "shipment.create", targetType: "shipment", targetId: id, detail: { number, direction, ...f, lines: lines.length }, ip: c.get("ip") });
  if (direction === "out" && (f.status === "shipped" || f.status === "delivered")) await tellChangePartOrder(c, await loadShipment(db, id), u, "shipped");
  await syncPartsOrdersForShipment(db, id, u.id, c.get("ip"));
  await stockForShipment(db, id, u.id, { take: true });
  return c.json({ id, number });
});

// ---- Commercial invoice ----
// The tariff code and country of origin are for anyone who ships. The values are money, so they are
// sent to, and taken from, only people who may see parts order prices.

type CustomsRow = { incoterm: string | null; reason: string | null; lines: string; updated_at: string };

shipping.get("/:id/customs", async (c) => {
  const u = requirePerm(c, "shipping.view");
  const db = c.env.DB;
  const s = await loadShipment(db, c.req.param("id"));
  const mayPrice = has(u, "partsorders.prices");
  const row = await db.prepare("SELECT incoterm, reason, lines, updated_at FROM shipment_customs WHERE shipment_id = ?").bind(s.id).first<CustomsRow>();
  const lines = parseJson<CustomsLine[]>(row?.lines ?? null, []).map((l) => (mayPrice ? l : { ...l, unit_value: null }));
  // The price on the parts order line each packing line came from, to start from.
  const suggested: Record<string, number> = {};
  if (mayPrice) {
    const { results } = await db.prepare(
      "SELECT l.id, p.unit_price FROM shipment_lines l JOIN parts_order_lines p ON p.id = l.source_id WHERE l.shipment_id = ? AND l.source_type = 'parts_order_line' AND p.unit_price IS NOT NULL",
    ).bind(s.id).all<{ id: string; unit_price: number }>();
    for (const r of results) suggested[r.id] = r.unit_price;
  }
  return c.json({ customs: { incoterm: row?.incoterm ?? null, reason: row?.reason ?? null, lines, updated_at: row?.updated_at ?? null }, mayPrice, suggested });
});

shipping.put("/:id/customs", async (c) => {
  const u = requirePerm(c, "shipping.edit");
  const db = c.env.DB;
  const s = await loadShipment(db, c.req.param("id"));
  if (s.direction !== "out") fail(400, "A commercial invoice is for a shipment going out.");
  const b = await body(c);
  const incoterm = b.incoterm ? String(b.incoterm).toUpperCase() : null;
  if (incoterm && !(INCOTERMS as readonly string[]).includes(incoterm)) fail(400, "Pick the terms of sale from the list.");
  const reason = b.reason ? String(b.reason) : null;
  if (reason && !(EXPORT_REASONS as readonly string[]).includes(reason)) fail(400, "Pick the reason for export from the list.");
  if (!Array.isArray(b.lines) || b.lines.length > MAX_LINES) fail(400, "Send the invoice lines.");
  let lines: CustomsLine[];
  try { lines = (b.lines as unknown[]).map(cleanCustomsLine); } catch (e) { fail(400, (e as Error).message); }
  const own = new Set((await db.prepare("SELECT id FROM shipment_lines WHERE shipment_id = ?").bind(s.id).all<{ id: string }>()).results.map((r) => r.id));
  if (lines!.some((l) => !own.has(l.line_id)) || new Set(lines!.map((l) => l.line_id)).size !== lines!.length) fail(400, "Those lines are not on this shipment.");
  // Someone who may not see prices keeps whatever values are already there.
  if (!has(u, "partsorders.prices")) {
    const row = await db.prepare("SELECT lines FROM shipment_customs WHERE shipment_id = ?").bind(s.id).first<{ lines: string }>();
    const kept = new Map(parseJson<CustomsLine[]>(row?.lines ?? null, []).map((l) => [l.line_id, l.unit_value]));
    lines = lines!.map((l) => ({ ...l, unit_value: kept.get(l.line_id) ?? null }));
  }
  await db.prepare(
    "INSERT INTO shipment_customs (shipment_id, incoterm, reason, lines, updated_at, updated_by) VALUES (?,?,?,?,?,?) ON CONFLICT(shipment_id) DO UPDATE SET incoterm = excluded.incoterm, reason = excluded.reason, lines = excluded.lines, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
  ).bind(s.id, incoterm, reason, JSON.stringify(lines!), now(), u.id).run();
  // The log says that it changed, never the amounts.
  await audit(db, { userId: u.id, action: "shipment.customs", targetType: "shipment", targetId: s.id, detail: { incoterm, reason, lines: lines!.length }, ip: c.get("ip") });
  return c.json({ ok: true });
});

// ---- Landed cost of a delivery ----
// What each part cost once freight, duty and fees are shared over the lines. Money from end to end:
// every route here needs inventory.prices, and the activity log records that it changed, not the amounts.

type CostLine = { line_id: string; unit_cost: number | null };
type CostRow = { freight: number | null; duty: number | null; fees: number | null; lines: string; applied_at: string | null; updated_at: string };

async function loadCosts(db: D1Database, id: string) {
  const row = await db.prepare("SELECT freight, duty, fees, lines, applied_at, updated_at FROM shipment_costs WHERE shipment_id = ?").bind(id).first<CostRow>();
  const { results: lines } = await db.prepare("SELECT id, part_code, qty FROM shipment_lines WHERE shipment_id = ? ORDER BY line_no").bind(id).all<{ id: string; part_code: string | null; qty: number }>();
  const typed = new Map(parseJson<CostLine[]>(row?.lines ?? null, []).map((l) => [l.line_id, l.unit_cost]));
  const each = lines.map((l) => ({ id: l.id, part_code: l.part_code, qty: l.qty, unit_cost: typed.get(l.id) ?? null }));
  const extras = (row?.freight ?? 0) + (row?.duty ?? 0) + (row?.fees ?? 0);
  return { row, each, landed: landedCosts(each, extras) };
}

shipping.get("/:id/costs", async (c) => {
  requirePerm(c, "shipping.view");
  requirePerm(c, "inventory.prices");
  const s = await loadShipment(c.env.DB, c.req.param("id"));
  const { row, each, landed } = await loadCosts(c.env.DB, s.id);
  return c.json({ costs: { freight: row?.freight ?? null, duty: row?.duty ?? null, fees: row?.fees ?? null, applied_at: row?.applied_at ?? null, lines: each.map((l) => ({ line_id: l.id, unit_cost: l.unit_cost, landed: landed[l.id] ?? null })) } });
});

shipping.put("/:id/costs", async (c) => {
  const u = requirePerm(c, "shipping.edit");
  requirePerm(c, "inventory.prices");
  const db = c.env.DB;
  const s = await loadShipment(db, c.req.param("id"));
  if (s.direction !== "in") fail(400, "Landed cost is for a delivery coming in.");
  const b = await body(c);
  const money = (v: unknown, what: string): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 100_000_000) fail(400, `${what} must be a number, zero or more.`);
    return Math.round(n * 100) / 100;
  };
  const freight = money(b.freight, "Freight"), duty = money(b.duty, "Duty"), fees = money(b.fees, "Fees");
  if (!Array.isArray(b.lines) || b.lines.length > MAX_LINES) fail(400, "Send the cost lines.");
  const own = new Set((await db.prepare("SELECT id FROM shipment_lines WHERE shipment_id = ?").bind(s.id).all<{ id: string }>()).results.map((r) => r.id));
  const lines: CostLine[] = (b.lines as Record<string, unknown>[]).map((l) => ({ line_id: String(l?.line_id ?? ""), unit_cost: money(l?.unit_cost, "Cost each") }));
  if (lines.some((l) => !own.has(l.line_id)) || new Set(lines.map((l) => l.line_id)).size !== lines.length) fail(400, "Those lines are not on this delivery.");
  await db.prepare(
    "INSERT INTO shipment_costs (shipment_id, freight, duty, fees, lines, updated_at, updated_by) VALUES (?,?,?,?,?,?,?) ON CONFLICT(shipment_id) DO UPDATE SET freight = excluded.freight, duty = excluded.duty, fees = excluded.fees, lines = excluded.lines, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
  ).bind(s.id, freight, duty, fees, JSON.stringify(lines), now(), u.id).run();
  await audit(db, { userId: u.id, action: "shipment.costs", targetType: "shipment", targetId: s.id, detail: { lines: lines.length }, ip: c.get("ip") });
  const { each, landed } = await loadCosts(db, s.id);
  return c.json({ ok: true, lines: each.map((l) => ({ line_id: l.id, unit_cost: l.unit_cost, landed: landed[l.id] ?? null })) });
});

/** Write the landed cost each to the parts' "Cost each" in Inventory, for the lines that have a part number and a cost. */
shipping.post("/:id/costs/apply", async (c) => {
  const u = requirePerm(c, "inventory.edit");
  requirePerm(c, "inventory.prices");
  requirePerm(c, "shipping.view");
  const db = c.env.DB;
  const s = await loadShipment(db, c.req.param("id"));
  if (s.direction !== "in") fail(400, "Landed cost is for a delivery coming in.");
  const { row, each, landed } = await loadCosts(db, s.id);
  if (!row) fail(400, "Save the costs first.");
  const at = now();
  // One cost per part: when a part is on two lines, the average over their quantities.
  const byPart = new Map<string, { value: number; qty: number }>();
  for (const l of each) {
    const cost = landed[l.id];
    const part = l.part_code?.replace(/\s+/g, "").toUpperCase();
    if (!part || cost === null || cost === undefined) continue;
    const p = byPart.get(part) ?? { value: 0, qty: 0 };
    p.value += cost * l.qty; p.qty += l.qty;
    byPart.set(part, p);
  }
  const stmts = [...byPart].map(([part, p]) => db.prepare("UPDATE stock_items SET unit_cost = ?, updated_at = ?, updated_by = ? WHERE part_code = ?").bind(Math.round((p.value / p.qty) * 100) / 100, at, u.id, part));
  stmts.push(db.prepare("UPDATE shipment_costs SET applied_at = ? WHERE shipment_id = ?").bind(at, s.id));
  const res = await db.batch(stmts);
  const updated = res.slice(0, -1).reduce((a, r) => a + (r.meta.changes ?? 0), 0);
  await audit(db, { userId: u.id, action: "shipment.costs_applied", targetType: "shipment", targetId: s.id, detail: { parts: updated }, ip: c.get("ip") });
  return c.json({ ok: true, updated, notInStock: byPart.size - updated });
});

shipping.patch("/:id", async (c) => {
  const u = requirePerm(c, "shipping.edit");
  const db = c.env.DB;
  const id = c.req.param("id");
  const b = await body(c);
  const before = await loadShipment(db, id);
  if (typeof b.revision !== "number" || b.revision !== before.revision) fail(409, STALE);
  const hadOrders = await partsOrdersOnShipment(db, id);
  const f = clean(b, before.direction);
  if (b.source_type !== undefined) {
    if (b.source_type === null || b.source_type === "") f.source_type = f.source_id = null;
    else if (b.source_type === before.source_type && b.source_id === before.source_id) { /* unchanged: checked when it was set */ }
    else if (!isSource(b.source_type) || typeof b.source_id !== "string") fail(400, "The order or job this is for wasn't found.");
    else if (!mayRead(u, b.source_type)) fail(403, "Your role doesn't allow this.");
    else if (!(await loadSource(db, b.source_type, b.source_id))) fail(400, "The order or job this is for wasn't found.");
    else (f.source_type = b.source_type), (f.source_id = b.source_id);
  }
  if (f.status === "received" && f.status !== before.status) {
    const left = await db.prepare("SELECT COUNT(*) AS n FROM shipment_lines WHERE shipment_id = ? AND qty_received < qty").bind(id).first<{ n: number }>();
    if (left?.n) fail(400, "Some items haven't been checked in yet. Check them in, or note what's missing as a problem.");
  }
  // Stamp the dates when a step is reached, unless someone typed them.
  if (f.status && f.status !== before.status) {
    if (before.direction === "out" && (f.status === "shipped" || f.status === "delivered") && !before.shipped_date && !f.shipped_date) f.shipped_date = today();
    if (before.direction === "out" && f.status === "delivered" && !before.done_date && !f.done_date) f.done_date = today();
    if (before.direction === "in" && f.status === "arrived" && !before.shipped_date && !f.shipped_date) f.shipped_date = today();
    if (before.direction === "in" && f.status === "received" && !before.done_date && !f.done_date) f.done_date = today();
  }
  const diff: Record<string, [unknown, unknown]> = {};
  for (const k of Object.keys(f)) if ((before[k] ?? null) !== f[k]) diff[k] = [before[k] ?? null, f[k]];

  // The items, when sent: lines kept by id keep what was received; the rest are new. Nothing received can be dropped.
  const stmts: D1PreparedStatement[] = [];
  if (b.lines !== undefined) {
    const lines = cleanLines(b.lines);
    await checkPartsLinks(db, u, lines, id);
    const { results: had } = await db.prepare("SELECT * FROM shipment_lines WHERE shipment_id = ?").bind(id).all<LineRow>();
    const keep = new Set(lines.map((l) => l.id).filter(Boolean));
    const dropped = had.filter((h) => !keep.has(h.id));
    if (dropped.some((h) => h.qty_received > 0)) fail(400, "An item that has already been checked in can't be taken off the list.");
    for (const l of lines) {
      const old = l.id ? had.find((h) => h.id === l.id) : undefined;
      if (old && l.qty < old.qty_received) fail(400, "An item's quantity can't be less than what was already checked in.");
    }
    for (const h of dropped) stmts.push(db.prepare(`DELETE FROM shipment_lines WHERE id = ? ${guard}`).bind(h.id, id, before.revision + 1));
    lines.forEach((l, i) => {
      const old = l.id ? had.find((h) => h.id === l.id) : undefined;
      if (old) stmts.push(db.prepare(`UPDATE shipment_lines SET line_no = ?, part_code = ?, description = ?, qty = ? WHERE id = ? ${guard}`).bind(i + 1, l.part_code, l.description, l.qty, old.id, id, before.revision + 1));
      else stmts.push(db.prepare(`INSERT INTO shipment_lines (id, shipment_id, line_no, part_code, description, qty, source_type, source_id) SELECT ?,?,?,?,?,?,?,? WHERE (SELECT revision FROM shipments WHERE id = ?) = ?`).bind(randomId(), id, i + 1, l.part_code, l.description, l.qty, l.source_type, l.source_id, id, before.revision + 1));
    });
    const itemText = (x: { id?: string | null; part_code: string | null; description: string; qty: number }) => `${x.id ?? "new"} ${x.part_code ?? ""} ${x.description} x${x.qty}`;
    const listBefore = [...had].sort((a, b) => a.line_no - b.line_no).map(itemText).join("; ");
    if (listBefore !== lines.map(itemText).join("; ")) diff.items = [had.length, lines.length];
  }
  if (!Object.keys(diff).length) return c.json({ ok: true, revision: before.revision });
  const keys = Object.keys(f).filter((k) => k in diff);
  const [r] = await db.batch([
    db.prepare(`UPDATE shipments SET ${keys.map((k) => `${k} = ?, `).join("")}revision = revision + 1, updated_by = ?, updated_at = ? WHERE id = ? AND revision = ?`)
      .bind(...keys.map((k) => f[k]), u.id, now(), id, before.revision),
    ...stmts,
  ]);
  if (!r?.meta.changes) fail(409, STALE);
  if (before.direction === "in" && "kind" in diff && f.kind === "return" && !before.rma_number) await giveRma(db, id);
  await audit(db, { userId: u.id, action: "shipment.update", targetType: "shipment", targetId: id, detail: { changes: diff }, ip: c.get("ip") });
  const after = await loadShipment(db, id);
  if (diff.status && after.direction === "out" && (after.status === "shipped" || after.status === "delivered")) await tellChangePartOrder(c, after, u, "shipped");
  if (diff.status && after.direction === "in" && after.status === "received") await tellChangePartOrder(c, after, u, "received");
  // Parts taken back off the road: the shipment is no longer shipped, or its list of items changed.
  const gone = (st: string) => st === "shipped" || st === "delivered";
  const pulledBack = after.direction === "out" && ((gone(before.status) && !gone(after.status)) || b.lines !== undefined);
  await syncPartsOrdersForShipment(db, id, u.id, c.get("ip"), hadOrders, pulledBack);
  // The shelves follow: a shipment that left takes its parts out of stock, one taken back returns them.
  const itemsChanged = !!diff.items;
  await stockForShipment(db, id, u.id, { putBack: gone(before.status) && (!gone(after.status) || itemsChanged), take: gone(after.status) && (!gone(before.status) || itemsChanged) });
  return c.json({ ok: true, revision: after.revision });
});

/**
 * Check items in (incoming only): how many of each line came in this time, where they were put, and any
 * problem. Partial receipts add up; the status follows (arrived, partly received, received).
 * More than expected is refused unless the problem is noted as "over".
 */
shipping.post("/:id/receive", async (c) => {
  const u = requirePerm(c, "shipping.edit");
  const db = c.env.DB;
  const id = c.req.param("id");
  const b = await body(c);
  const s = await loadShipment(db, id);
  if (s.direction !== "in") fail(400, "Only incoming shipments are checked in.");
  if (s.status === "cancelled") fail(400, "This delivery was cancelled. Change its status first if it came after all.");
  if (typeof b.revision !== "number" || b.revision !== s.revision) fail(409, STALE);
  if (!Array.isArray(b.lines)) fail(400, "Say how many of each item came in.");
  if (b.problem !== undefined && b.problem !== null && b.problem !== "" && !isProblem(b.problem)) fail(400, "Pick the problem from the list.");
  const problem = (b.problem as string) || null;
  const note = typeof b.problem_note === "string" ? b.problem_note.trim().slice(0, SHIP_MAX.problem_note) || null : null;
  const { results: lines } = await db.prepare("SELECT * FROM shipment_lines WHERE shipment_id = ? ORDER BY line_no").bind(id).all<LineRow>();
  const byId = new Map(lines.map((l) => [l.id, l]));
  const got: { id: string; qty: number; bin: string | null; hold: number | null; hold_note: string | null }[] = [];
  for (const raw of b.lines as unknown[]) {
    const x = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const line = typeof x.id === "string" ? byId.get(x.id) : undefined;
    if (!line) fail(400, "One of the items isn't on this shipment. Reload and try again.");
    const qty = Number(x.qty ?? 0);
    if (!Number.isInteger(qty) || qty < 0 || qty > 100_000) fail(400, "Quantities must be whole numbers.");
    if (line.qty_received + qty > line.qty && problem !== "over") fail(400, `More ${line.part_code ?? line.description} than expected (${line.qty}). Note it as "Extra" if that's right.`);
    const bin = typeof x.bin === "string" ? x.bin.replace(/\s+/g, " ").trim().slice(0, 80) || null : null;
    const hold = x.hold === true ? 1 : x.hold === false ? 0 : null;
    const hold_note = typeof x.hold_note === "string" ? x.hold_note.trim().slice(0, 500) || null : null;
    got.push({ id: line.id, qty, bin, hold, hold_note });
    line.qty_received += qty;
    if (bin) line.bin = bin;
  }
  const status = receiveStatus(lines);
  const set: Record<string, string | null> = { status };
  if (!s.shipped_date) set.shipped_date = today();
  if (status === "received" && !s.done_date) set.done_date = today();
  if (problem) set.problem = problem;
  if (note) set.problem_note = note;
  const keys = Object.keys(set);
  const [r] = await db.batch([
    db.prepare(`UPDATE shipments SET ${keys.map((k) => `${k} = ?, `).join("")}revision = revision + 1, updated_by = ?, updated_at = ? WHERE id = ? AND revision = ?`)
      .bind(...keys.map((k) => set[k]), u.id, now(), id, s.revision),
    ...got.map((g) => db.prepare(`UPDATE shipment_lines SET qty_received = qty_received + ?, bin = COALESCE(?, bin), hold = COALESCE(?, hold), hold_note = CASE WHEN ? IS NULL THEN hold_note WHEN ? = 1 THEN COALESCE(?, hold_note) ELSE NULL END WHERE id = ? ${guard}`)
      .bind(g.qty, g.bin, g.hold, g.hold, g.hold, g.hold_note, g.id, id, s.revision + 1)),
  ]);
  if (!r?.meta.changes) fail(409, STALE);
  await audit(db, { userId: u.id, action: "shipment.receive", targetType: "shipment", targetId: id, detail: { received: got.filter((g) => g.qty || g.bin || g.hold !== null).map((g) => ({ item: byId.get(g.id)!.part_code ?? byId.get(g.id)!.description, qty: g.qty, bin: g.bin, hold: g.hold, hold_note: g.hold_note })), status, problem, note }, ip: c.get("ip") });
  const after = await loadShipment(db, id);
  if (status === "received" || s.kind === "samples") await tellChangePartOrder(c, after, u, "received");
  await syncPartsOrdersForShipment(db, id, u.id, c.get("ip"));
  await stockForShipment(db, id, u.id); // what was checked in goes on the shelf
  return c.json({ ok: true, revision: after.revision, status });
});

/** Put one received item on quality hold (not to be used or shipped), or clear the hold. */
shipping.post("/:id/lines/:lineId/hold", async (c) => {
  const u = requirePerm(c, "shipping.edit");
  const db = c.env.DB;
  const s = await loadShipment(db, c.req.param("id"));
  const b = await body(c);
  if (s.direction !== "in") fail(400, "Only items that came in can go on quality hold.");
  if (typeof b.revision !== "number" || b.revision !== s.revision) fail(409, STALE);
  if (typeof b.hold !== "boolean") fail(400, "Say hold or clear.");
  const note = b.hold && typeof b.note === "string" ? b.note.trim().slice(0, 500) || null : null;
  const line = await db.prepare("SELECT * FROM shipment_lines WHERE id = ? AND shipment_id = ?").bind(c.req.param("lineId"), s.id).first<LineRow>();
  if (!line) fail(404, "Not found.");
  const [r] = await db.batch([
    db.prepare("UPDATE shipments SET revision = revision + 1, updated_by = ?, updated_at = ? WHERE id = ? AND revision = ?").bind(u.id, now(), s.id, s.revision),
    db.prepare("UPDATE shipment_lines SET hold = ?, hold_note = ? WHERE id = ? AND (SELECT revision FROM shipments WHERE id = ?) = ?").bind(b.hold ? 1 : 0, note, line.id, s.id, s.revision + 1),
  ]);
  if (!r?.meta.changes) fail(409, STALE);
  await audit(db, { userId: u.id, action: b.hold ? "shipment.hold" : "shipment.hold_clear", targetType: "shipment", targetId: s.id, detail: { item: line.part_code ?? line.description, note }, ip: c.get("ip") });
  await stockForShipment(db, s.id, u.id); // on hold is not in stock; cleared is
  return c.json({ ok: true, revision: s.revision + 1 });
});

shipping.delete("/:id", async (c) => {
  const u = requirePerm(c, "shipping.edit");
  const s = await loadShipment(c.env.DB, c.req.param("id"));
  const r = await c.env.DB.prepare("UPDATE shipments SET removed_at = ?, updated_by = ? WHERE id = ? AND removed_at IS NULL").bind(now(), u.id, s.id).run();
  if (!r.meta.changes) fail(404, "Not found.");
  await audit(c.env.DB, { userId: u.id, action: "shipment.remove", targetType: "shipment", targetId: s.id, detail: { number: s.number }, ip: c.get("ip") });
  await syncPartsOrdersForShipment(c.env.DB, s.id, u.id, c.get("ip"), [], true); // parts it carried no longer count as shipped
  await stockForShipment(c.env.DB, s.id, u.id, { putBack: true });
  return c.json({ ok: true });
});
