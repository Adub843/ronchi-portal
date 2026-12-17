// Alarm help and training for a customer's own machines. Everything here goes through two checks:
// Ronchi America switched that part on for the person's company, and the machine is listed for
// the company (lib/access.ts). Anything else is "Not found.", the same as a machine that doesn't exist.
import { highestMachineFirst } from "../../shared/machine-number";
import { Hono, type Context } from "hono";
import { buildCheck, courseModules, PASS, type AlarmHelpRow, type LessonRow, type Track } from "../../shared/training";
import type { Customer, PartsApp } from "../env";
import { companySerials, requireMachine } from "../lib/access";
import { body, fail, now, requireCustomer } from "../lib/http";

export const learn = new Hono<PartsApp>();

function requireModule(c: Context<PartsApp>, which: "alarms" | "training"): Customer {
  const u = requireCustomer(c);
  if (!u.modules[which]) fail(404, "Not found.");
  return u;
}
const like = (s: string) => `%${s.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
const marks = (n: number) => Array.from({ length: n }, () => "?").join(",");

// ---------- Alarm help ----------

/** The person's machines that have an alarm list. */
learn.get("/alarms/machines", async (c) => {
  const u = requireModule(c, "alarms");
  const { results } = await c.env.PARTS_DB.prepare(
    `SELECT cm.serial, cm.label, m.model, (SELECT COUNT(*) FROM machine_alarms a WHERE a.serial = cm.serial) AS alarms
       FROM company_machines cm LEFT JOIN machines m ON m.serial = cm.serial WHERE cm.company_id = ? ORDER BY ${highestMachineFirst("cm.serial")}`,
  ).bind(u.companyId).all<{ serial: string; label: string | null; model: string | null; alarms: number }>();
  return c.json({ machines: results.filter((r) => r.alarms > 0) });
});

/** Search by alarm number or words from the message, on one of the person's machines or all of them. */
learn.get("/alarms", async (c) => {
  const u = requireModule(c, "alarms");
  const db = c.env.PARTS_DB;
  const q = (c.req.query("q") ?? "").trim().slice(0, 80);
  const machine = (c.req.query("machine") ?? "").trim().toUpperCase();
  const serials = machine ? [(await requireMachine(db, u, machine)).serial] : await companySerials(db, u);
  if (!serials.length || (!q && !machine)) return c.json({ results: [] });
  const code = /^\d{1,5}$/.test(q) ? Number(q) : null;
  const where = code !== null ? "AND a.code = ?" : q ? "AND (a.text LIKE ? ESCAPE '\\' OR n.title LIKE ? ESCAPE '\\')" : "";
  const args = code !== null ? [code] : q ? [like(q), like(q)] : [];
  const { results } = await db.prepare(
    `SELECT a.serial, a.code, a.text, a.note_id IS NOT NULL AS has_help FROM machine_alarms a LEFT JOIN alarm_notes n ON n.id = a.note_id
      WHERE a.serial IN (${marks(serials.length)}) ${where} ORDER BY a.code, a.serial LIMIT 2000`,
  ).bind(...serials.slice(0, 90), ...args).all<{ serial: string; code: number; text: string; has_help: number }>();
  return c.json({ results: results.map((r) => ({ serial: r.serial, code: r.code, text: r.text, hasHelp: !!r.has_help })) });
});

/** One alarm on one of the person's machines, with what the manual says about it. */
learn.get("/alarms/:serial/:code{[0-9]{1,5}}", async (c) => {
  const u = requireModule(c, "alarms");
  const m = await requireMachine(c.env.PARTS_DB, u, c.req.param("serial"));
  const a = await c.env.PARTS_DB.prepare(
    `SELECT a.code, a.text, n.title, n.description, n.consequence, n.causes, n.procedure, n.id AS note_id
       FROM machine_alarms a LEFT JOIN alarm_notes n ON n.id = a.note_id WHERE a.serial = ? AND a.code = ?`,
  ).bind(m.serial, Number(c.req.param("code"))).first<{ code: number; text: string; title: string | null; description: string | null; consequence: string | null; causes: string | null; procedure: string | null; note_id: string | null }>();
  if (!a) fail(404, "Not found.");
  return c.json({
    machine: m.serial, model: m.model, code: a.code, text: a.text,
    help: a.note_id ? { title: a.title, description: a.description, consequence: a.consequence, causes: a.causes, procedure: a.procedure } : null,
  });
});

// ---------- Training ----------

const trackOf = (v: unknown): Track => (v === "maintenance" ? "maintenance" : v === "operator" ? "operator" : fail(400, "Choose the operator or the technician course."));

async function lessons(db: D1Database, u: Customer, serial: string): Promise<LessonRow[]> {
  const { results } = await db.prepare(
    `SELECT h.id, h.title, h.area, h.skills, h.page_from, h.page_to, d.done_at FROM machine_howtos h
       LEFT JOIN lessons_done d ON d.howto_id = h.id AND d.user_id = ? WHERE h.serial = ? ORDER BY h.sort`,
  ).bind(u.id, serial).all<LessonRow>();
  return results;
}
async function helpRows(db: D1Database, serial: string): Promise<AlarmHelpRow[]> {
  const { results } = await db.prepare(
    "SELECT a.code, a.text, n.id, n.consequence, n.causes, n.procedure FROM machine_alarms a JOIN alarm_notes n ON n.id = a.note_id WHERE a.serial = ? ORDER BY a.code",
  ).bind(serial).all<AlarmHelpRow>();
  return results;
}
const seedOf = (u: Customer, serial: string, track: Track, attempt: number) => `${u.id}|${serial}|${track}|${attempt}`;
async function attemptNo(db: D1Database, u: Customer, serial: string, track: Track) {
  const r = await db.prepare("SELECT attempts FROM training_checks WHERE user_id = ? AND serial = ? AND track = ?").bind(u.id, serial, track).first<{ attempts: number }>();
  return r?.attempts ?? 0;
}

async function course(db: D1Database, u: Customer, serial: string, track: Track) {
  const modules = courseModules(await lessons(db, u, serial), track);
  const all = modules.flatMap((m) => m.lessons);
  const check = await db.prepare("SELECT attempts, score, total, passed_at FROM training_checks WHERE user_id = ? AND serial = ? AND track = ?").bind(u.id, serial, track).first<{ attempts: number; score: number | null; total: number | null; passed_at: string | null }>();
  // The check is offered when this track's questions can really be built from the published help.
  const hasCheck = buildCheck(await helpRows(db, serial), track, "probe").length >= 4;
  const done = all.filter((l) => l.doneAt).length;
  return {
    machine: serial, track, modules, lessons: all.length, done,
    check: { available: hasCheck, attempts: check?.attempts ?? 0, score: check?.score ?? null, total: check?.total ?? null, passedAt: check?.passed_at ?? null },
    complete: all.length > 0 && done === all.length && (!hasCheck || !!check?.passed_at),
  };
}

/** The person's machines that have training. */
learn.get("/training/machines", async (c) => {
  const u = requireModule(c, "training");
  const { results } = await c.env.PARTS_DB.prepare(
    `SELECT cm.serial, cm.label, m.model, (SELECT COUNT(*) FROM machine_howtos h WHERE h.serial = cm.serial) AS howtos
       FROM company_machines cm LEFT JOIN machines m ON m.serial = cm.serial WHERE cm.company_id = ? ORDER BY ${highestMachineFirst("cm.serial")}`,
  ).bind(u.companyId).all<{ serial: string; label: string | null; model: string | null; howtos: number }>();
  return c.json({ machines: results.filter((r) => r.howtos > 0) });
});

/** One course for the person asking: modules, lessons with what they have read, and their check. */
learn.get("/training/course", async (c) => {
  const u = requireModule(c, "training");
  const m = await requireMachine(c.env.PARTS_DB, u, c.req.query("machine") ?? "");
  return c.json({ model: m.model, person: u.name, company: u.companyName, ...(await course(c.env.PARTS_DB, u, m.serial, trackOf(c.req.query("track")))) });
});

/** A lesson: its title and pages. */
learn.get("/training/lesson/:id{[a-f0-9]{16,64}}", async (c) => {
  const u = requireModule(c, "training");
  const h = await c.env.PARTS_DB.prepare(
    `SELECT h.id, h.serial, h.title, h.area, h.skills, h.page_from, h.page_to FROM machine_howtos h
       JOIN company_machines cm ON cm.serial = h.serial AND cm.company_id = ? WHERE h.id = ?`,
  ).bind(u.companyId, c.req.param("id")).first<{ id: string; serial: string; title: string; area: string; skills: string | null; page_from: number; page_to: number }>();
  if (!h) fail(404, "Not found.");
  const pages: number[] = [];
  for (let p = h.page_from; p <= h.page_to; p++) pages.push(p);
  const done = await c.env.PARTS_DB.prepare("SELECT done_at FROM lessons_done WHERE user_id = ? AND howto_id = ?").bind(u.id, h.id).first<{ done_at: string }>();
  return c.json({ id: h.id, serial: h.serial, title: h.title, area: h.area, skills: h.skills, pages, doneAt: done?.done_at ?? null });
});

/** A manual page picture, only when it belongs to a published procedure of one of the company's machines. */
learn.get("/training/page/:serial/:page{[0-9]{1,4}}", async (c) => {
  const u = requireModule(c, "training");
  const m = await requireMachine(c.env.PARTS_DB, u, c.req.param("serial"));
  const page = Number(c.req.param("page"));
  const ok = await c.env.PARTS_DB.prepare("SELECT 1 FROM machine_howtos WHERE serial = ? AND page_from <= ? AND page_to >= ? LIMIT 1").bind(m.serial, page, page).first();
  const obj = ok ? await c.env.PARTS_FILES.get(`howto/${m.serial.toUpperCase()}/p${String(page).padStart(4, "0")}.jpg`) : null;
  if (!obj) fail(404, "Not found.");
  return new Response(obj.body, {
    headers: { "Content-Type": "image/jpeg", "Content-Length": String(obj.size), "Cache-Control": "private, max-age=3600", "Content-Security-Policy": "default-src 'none'; sandbox" },
  });
});

/** Tick or untick a lesson as read. */
learn.post("/training/lesson", async (c) => {
  const u = requireModule(c, "training");
  const b = await body(c);
  const id = typeof b.id === "string" && /^[a-f0-9]{16,64}$/.test(b.id) ? b.id : fail(404, "Not found.");
  const mine = await c.env.PARTS_DB.prepare("SELECT 1 FROM machine_howtos h JOIN company_machines cm ON cm.serial = h.serial AND cm.company_id = ? WHERE h.id = ?").bind(u.companyId, id).first();
  if (!mine) fail(404, "Not found.");
  if (b.done === false) await c.env.PARTS_DB.prepare("DELETE FROM lessons_done WHERE user_id = ? AND howto_id = ?").bind(u.id, id).run();
  else await c.env.PARTS_DB.prepare("INSERT INTO lessons_done (user_id, howto_id, done_at) VALUES (?,?,?) ON CONFLICT DO NOTHING").bind(u.id, id, now()).run();
  return c.json({ ok: true });
});

/** The questions of the person's next attempt. The right answers stay on the server. */
learn.get("/training/check", async (c) => {
  const u = requireModule(c, "training");
  const db = c.env.PARTS_DB;
  const m = await requireMachine(db, u, c.req.query("machine") ?? "");
  const track = trackOf(c.req.query("track"));
  const qs = buildCheck(await helpRows(db, m.serial), track, seedOf(u, m.serial, track, await attemptNo(db, u, m.serial, track)));
  if (qs.length < 4) fail(404, "Not found.");
  return c.json({ machine: m.serial, track, pass: Math.ceil(qs.length * PASS), questions: qs.map((q) => ({ alarm: q.code, message: q.text, prompt: q.prompt, options: q.options })) });
});

/** Mark an attempt. Shows which were right, with the right answer for the ones missed. */
learn.post("/training/check", async (c) => {
  const u = requireModule(c, "training");
  const db = c.env.PARTS_DB;
  const b = await body(c);
  const m = await requireMachine(db, u, String(b.machine ?? ""));
  const track = trackOf(b.track);
  const qs = buildCheck(await helpRows(db, m.serial), track, seedOf(u, m.serial, track, await attemptNo(db, u, m.serial, track)));
  const answers = Array.isArray(b.answers) ? b.answers : [];
  if (qs.length < 4 || answers.length !== qs.length) fail(400, "Answer every question.");
  const results = qs.map((q, i) => ({ right: answers[i] === q.answer, answer: q.options[q.answer] }));
  const score = results.filter((r) => r.right).length;
  const passed = score >= Math.ceil(qs.length * PASS);
  await db.prepare(
    `INSERT INTO training_checks (user_id, serial, track, attempts, score, total, passed_at) VALUES (?,?,?,?,?,?,?)
     ON CONFLICT (user_id, serial, track) DO UPDATE SET attempts = training_checks.attempts + 1,
       score = MAX(COALESCE(training_checks.score, 0), excluded.score), total = excluded.total, passed_at = COALESCE(training_checks.passed_at, excluded.passed_at)`,
  ).bind(u.id, m.serial.toUpperCase(), track, 1, score, qs.length, passed ? now() : null).run();
  return c.json({ score, total: qs.length, passed, results });
});
