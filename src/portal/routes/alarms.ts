// Alarm help from the machine manuals (Aaron, 2026-11-29): look an alarm up by its number, by words
// in the message, or by machine number, and read what the manual says: what it means, what the
// machine does, the possible causes and the procedure. The text is Ronchi's own manual text.
//
// Loading is done from the PC with the loader key (routes/catalog-loader.ts calls importAlarms);
// staff with kb.import can send the same file.
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { audit, now } from "../lib/db";
import { body, fail, requirePerm } from "../lib/http";

export const alarms = new Hono<AppEnv>();

const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const SERIAL = /^[A-Za-z0-9][A-Za-z0-9 ._-]{1,19}$/;
const NOTE_ID = /^[a-f0-9]{16,64}$/;
const MAX_MACHINES = 60;
const MAX_ALARMS = 2000;

/**
 * Save alarm lists read from manuals. Each machine sent replaces that machine's whole list, so
 * running the loader again is safe. Notes are saved once by id and shared between machines; a
 * machine's alarm may only point to a note sent in the same file or an earlier one.
 */
export async function importAlarms(db: D1Database, payload: unknown, by: { userId: string | null; ip?: string | null }) {
  const b = (payload && typeof payload === "object" ? payload : {}) as { notes?: unknown; machines?: unknown };
  const notes = Array.isArray(b.notes) ? b.notes : [];
  const machines = Array.isArray(b.machines) ? b.machines : [];
  if (!notes.length && !machines.length) fail(400, "Send alarm notes or machines.");
  if (machines.length > MAX_MACHINES) fail(400, `Send ${MAX_MACHINES} machines at most in one go.`);
  const at = now();
  const stmts: D1PreparedStatement[] = [];
  let noteCount = 0;
  for (const n of notes as Record<string, unknown>[]) {
    if (!n || typeof n.id !== "string" || !NOTE_ID.test(n.id)) fail(400, "A note has no usable id.");
    stmts.push(
      db.prepare(
        `INSERT INTO alarm_notes (id, title, description, consequence, causes, procedure, updated_at) VALUES (?,?,?,?,?,?,?)
         ON CONFLICT (id) DO UPDATE SET title = excluded.title, description = excluded.description, consequence = excluded.consequence,
           causes = excluded.causes, procedure = excluded.procedure, updated_at = excluded.updated_at`,
      ).bind(n.id, text(n.title, 200), text(n.description, 4000), text(n.consequence, 2000), text(n.causes, 6000), text(n.procedure, 8000), at),
    );
    noteCount++;
  }
  let alarmCount = 0;
  const serials: string[] = [];
  for (const m of machines as Record<string, unknown>[]) {
    const serial = typeof m?.serial === "string" ? m.serial.trim().toUpperCase() : "";
    if (!SERIAL.test(serial)) fail(400, "A machine has no usable number.");
    const list = Array.isArray(m.alarms) ? (m.alarms as unknown[]) : [];
    if (list.length > MAX_ALARMS) fail(400, `Machine ${serial} has more than ${MAX_ALARMS} alarms.`);
    const rows = new Map<number, [number, string, string | null]>();
    for (const a of list) {
      const [code, msg, note] = Array.isArray(a) ? a : [];
      const t = text(msg, 300);
      if (!Number.isInteger(code) || (code as number) < 0 || (code as number) > 99999 || !t) continue;
      rows.set(code as number, [code as number, t, typeof note === "string" && NOTE_ID.test(note) ? note : null]);
    }
    serials.push(serial);
    stmts.push(db.prepare("DELETE FROM machine_alarms WHERE serial = ?").bind(serial));
    const all = [...rows.values()];
    // D1 allows 100 bound values per statement: 4 per alarm, 24 alarms a statement.
    for (let i = 0; i < all.length; i += 24) {
      const part = all.slice(i, i + 24);
      stmts.push(
        db.prepare(`INSERT INTO machine_alarms (serial, code, text, note_id) VALUES ${part.map(() => "(?,?,?,?)").join(",")}`)
          .bind(...part.flatMap((r) => [serial, r[0], r[1], r[2]])),
      );
    }
    stmts.push(
      db.prepare("INSERT INTO alarm_sources (serial, manual, loaded_at) VALUES (?,?,?) ON CONFLICT (serial) DO UPDATE SET manual = excluded.manual, loaded_at = excluded.loaded_at")
        .bind(serial, text(m.manual, 400), at),
    );
    alarmCount += all.length;
  }
  await db.batch(stmts);
  await audit(db, { userId: by.userId, action: "alarms.import", detail: { machines: serials.length, alarms: alarmCount, notes: noteCount }, ip: by.ip ?? undefined });
  return { machines: serials.length, alarms: alarmCount, notes: noteCount };
}

interface NoteRow { id: string; title: string | null; description: string | null; consequence: string | null; causes: string | null; procedure: string | null }
const noteOut = (n: NoteRow | null | undefined) => (n ? { id: n.id, title: n.title, description: n.description, consequence: n.consequence, causes: n.causes, procedure: n.procedure } : null);
const like = (s: string) => `%${s.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;

/** How much is loaded, for the top of the page. */
alarms.get("/stats", async (c) => {
  requirePerm(c, "kb.view");
  const r = await c.env.DB.prepare(
    "SELECT (SELECT COUNT(DISTINCT serial) FROM machine_alarms) AS machines, (SELECT COUNT(*) FROM machine_alarms) AS alarms, (SELECT COUNT(DISTINCT code) FROM machine_alarms) AS codes, (SELECT COUNT(*) FROM alarm_notes) AS notes",
  ).first<{ machines: number; alarms: number; codes: number; notes: number }>();
  return c.json(r ?? { machines: 0, alarms: 0, codes: 0, notes: 0 });
});

/**
 * Search. ?q= is an alarm number or words from the message; ?machine= is a machine number (the
 * start of it is enough). With a machine, the answer is that machine's own alarms. Without one,
 * each different message is listed once with how many machines have it.
 */
alarms.get("/", async (c) => {
  requirePerm(c, "kb.view");
  const q = (c.req.query("q") ?? "").trim().slice(0, 80);
  const machine = (c.req.query("machine") ?? "").trim().toUpperCase().replace(/\s+/g, "").slice(0, 20);
  if (!q && !machine) return c.json({ results: [], machines: [] });
  const code = /^\d{1,5}$/.test(q) ? Number(q) : null;
  const where: string[] = [];
  const args: unknown[] = [];
  if (code !== null) { where.push("a.code = ?"); args.push(code); }
  else if (q) { where.push("(a.text LIKE ? ESCAPE '\\' OR n.title LIKE ? ESCAPE '\\')"); args.push(like(q), like(q)); }
  const db = c.env.DB;
  if (machine) {
    const { results: found } = await db.prepare("SELECT DISTINCT serial FROM machine_alarms WHERE serial LIKE ? ESCAPE '\\' ORDER BY serial LIMIT 12").bind(`${machine.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`).all<{ serial: string }>();
    const serials = found.map((r) => r.serial);
    const exact = serials.find((s) => s === machine) ?? (serials.length === 1 ? serials[0] : null);
    if (!exact) return c.json({ results: [], machines: serials });
    const { results } = await db.prepare(
      `SELECT a.code, a.text, a.note_id, n.title AS note_title FROM machine_alarms a LEFT JOIN alarm_notes n ON n.id = a.note_id
       WHERE a.serial = ? ${where.length ? `AND ${where.join(" AND ")}` : ""} ORDER BY a.code LIMIT 2000`,
    ).bind(exact, ...args).all<{ code: number; text: string; note_id: string | null; note_title: string | null }>();
    return c.json({ machine: exact, machines: serials, results: results.map((r) => ({ code: r.code, text: r.text, hasHelp: !!r.note_id, machines: 1 })) });
  }
  const { results } = await db.prepare(
    `SELECT a.code, a.text, MAX(a.note_id IS NOT NULL) AS has_help, COUNT(*) AS machines FROM machine_alarms a LEFT JOIN alarm_notes n ON n.id = a.note_id
     WHERE ${where.join(" AND ")} GROUP BY a.code, a.text COLLATE NOCASE ORDER BY machines DESC, a.code LIMIT 200`,
  ).bind(...args).all<{ code: number; text: string; has_help: number; machines: number }>();
  return c.json({ machines: [], results: results.map((r) => ({ code: r.code, text: r.text, hasHelp: !!r.has_help, machines: r.machines })) });
});

/**
 * One alarm number: every different message the manuals print for it, each with its help page and
 * the machines it is on. With ?machine=, only that machine's.
 */
alarms.get("/code/:code", async (c) => {
  requirePerm(c, "kb.view");
  const code = Number(c.req.param("code"));
  if (!Number.isInteger(code) || code < 0) fail(404, "No such alarm.");
  const machine = (c.req.query("machine") ?? "").trim().toUpperCase();
  const db = c.env.DB;
  const { results } = await db.prepare(
    `SELECT a.serial, a.text, a.note_id, s.manual, m.id AS machine_id, m.customer FROM machine_alarms a
     LEFT JOIN alarm_sources s ON s.serial = a.serial LEFT JOIN machines m ON m.serial = a.serial COLLATE NOCASE
     WHERE a.code = ? ${machine ? "AND a.serial = ?" : ""} ORDER BY a.serial LIMIT 1500`,
  ).bind(...(machine ? [code, machine] : [code])).all<{ serial: string; text: string; note_id: string | null; manual: string | null; machine_id: string | null; customer: string | null }>();
  if (!results.length) fail(404, "No manual lists that alarm.");
  const ids = [...new Set(results.map((r) => r.note_id).filter((x): x is string => !!x))];
  const notes = new Map<string, NoteRow>();
  for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50);
    const got = await db.prepare(`SELECT id, title, description, consequence, causes, procedure FROM alarm_notes WHERE id IN (${part.map(() => "?").join(",")})`).bind(...part).all<NoteRow>();
    for (const n of got.results) notes.set(n.id, n);
  }
  const variants = new Map<string, { text: string; note: ReturnType<typeof noteOut>; machines: { serial: string; id: string | null; customer: string | null; manual: string | null }[] }>();
  for (const r of results) {
    const key = `${r.text.toLowerCase()}|${r.note_id ?? ""}`;
    if (!variants.has(key)) variants.set(key, { text: r.text, note: noteOut(r.note_id ? notes.get(r.note_id) : null), machines: [] });
    variants.get(key)!.machines.push({ serial: r.serial, id: r.machine_id, customer: r.customer, manual: r.manual });
  }
  return c.json({ code, variants: [...variants.values()].sort((a, b) => b.machines.length - a.machines.length) });
});

/** Staff with kb.import can send the loader's file by hand. */
alarms.post("/import", async (c) => {
  const u = requirePerm(c, "kb.import");
  return c.json(await importAlarms(c.env.DB, await body(c), { userId: u.id, ip: c.get("ip") }));
});
