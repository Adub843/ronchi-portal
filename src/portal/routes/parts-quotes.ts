// Parts quotes started from the parts catalog (Aaron, 2026-11-29: "selecting a part right click add to
// quote that starts the quote then next right click add to quote goes to the same quote and that quote
// is stored as a draft until deleted each log in can have stored quotes ... The tech can then send it
// to Meagan to quote and contact the customer").
//
// A draft belongs to the person who started it; nobody else sees it. One draft per person is the
// current one, where "Add to quote" puts parts. Sending hands it to the people who handle quote
// requests (quotes.manage), who price it outside the portal. No dollar amounts are stored or returned,
// because field service engineers start these and must never see prices.
import { Hono } from "hono";
import { randomId } from "../../shared/crypto";
import type { AppEnv, SessionUser } from "../env";
import { audit, now } from "../lib/db";
import { notify } from "../lib/notices";
import { body, fail, has, mustStr, requirePerm, str } from "../lib/http";
import { ACCESS_LIVE, effective, readChanges } from "../lib/roles";

export const partsQuotes = new Hono<AppEnv>();

interface QuoteRow {
  id: string; number: string; user_id: string; title: string; customer: string | null; machine: string | null; notes: string | null;
  status: string; current: number; sent_at: string | null; handled_by: string | null; created_at: string; updated_at: string; owner?: string;
}
const HANDLING = ["received", "quoted", "closed"] as const;

const MAX_QTY = 100000;
function qty(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0 || n > MAX_QTY) fail(400, "Quantity must be more than zero.");
  return Math.round(n * 1000) / 1000;
}

async function lines(db: D1Database, quoteId: string) {
  const { results } = await db.prepare(
    "SELECT id, code, name, qty, machine, sheet_id AS sheetId, sheet_title AS sheetTitle, note FROM parts_quote_lines WHERE quote_id = ? ORDER BY created_at, rowid",
  ).bind(quoteId).all();
  return results;
}

async function shape(db: D1Database, q: QuoteRow, u: SessionUser) {
  return {
    id: q.id, number: q.number, title: q.title, customer: q.customer, machine: q.machine, notes: q.notes, status: q.status,
    current: q.current === 1 && q.user_id === u.id, mine: q.user_id === u.id, from: q.owner ?? null,
    sentAt: q.sent_at, createdAt: q.created_at, updatedAt: q.updated_at, lines: await lines(db, q.id),
  };
}

/** A quote this person may open: their own, or a sent one if they handle quote requests. */
async function open(db: D1Database, id: string, u: SessionUser): Promise<QuoteRow> {
  const q = await db.prepare("SELECT q.*, u.name AS owner FROM parts_quotes q JOIN users u ON u.id = q.user_id WHERE q.id = ?").bind(id).first<QuoteRow>();
  if (!q) fail(404, "Quote not found.");
  if (q.user_id === u.id) return q;
  if (q.status !== "draft" && has(u, "quotes.manage")) return q;
  fail(404, "Quote not found.");
}

/** The owner's own draft, still open to changes. */
async function draft(db: D1Database, id: string, u: SessionUser): Promise<QuoteRow> {
  const q = await open(db, id, u);
  if (q.user_id !== u.id) fail(403, "Only the person who started a quote can change it.");
  if (q.status !== "draft") fail(409, "This quote was already sent. Start a new one to add or change parts.");
  return q;
}

// PQ-000123-ABC: the next number after the highest one used (deleting a draft never frees its number),
// plus three random characters so a number can't be guessed from the one before.
async function nextNumber(db: D1Database): Promise<string> {
  const row = await db.prepare("SELECT MAX(CAST(substr(number, 4, 6) AS INTEGER)) AS n FROM parts_quotes").first<{ n: number | null }>();
  return `PQ-${String((row?.n ?? 0) + 1).padStart(6, "0")}-${randomId().slice(0, 3).toUpperCase()}`;
}

async function create(db: D1Database, u: SessionUser, f: { title?: string | null; customer?: string | null; machine?: string | null }): Promise<string> {
  const id = randomId();
  const at = now();
  const title = f.title || (f.machine ? `Parts for ${f.machine}` : `Parts quote ${at.slice(0, 10)}`);
  // Two people starting a quote in the same moment would draw the same number; the second tries again.
  for (let attempt = 0; ; attempt++) {
    try {
      await db.batch([
        db.prepare("UPDATE parts_quotes SET current = 0 WHERE user_id = ? AND current = 1").bind(u.id),
        db.prepare("INSERT INTO parts_quotes (id, number, user_id, title, customer, machine, status, current, created_at, updated_at) VALUES (?,?,?,?,?,?, 'draft', 1, ?,?)")
          .bind(id, await nextNumber(db), u.id, title, f.customer ?? null, f.machine ?? null, at, at),
      ]);
      return id;
    } catch (e) {
      if (attempt >= 3 || !/UNIQUE/i.test(String((e as Error).message))) throw e;
    }
  }
}

/** My quotes (drafts first), or with ?inbox=1 the sent ones for the people who handle quote requests. */
partsQuotes.get("/", async (c) => {
  const u = requirePerm(c, "catalog.view");
  const inbox = c.req.query("inbox") === "1";
  if (inbox && !has(u, "quotes.manage")) fail(403, "Your role doesn't allow this.");
  const sql = `SELECT q.id, q.number, q.title, q.customer, q.machine, q.status, q.current, q.user_id, q.sent_at, q.updated_at, u.name AS owner,
                      (SELECT COUNT(*) FROM parts_quote_lines l WHERE l.quote_id = q.id) AS items
                 FROM parts_quotes q JOIN users u ON u.id = q.user_id `;
  const { results } = inbox
    ? await c.env.DB.prepare(`${sql} WHERE q.status <> 'draft' ORDER BY CASE q.status WHEN 'sent' THEN 0 WHEN 'received' THEN 1 WHEN 'quoted' THEN 2 ELSE 3 END, q.sent_at DESC LIMIT 300`).all<any>()
    : await c.env.DB.prepare(`${sql} WHERE q.user_id = ? ORDER BY CASE q.status WHEN 'draft' THEN 0 ELSE 1 END, q.updated_at DESC LIMIT 300`).bind(u.id).all<any>();
  return c.json({
    quotes: results.map((q) => ({
      id: q.id, number: q.number, title: q.title, customer: q.customer, machine: q.machine, status: q.status, items: q.items,
      current: q.current === 1 && q.user_id === u.id, from: q.owner, sentAt: q.sent_at, updatedAt: q.updated_at,
    })),
  });
});

/** Start a quote by hand (from the catalog home). It becomes the current one. */
partsQuotes.post("/", async (c) => {
  const u = requirePerm(c, "catalog.view");
  const b = await body(c);
  const id = await create(c.env.DB, u, { title: str(b.title, 120), customer: str(b.customer, 120), machine: str(b.machine, 40) });
  await audit(c.env.DB, { userId: u.id, action: "parts_quote.start", targetType: "parts_quote", targetId: id, ip: c.get("ip") });
  return c.json({ quote: await shape(c.env.DB, await open(c.env.DB, id, u), u) });
});

/** "Add to quote": puts a part on the current draft, starting one when there is none. */
partsQuotes.post("/add", async (c) => {
  const u = requirePerm(c, "catalog.view");
  const b = await body(c);
  const code = mustStr(b.code, 60, "Part number").toUpperCase();
  const n = b.qty === undefined || b.qty === null || b.qty === "" ? 1 : qty(b.qty);
  const machine = str(b.machine, 40);
  const db = c.env.DB;
  let cur = await db.prepare("SELECT id FROM parts_quotes WHERE user_id = ? AND status = 'draft' AND current = 1").bind(u.id).first<{ id: string }>();
  let started = false;
  if (!cur) {
    // A quote started from a machine's parts list carries that machine's customer.
    const owner = machine ? await db.prepare("SELECT customer FROM machines WHERE serial = ? COLLATE NOCASE").bind(machine).first<{ customer: string | null }>() : null;
    cur = { id: await create(db, u, { machine, customer: owner?.customer?.trim() || null }) };
    started = true;
  }
  const at = now();
  // One statement, so two quick clicks can't make two rows for one part, and nothing lands on a quote
  // that was sent in the meantime. The same part again adds to its quantity.
  await db.batch([
    db.prepare(
      `INSERT INTO parts_quote_lines (id, quote_id, code, name, qty, machine, sheet_id, sheet_title, created_at)
       SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM parts_quotes WHERE id = ? AND status = 'draft')
       ON CONFLICT (quote_id, code) DO UPDATE SET qty = MIN(qty + excluded.qty, ${MAX_QTY})`,
    ).bind(randomId(), cur.id, code, str(b.name, 200), n, machine, str(b.sheetId, 60), str(b.sheetTitle, 200), at, cur.id),
    db.prepare("UPDATE parts_quotes SET updated_at = ? WHERE id = ?").bind(at, cur.id),
  ]);
  return c.json({ started, quote: await shape(db, await open(db, cur.id, u), u) });
});

partsQuotes.get("/:id", async (c) => {
  const u = requirePerm(c, "catalog.view");
  return c.json({ quote: await shape(c.env.DB, await open(c.env.DB, c.req.param("id"), u), u) });
});

/** Rename, set the customer, machine or notes, or make this draft the current one. */
partsQuotes.patch("/:id", async (c) => {
  const u = requirePerm(c, "catalog.view");
  const db = c.env.DB;
  const q = await draft(db, c.req.param("id"), u);
  const b = await body(c);
  const title = b.title === undefined ? q.title : mustStr(b.title, 120, "Quote name");
  const customer = b.customer === undefined ? q.customer : str(b.customer, 120);
  const machine = b.machine === undefined ? q.machine : str(b.machine, 40);
  const notes = b.notes === undefined ? q.notes : str(b.notes, 2000);
  const stmts = [db.prepare("UPDATE parts_quotes SET title = ?, customer = ?, machine = ?, notes = ?, updated_at = ? WHERE id = ?").bind(title, customer, machine, notes, now(), q.id)];
  if (b.current === true) {
    stmts.unshift(db.prepare("UPDATE parts_quotes SET current = 0 WHERE user_id = ? AND current = 1").bind(u.id));
    stmts.push(db.prepare("UPDATE parts_quotes SET current = 1 WHERE id = ?").bind(q.id));
  }
  await db.batch(stmts);
  return c.json({ quote: await shape(db, await open(db, q.id, u), u) });
});

partsQuotes.patch("/:id/lines/:line", async (c) => {
  const u = requirePerm(c, "catalog.view");
  const db = c.env.DB;
  const q = await draft(db, c.req.param("id"), u);
  const b = await body(c);
  const line = await db.prepare("SELECT id, qty, note FROM parts_quote_lines WHERE id = ? AND quote_id = ?").bind(c.req.param("line"), q.id).first<{ id: string; qty: number; note: string | null }>();
  if (!line) fail(404, "That part is not on this quote.");
  await db.batch([
    db.prepare("UPDATE parts_quote_lines SET qty = ?, note = ? WHERE id = ?").bind(b.qty === undefined ? line.qty : qty(b.qty), b.note === undefined ? line.note : str(b.note, 300), line.id),
    db.prepare("UPDATE parts_quotes SET updated_at = ? WHERE id = ?").bind(now(), q.id),
  ]);
  return c.json({ quote: await shape(db, await open(db, q.id, u), u) });
});

partsQuotes.delete("/:id/lines/:line", async (c) => {
  const u = requirePerm(c, "catalog.view");
  const db = c.env.DB;
  const q = await draft(db, c.req.param("id"), u);
  await db.batch([
    db.prepare("DELETE FROM parts_quote_lines WHERE id = ? AND quote_id = ?").bind(c.req.param("line"), q.id),
    db.prepare("UPDATE parts_quotes SET updated_at = ? WHERE id = ?").bind(now(), q.id),
  ]);
  return c.json({ quote: await shape(db, await open(db, q.id, u), u) });
});

/** Delete a draft. A quote that was sent stays, so the people handling it keep their record. */
partsQuotes.delete("/:id", async (c) => {
  const u = requirePerm(c, "catalog.view");
  const db = c.env.DB;
  const q = await draft(db, c.req.param("id"), u);
  await db.batch([
    db.prepare("DELETE FROM parts_quote_lines WHERE quote_id = ?").bind(q.id),
    db.prepare("DELETE FROM parts_quotes WHERE id = ?").bind(q.id),
  ]);
  await audit(db, { userId: u.id, action: "parts_quote.delete", targetType: "parts_quote", targetId: q.id, detail: { number: q.number }, ip: c.get("ip") });
  return c.json({ ok: true });
});

/** Names of the active people who handle quote requests. */
async function handlerPeople(db: D1Database): Promise<{ id: string; name: string }[]> {
  const { results } = await db.prepare(
    `SELECT u.id, u.name, u.role,
            (SELECT group_concat(a.perm || '=' || a.allow) FROM user_access a WHERE a.user_id = u.id AND ${ACCESS_LIVE}) AS access,
            (SELECT ro.perms FROM roles ro WHERE ro.id = u.role) AS role_perms
       FROM users u WHERE u.status = 'active' ORDER BY u.name`,
  ).all<{ id: string; name: string; role: string; access: string | null; role_perms: string | null }>();
  return results.filter((r) => r.role !== "admin" && effective(r.role, readChanges(r.access), r.role_perms).has("quotes.manage")).map((r) => ({ id: r.id, name: r.name }));
}
const handlers = async (db: D1Database) => (await handlerPeople(db)).map((p) => p.name);

/** Send the draft to the people who handle quote requests. */
partsQuotes.post("/:id/send", async (c) => {
  const u = requirePerm(c, "catalog.view");
  const db = c.env.DB;
  const q = await draft(db, c.req.param("id"), u);
  const count = await db.prepare("SELECT COUNT(*) AS n FROM parts_quote_lines WHERE quote_id = ?").bind(q.id).first<{ n: number }>();
  if (!count?.n) fail(400, "Add at least one part before sending.");
  const b = await body(c);
  const at = now();
  const done = await db.prepare("UPDATE parts_quotes SET status = 'sent', current = 0, sent_at = ?, updated_at = ?, notes = COALESCE(?, notes) WHERE id = ? AND status = 'draft'")
    .bind(at, at, str(b.notes, 2000), q.id).run();
  if (!done.meta.changes) fail(409, "This quote was already sent.");
  await audit(db, { userId: u.id, action: "parts_quote.send", targetType: "parts_quote", targetId: q.id, detail: { number: q.number, parts: count.n }, ip: c.get("ip") });
  // Tell the people who handle quote requests that one arrived.
  await notify(db, (await handlerPeople(db)).map((p) => p.id), { kind: "quote_request", detail: { number: q.number, from: u.name, parts: count.n }, link: `/quotes/staff/${q.id}`, by: u.id });
  return c.json({ quote: await shape(db, await open(db, q.id, u), u), sentTo: await handlers(db) });
});

/** The people who handle quote requests mark a sent quote received, quoted or closed. */
partsQuotes.patch("/:id/status", async (c) => {
  const u = requirePerm(c, "quotes.manage");
  const db = c.env.DB;
  const q = await open(db, c.req.param("id"), u);
  if (q.status === "draft") fail(409, "This quote has not been sent yet.");
  const b = await body(c);
  const status = HANDLING.find((s) => s === b.status);
  if (!status) fail(400, "Pick received, quoted or closed.");
  await db.prepare("UPDATE parts_quotes SET status = ?, handled_by = ?, updated_at = ? WHERE id = ?").bind(status, u.id, now(), q.id).run();
  await audit(db, { userId: u.id, action: "parts_quote.status", targetType: "parts_quote", targetId: q.id, detail: { status }, ip: c.get("ip") });
  return c.json({ quote: await shape(db, await open(db, q.id, u), u) });
});
