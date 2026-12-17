// Training from the machine manuals (Aaron, 2026-11-29, approved 2026-11-30). For one machine there
// is an operator course (the basics) and a technician course (the rest). A course is modules of lessons; a lesson is one of
// that machine's how-tos (the manual's own pages). The check at the end asks about that machine's
// alarms, with the answers taken from its alarm help. Staff only for now.
import { highestMachineFirst } from "../../shared/machine-number";
import { Hono, type Context } from "hono";
import type { AppEnv, SessionUser } from "../env";
import { now } from "../lib/db";
import { body, fail, has, requirePerm } from "../lib/http";

export const training = new Hono<AppEnv>();

import { buildCheck as buildQuestions, courseModules, hasCheck as trackHasCheck, PASS, type AlarmHelpRow, type Question, type Track } from "../../shared/training";

export type { Track };

const trackOf = (v: unknown): Track => (v === "maintenance" ? "maintenance" : v === "operator" ? "operator" : fail(400, "Choose the operator or the technician course."));
async function machineOf(db: D1Database, raw: unknown): Promise<string> {
  const want = String(raw ?? "").trim().toUpperCase().replace(/\s+/g, "").slice(0, 20);
  if (!want) fail(400, "Type a machine number.");
  const r = await db.prepare("SELECT serial FROM machine_howtos WHERE serial = ? LIMIT 1").bind(want).first<{ serial: string }>();
  if (!r) fail(404, "No training is ready for that machine. Its manual has no how-tos loaded.");
  return r.serial.toUpperCase();
}

/** The check for one person's attempt: questions about this machine's alarms, answers from its alarm help. */
async function buildCheck(db: D1Database, serial: string, track: Track, seed: string): Promise<Question[]> {
  const { results } = await db.prepare(
    `SELECT a.code, a.text, n.id, n.consequence, n.causes, n.procedure FROM machine_alarms a JOIN alarm_notes n ON n.id = a.note_id
     WHERE a.serial = ? ORDER BY a.code`,
  ).bind(serial).all<AlarmHelpRow>();
  return buildQuestions(results, track, seed);
}

const seedOf = (u: SessionUser, serial: string, track: Track, attempt: number) => `${u.id}|${serial}|${track}|${attempt}`;

async function course(db: D1Database, u: { id: string }, serial: string, track: Track) {
  const { results } = await db.prepare(
    `SELECT h.id, h.title, h.area, h.skills, h.page_from, h.page_to, d.done_at FROM machine_howtos h
     LEFT JOIN training_lessons_done d ON d.howto_id = h.id AND d.user_id = ? WHERE h.serial = ? ORDER BY h.sort`,
  ).bind(u.id, serial).all<{ id: string; title: string; area: string; skills: string | null; page_from: number; page_to: number; done_at: string | null }>();
  const modules = courseModules(results, track);
  const lessons = modules.flatMap((m) => m.lessons);
  const check = await db.prepare("SELECT attempts, score, total, passed_at FROM training_checks WHERE user_id = ? AND serial = ? AND track = ?").bind(u.id, serial, track).first<{ attempts: number; score: number | null; total: number | null; passed_at: string | null }>();
  const hasCheck = trackHasCheck(track) && (await db.prepare("SELECT COUNT(DISTINCT note_id) AS n FROM machine_alarms WHERE serial = ? AND note_id IS NOT NULL").bind(serial).first<{ n: number }>())!.n >= 4;
  const done = lessons.filter((l) => l.doneAt).length;
  return {
    machine: serial, track, modules, lessons: lessons.length, done,
    check: { available: hasCheck, attempts: check?.attempts ?? 0, score: check?.score ?? null, total: check?.total ?? null, passedAt: check?.passed_at ?? null },
    complete: lessons.length > 0 && done === lessons.length && (!hasCheck || !!check?.passed_at),
  };
}

/** Machines that have training, for the picker. ?q= is the start of a machine number. */
training.get("/machines", async (c) => {
  requirePerm(c, "kb.view");
  const q = (c.req.query("q") ?? "").trim().toUpperCase().replace(/\s+/g, "").slice(0, 20);
  const { results } = await c.env.DB.prepare(
    `SELECT h.serial, COUNT(*) AS howtos, m.id AS machine_id, m.model, m.customer FROM machine_howtos h LEFT JOIN machines m ON m.serial = h.serial COLLATE NOCASE
     WHERE h.serial LIKE ? ESCAPE '\\' GROUP BY h.serial ORDER BY ${highestMachineFirst("h.serial")} LIMIT 200`,
  ).bind(`${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`).all<{ serial: string; howtos: number; machine_id: string | null; model: string | null; customer: string | null }>();
  return c.json({ machines: results.map((r) => ({ serial: r.serial, howtos: r.howtos, id: r.machine_id, model: r.model, customer: r.customer })) });
});

/** One course for the person asking: modules, lessons with what they have read, and their check. */
training.get("/course", async (c) => {
  const u = requirePerm(c, "kb.view");
  const serial = await machineOf(c.env.DB, c.req.query("machine"));
  return c.json(await course(c.env.DB, u, serial, trackOf(c.req.query("track"))));
});

/** Tick or untick a lesson as read. */
training.post("/lesson", async (c) => {
  const u = requirePerm(c, "kb.view");
  const b = await body(c);
  const id = typeof b.id === "string" && /^[a-f0-9]{16,64}$/.test(b.id) ? b.id : fail(400, "No such lesson.");
  if (!(await c.env.DB.prepare("SELECT 1 AS x FROM machine_howtos WHERE id = ?").bind(id).first())) fail(404, "No such lesson.");
  if (b.done === false) await c.env.DB.prepare("DELETE FROM training_lessons_done WHERE user_id = ? AND howto_id = ?").bind(u.id, id).run();
  else await c.env.DB.prepare("INSERT INTO training_lessons_done (user_id, howto_id, done_at) VALUES (?,?,?) ON CONFLICT DO NOTHING").bind(u.id, id, now()).run();
  return c.json({ ok: true });
});

async function attemptNo(c: Context<AppEnv>, u: SessionUser, serial: string, track: Track) {
  const r = await c.env.DB.prepare("SELECT attempts FROM training_checks WHERE user_id = ? AND serial = ? AND track = ?").bind(u.id, serial, track).first<{ attempts: number }>();
  return r?.attempts ?? 0;
}

/** The questions of the person's next attempt. The right answers stay on the server. */
training.get("/check", async (c) => {
  const u = requirePerm(c, "kb.view");
  const serial = await machineOf(c.env.DB, c.req.query("machine"));
  const track = trackOf(c.req.query("track"));
  const qs = await buildCheck(c.env.DB, serial, track, seedOf(u, serial, track, await attemptNo(c, u, serial, track)));
  if (qs.length < 4) fail(404, "This machine's manual has no alarm help to build a check from.");
  return c.json({ machine: serial, track, pass: Math.ceil(qs.length * PASS), questions: qs.map((q) => ({ alarm: q.code, message: q.text, prompt: q.prompt, options: q.options })) });
});

/** Mark an attempt. Shows which were right, with the right answer for the ones missed. */
training.post("/check", async (c) => {
  const u = requirePerm(c, "kb.view");
  const b = await body(c);
  const serial = await machineOf(c.env.DB, b.machine);
  const track = trackOf(b.track);
  const attempt = await attemptNo(c, u, serial, track);
  const qs = await buildCheck(c.env.DB, serial, track, seedOf(u, serial, track, attempt));
  const answers = Array.isArray(b.answers) ? b.answers : [];
  if (qs.length < 4 || answers.length !== qs.length) fail(400, "Answer every question.");
  const results = qs.map((q, i) => ({ right: answers[i] === q.answer, answer: q.options[q.answer] }));
  const score = results.filter((r) => r.right).length;
  const passed = score >= Math.ceil(qs.length * PASS);
  const at = now();
  await c.env.DB.prepare(
    `INSERT INTO training_checks (user_id, serial, track, attempts, score, total, passed_at) VALUES (?,?,?,?,?,?,?)
     ON CONFLICT (user_id, serial, track) DO UPDATE SET attempts = training_checks.attempts + 1,
       score = MAX(COALESCE(training_checks.score, 0), excluded.score), total = excluded.total, passed_at = COALESCE(training_checks.passed_at, excluded.passed_at)`,
  ).bind(u.id, serial, track, 1, score, qs.length, passed ? at : null).run();
  return c.json({ score, total: qs.length, passed, results });
});

/** Who has done what on one course, for the person running the training (needs kb.publish). */
training.get("/people", async (c) => {
  requirePerm(c, "kb.publish");
  const serial = await machineOf(c.env.DB, c.req.query("machine"));
  const track = trackOf(c.req.query("track"));
  const { results: people } = await c.env.DB.prepare(
    `SELECT u.id, u.name FROM users u WHERE u.status = 'active' AND (
       EXISTS (SELECT 1 FROM training_lessons_done d JOIN machine_howtos h ON h.id = d.howto_id WHERE d.user_id = u.id AND h.serial = ?)
       OR EXISTS (SELECT 1 FROM training_checks k WHERE k.user_id = u.id AND k.serial = ? AND k.track = ?)) ORDER BY u.name LIMIT 200`,
  ).bind(serial, serial, track).all<{ id: string; name: string }>();
  const out = [];
  for (const p of people) {
    const k = await course(c.env.DB, p, serial, track);
    out.push({ id: p.id, name: p.name, done: k.done, lessons: k.lessons, check: k.check, complete: k.complete });
  }
  return c.json({ machine: serial, track, people: out });
});

/** The sign-off sheet of one person (yourself, or anyone when you run the training). */
training.get("/sheet", async (c) => {
  const u = requirePerm(c, "kb.view");
  const who = c.req.query("user") || u.id;
  if (who !== u.id && !has(u, "kb.publish")) fail(403, "Your role doesn't allow this.");
  const person = await c.env.DB.prepare("SELECT id, name FROM users WHERE id = ?").bind(who).first<{ id: string; name: string }>();
  if (!person) fail(404, "No such person.");
  const serial = await machineOf(c.env.DB, c.req.query("machine"));
  const m = await c.env.DB.prepare("SELECT model, customer FROM machines WHERE serial = ? COLLATE NOCASE").bind(serial).first<{ model: string | null; customer: string | null }>();
  return c.json({ person: person.name, model: m?.model ?? null, ...(await course(c.env.DB, person, serial, trackOf(c.req.query("track")))) });
});
