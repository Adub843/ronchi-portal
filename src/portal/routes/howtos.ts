// How-tos from the machine manuals (Aaron, 2026-11-29, approved 2026-11-30): every named procedure
// in a machine's manual, found by words or by machine number and shown as the manual's own pages,
// so the pictures stay with the steps. Staff only; nothing here reaches customers yet.
//
// Loading is done from the PC with the loader key (routes/catalog-loader.ts).
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { audit, now } from "../lib/db";
import { fail, requirePerm } from "../lib/http";

export const howtos = new Hono<AppEnv>();

const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const SERIAL = /^[A-Za-z0-9][A-Za-z0-9._-]{1,19}$/;
const ID = /^[a-f0-9]{16,64}$/;
export const HOWTO_AREAS = ["Safety", "Use", "Format change", "Cleaning", "Maintenance", "Installation", "Decommissioning"] as const;
const MAX_MACHINES = 10;
const MAX_HOWTOS = 400;
const MAX_PAGE = 2000;
const MAX_PICTURE = 1_500_000;
const like = (s: string) => `%${s.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
export const howtoPageKey = (serial: string, page: number) => `howto/${serial.toUpperCase()}/p${String(page).padStart(4, "0")}.jpg`;

/** Save the how-to lists read from manuals. Each machine sent replaces that machine's whole list. */
export async function importHowtos(db: D1Database, payload: unknown, by: { userId: string | null; ip?: string | null }) {
  const b = (payload && typeof payload === "object" ? payload : {}) as { machines?: unknown };
  const machines = Array.isArray(b.machines) ? b.machines : [];
  if (!machines.length) fail(400, "Send machines.");
  if (machines.length > MAX_MACHINES) fail(400, `Send ${MAX_MACHINES} machines at most in one go.`);
  const at = now();
  const stmts: D1PreparedStatement[] = [];
  let count = 0;
  for (const m of machines as Record<string, unknown>[]) {
    const serial = typeof m?.serial === "string" ? m.serial.trim().toUpperCase() : "";
    if (!SERIAL.test(serial)) fail(400, "A machine has no usable number.");
    const list = Array.isArray(m.howtos) ? (m.howtos as Record<string, unknown>[]) : [];
    if (list.length > MAX_HOWTOS) fail(400, `Machine ${serial} has more than ${MAX_HOWTOS} how-tos.`);
    stmts.push(db.prepare("DELETE FROM machine_howtos WHERE serial = ?").bind(serial));
    const seen = new Set<string>();
    list.forEach((h, i) => {
      const id = typeof h?.id === "string" && ID.test(h.id) ? h.id : null;
      const title = text(h?.title, 160);
      const topic = text(h?.topic, 160);
      const from = Number(h?.from), to = Number(h?.to);
      if (!id || seen.has(id) || !title || !topic || !Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > MAX_PAGE || to - from > 20) return;
      seen.add(id);
      const area = (HOWTO_AREAS as readonly string[]).includes(String(h.area)) ? String(h.area) : "Use";
      stmts.push(
        db.prepare(
          `INSERT INTO machine_howtos (id, serial, topic, title, area, skills, page_from, page_to, body_text, sort) VALUES (?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT (id) DO UPDATE SET serial = excluded.serial, topic = excluded.topic, title = excluded.title, area = excluded.area, skills = excluded.skills,
             page_from = excluded.page_from, page_to = excluded.page_to, body_text = excluded.body_text, sort = excluded.sort`,
        ).bind(id, serial, topic, title, area, text(h.skills, 200), from, to, text(h.text, 6000), i),
      );
      count++;
    });
    stmts.push(
      db.prepare("INSERT INTO howto_sources (serial, manual, lang, loaded_at) VALUES (?,?,?,?) ON CONFLICT (serial) DO UPDATE SET manual = excluded.manual, lang = excluded.lang, loaded_at = excluded.loaded_at")
        .bind(serial, text(m.manual, 400), text(m.lang, 5), at),
    );
  }
  for (let i = 0; i < stmts.length; i += 60) await db.batch(stmts.slice(i, i + 60));
  await audit(db, { userId: by.userId, action: "howtos.import", detail: { machines: machines.length, howtos: count }, ip: by.ip ?? undefined });
  return { machines: machines.length, howtos: count };
}

/** Save one manual page picture (JPEG) for a machine's how-tos. */
export async function saveHowtoPage(env: AppEnv["Bindings"], serialRaw: string, pageRaw: string, type: string, data: ArrayBuffer) {
  const serial = serialRaw.trim().toUpperCase();
  const page = Number(pageRaw);
  if (!SERIAL.test(serial) || !Number.isInteger(page) || page < 1 || page > MAX_PAGE) fail(400, "No such page.");
  const head = new Uint8Array(data.slice(0, 3));
  if (type !== "image/jpeg" || head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) fail(400, "The page picture must be a JPEG.");
  if (data.byteLength > MAX_PICTURE) fail(400, "The page picture is too big.");
  await env.FILES.put(howtoPageKey(serial, page), data, { httpMetadata: { contentType: "image/jpeg" } });
  return { ok: true };
}

interface Row { id: string; serial: string; topic: string; title: string; area: string; skills: string | null; page_from: number; page_to: number }

howtos.get("/stats", async (c) => {
  requirePerm(c, "kb.view");
  const r = await c.env.DB.prepare(
    "SELECT (SELECT COUNT(DISTINCT serial) FROM machine_howtos) AS machines, (SELECT COUNT(*) FROM machine_howtos) AS howtos, (SELECT COUNT(DISTINCT topic) FROM machine_howtos) AS topics",
  ).first<{ machines: number; howtos: number; topics: number }>();
  return c.json(r ?? { machines: 0, howtos: 0, topics: 0 });
});

/**
 * Search. ?machine= (the start of a machine number is enough) lists that machine's how-tos in the
 * manual's order; ?q= narrows by words. With words and no machine, each procedure is listed once
 * with how many machines have it and one machine to open it on.
 */
howtos.get("/", async (c) => {
  requirePerm(c, "kb.view");
  const q = (c.req.query("q") ?? "").trim().slice(0, 80);
  const machine = (c.req.query("machine") ?? "").trim().toUpperCase().replace(/\s+/g, "").slice(0, 20);
  if (!q && !machine) return c.json({ results: [], machines: [] });
  const db = c.env.DB;
  const words = q.split(/\s+/).filter(Boolean).slice(0, 6);
  const where = words.map(() => "(h.title LIKE ? ESCAPE '\\' OR h.body_text LIKE ? ESCAPE '\\')");
  const args = words.flatMap((w) => [like(w), like(w)]);
  if (machine) {
    const { results: found } = await db.prepare("SELECT DISTINCT serial FROM machine_howtos WHERE serial LIKE ? ESCAPE '\\' ORDER BY serial LIMIT 12").bind(`${machine.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`).all<{ serial: string }>();
    const serials = found.map((r) => r.serial);
    const exact = serials.find((s) => s === machine) ?? (serials.length === 1 ? serials[0] : null);
    if (!exact) return c.json({ results: [], machines: serials });
    const { results } = await db.prepare(
      `SELECT h.id, h.serial, h.topic, h.title, h.area, h.skills, h.page_from, h.page_to FROM machine_howtos h
       WHERE h.serial = ? ${where.length ? `AND ${where.join(" AND ")}` : ""} ORDER BY h.sort LIMIT 400`,
    ).bind(exact, ...args).all<Row>();
    return c.json({ machine: exact, machines: serials, results: results.map((r) => ({ id: r.id, title: r.title, area: r.area, skills: r.skills, pages: r.page_to - r.page_from + 1, machines: 1, serial: r.serial })) });
  }
  const { results } = await db.prepare(
    `SELECT MIN(h.id) AS id, h.topic, MIN(h.title) AS title, MIN(h.area) AS area, MIN(h.skills) AS skills, COUNT(*) AS machines, MIN(h.serial) AS serial,
       MAX(h.title LIKE ? ESCAPE '\\') AS in_title
     FROM machine_howtos h WHERE ${where.join(" AND ")} GROUP BY h.topic ORDER BY in_title DESC, machines DESC, title LIMIT 150`,
  ).bind(like(q), ...args).all<{ id: string; topic: string; title: string; area: string; skills: string | null; machines: number; serial: string }>();
  return c.json({ machines: [], results: results.map((r) => ({ id: r.id, title: r.title, area: r.area, skills: r.skills, pages: null, machines: r.machines, serial: r.serial, topic: r.topic })) });
});

/** One how-to: its pages, and the other machines whose manual has the same procedure. */
howtos.get("/:id{[a-f0-9]{16,64}}", async (c) => {
  requirePerm(c, "kb.view");
  const db = c.env.DB;
  const h = await db.prepare(
    `SELECT h.id, h.serial, h.topic, h.title, h.area, h.skills, h.page_from, h.page_to, s.manual, s.lang, m.id AS machine_id
     FROM machine_howtos h LEFT JOIN howto_sources s ON s.serial = h.serial LEFT JOIN machines m ON m.serial = h.serial COLLATE NOCASE WHERE h.id = ?`,
  ).bind(c.req.param("id")).first<Row & { manual: string | null; lang: string | null; machine_id: string | null }>();
  if (!h) fail(404, "No such how-to.");
  const { results: same } = await db.prepare("SELECT id, serial FROM machine_howtos WHERE topic = ? AND id <> ? ORDER BY serial LIMIT 200").bind(h.topic, h.id).all<{ id: string; serial: string }>();
  const pages: number[] = [];
  for (let p = h.page_from; p <= h.page_to; p++) pages.push(p);
  return c.json({ id: h.id, serial: h.serial, machineId: h.machine_id, title: h.title, area: h.area, skills: h.skills, pages, manual: h.manual, lang: h.lang, also: same });
});

/** A manual page picture. Only pages that belong to one of the machine's how-tos are served. */
howtos.get("/page/:serial/:page{[0-9]{1,4}}", async (c) => {
  requirePerm(c, "kb.view");
  const serial = c.req.param("serial").toUpperCase();
  const page = Number(c.req.param("page"));
  if (!SERIAL.test(serial)) fail(404, "Not found.");
  const ok = await c.env.DB.prepare("SELECT 1 AS x FROM machine_howtos WHERE serial = ? AND page_from <= ? AND page_to >= ? LIMIT 1").bind(serial, page, page).first();
  const obj = ok ? await c.env.FILES.get(howtoPageKey(serial, page)) : null;
  if (!obj) fail(404, "Not found.");
  return new Response(obj.body, {
    headers: { "Content-Type": "image/jpeg", "Content-Length": String(obj.size), "Cache-Control": "private, max-age=3600", "Content-Security-Policy": "default-src 'none'; sandbox" },
  });
});
