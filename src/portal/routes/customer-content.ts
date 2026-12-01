// Alarm help and training for customers (Aaron's plan, approved 2026-11-30). Staff publish one
// machine's alarm list, alarm help and how-to pages to the customer site; a customer sees them only
// for their own machines, and only when the company has that part switched on.
//
// What goes: operator and maintenance material. What stays Ronchi only until a person approves the
// entry: anything about live electrical work, passwords or parameter changes, anything the manual
// gives to an electrician, and installation and decommissioning. Nothing that names another
// customer, site or machine number ever goes.
import { Hono } from "hono";
import { scanForCustomerData } from "../../shared/privacy";
import { CUSTOMER_AREAS, ronchiOnlyReason } from "../../shared/training";
import type { AppEnv } from "../env";
import { audit, now } from "../lib/db";
import { body, fail, requirePerm } from "../lib/http";
import { partsCall } from "../lib/parts-site";
import { privateTerms } from "./catalog";
import { howtoPageKey } from "./howtos";

export const customerContent = new Hono<AppEnv>();

const SERIAL = /^[A-Za-z0-9]{3,12}$/;
const serialOf = (raw: string) => (SERIAL.test(raw) ? raw.toUpperCase() : fail(404, "Not found."));

interface Note { id: string; title: string | null; description: string | null; consequence: string | null; causes: string | null; procedure: string | null }
interface Howto { id: string; topic: string; title: string; area: string; skills: string | null; page_from: number; page_to: number; body_text: string | null }
export interface HeldEntry { kind: "note" | "howto"; key: string; title: string; detail: string; reason: string; state: "held" | "approved" | "kept" }

/** Everything loaded for a machine, split into what customers get and what is held back. */
async function sortContent(db: D1Database, serial: string) {
  const { results: alarms } = await db.prepare("SELECT code, text, note_id FROM machine_alarms WHERE serial = ? ORDER BY code").bind(serial).all<{ code: number; text: string; note_id: string | null }>();
  const { results: notes } = await db.prepare(
    "SELECT DISTINCT n.id, n.title, n.description, n.consequence, n.causes, n.procedure FROM machine_alarms a JOIN alarm_notes n ON n.id = a.note_id WHERE a.serial = ?",
  ).bind(serial).all<Note>();
  const { results: howtos } = await db.prepare("SELECT id, topic, title, area, skills, page_from, page_to, body_text FROM machine_howtos WHERE serial = ? ORDER BY sort").bind(serial).all<Howto>();
  const source = await db.prepare("SELECT lang FROM howto_sources WHERE serial = ?").bind(serial).first<{ lang: string | null }>();
  const { results: decided } = await db.prepare("SELECT kind, key, ok FROM customer_decisions").all<{ kind: string; key: string; ok: number }>();
  const decision = new Map(decided.map((d) => [`${d.kind}|${d.key}`, !!d.ok]));

  // Text that names another customer, a site or another machine never goes, approved or not.
  const noteText = (n: Note) => [n.title, n.description, n.consequence, n.causes, n.procedure].filter(Boolean).join("\n");
  const everything = [...alarms.map((a) => a.text), ...notes.map(noteText), ...howtos.map((h) => h.title)].join("\n");
  const named = scanForCustomerData(everything, await privateTerms(db))
    .filter((f) => !(f.kind === "machine_number" && f.match.toUpperCase() === serial))
    .map((f) => f.match.toLowerCase());
  const names = (text: string) => { const t = text.toLowerCase(); return named.find((n) => t.includes(n)) ?? null; };

  const held: HeldEntry[] = [];
  const okNotes: Note[] = [];
  for (const n of notes) {
    const text = noteText(n);
    const first = alarms.find((a) => a.note_id === n.id);
    const title = n.title || (first ? `Alarm ${first.code}: ${first.text}` : "Alarm help");
    const detail = alarms.filter((a) => a.note_id === n.id).slice(0, 6).map((a) => a.code).join(", ");
    const other = names(text);
    if (other) { held.push({ kind: "note", key: n.id, title, detail, reason: `names "${other}"`, state: "kept" }); continue; }
    const d = decision.get(`note|${n.id}`);
    const reason = ronchiOnlyReason(text);
    if (d === true || (d === undefined && !reason)) {
      okNotes.push(n);
      if (d === true) held.push({ kind: "note", key: n.id, title, detail, reason: reason ?? "", state: "approved" });
    } else held.push({ kind: "note", key: n.id, title, detail, reason: reason ?? "kept by Ronchi", state: d === false ? "kept" : "held" });
  }
  const okHowtos: Howto[] = [];
  for (const h of howtos) {
    const detail = `${h.area}${h.skills ? ` · ${h.skills}` : ""}`;
    const other = names(h.title);
    if (other) { held.push({ kind: "howto", key: h.topic, title: h.title, detail, reason: `names "${other}"`, state: "kept" }); continue; }
    const d = decision.get(`howto|${h.topic}`);
    const reason = !CUSTOMER_AREAS.includes(h.area) ? h.area.toLowerCase()
      : /electrician/i.test(h.skills ?? "") ? "electrician"
      : ronchiOnlyReason(h.title, h.body_text);
    if (d === true || (d === undefined && !reason)) {
      okHowtos.push(h);
      if (d === true) held.push({ kind: "howto", key: h.topic, title: h.title, detail, reason: reason ?? "", state: "approved" });
    } else held.push({ kind: "howto", key: h.topic, title: h.title, detail, reason: reason ?? "kept by Ronchi", state: d === false ? "kept" : "held" });
  }
  const okNoteIds = new Set(okNotes.map((n) => n.id));
  const okAlarms = alarms.filter((a) => !names(a.text));
  const pages = new Set<number>();
  for (const h of okHowtos) for (let p = h.page_from; p <= h.page_to; p++) pages.add(p);
  return { alarms, notes, howtos, okAlarms, okNotes, okNoteIds, okHowtos, held, pages: [...pages].sort((a, b) => a - b), lang: source?.lang ?? null };
}

/** What is loaded for a machine, what customers would get, what is held, and what is published now. */
customerContent.get("/:serial", async (c) => {
  requirePerm(c, "customers.manage");
  const serial = serialOf(c.req.param("serial"));
  const s = await sortContent(c.env.DB, serial);
  const live = await partsCall<{ machines: { serial: string; alarms: number; howtos: number; published_at: string }[] }>(c.env, "/content");
  const pub = live.machines.find((m) => m.serial.toUpperCase() === serial) ?? null;
  return c.json({
    serial,
    loaded: { alarms: s.alarms.length, help: s.notes.length, howtos: s.howtos.length },
    ready: { alarms: s.okAlarms.length, help: s.okNotes.length, howtos: s.okHowtos.length, pages: s.pages.length },
    held: s.held,
    published: pub ? { alarms: pub.alarms, howtos: pub.howtos, at: pub.published_at } : null,
  });
});

/** Approve one held entry for customers, or keep it Ronchi only. Covers the same page on every machine. */
customerContent.post("/decide", async (c) => {
  const u = requirePerm(c, "kb.publish");
  const b = await body(c);
  const kind = b.kind === "note" || b.kind === "howto" ? b.kind : fail(400, "Choose an entry.");
  const key = typeof b.key === "string" && b.key.length >= 1 && b.key.length <= 200 ? b.key : fail(400, "Choose an entry.");
  if (typeof b.ok !== "boolean") fail(400, "Say whether customers may see it.");
  const exists = kind === "note"
    ? await c.env.DB.prepare("SELECT 1 AS x FROM alarm_notes WHERE id = ?").bind(key).first()
    : await c.env.DB.prepare("SELECT 1 AS x FROM machine_howtos WHERE topic = ? LIMIT 1").bind(key).first();
  if (!exists) fail(404, "No such entry.");
  await c.env.DB.prepare("INSERT INTO customer_decisions (kind, key, ok, user_id, at) VALUES (?,?,?,?,?) ON CONFLICT (kind, key) DO UPDATE SET ok = excluded.ok, user_id = excluded.user_id, at = excluded.at")
    .bind(kind, key, b.ok ? 1 : 0, u.id, now()).run();
  await audit(c.env.DB, { userId: u.id, action: b.ok ? "customer.content.approve" : "customer.content.keep", targetType: kind, targetId: key, ip: c.get("ip") });
  return c.json({ ok: true });
});

/** Publish a machine's alarm help and how-tos to the customer site. Returns the pages to copy next. */
customerContent.post("/:serial/publish", async (c) => {
  const u = requirePerm(c, "catalog.publish");
  const serial = serialOf(c.req.param("serial"));
  const s = await sortContent(c.env.DB, serial);
  if (!s.okAlarms.length && !s.okHowtos.length) fail(400, "Nothing is loaded for this machine that customers may see.");
  const res = await partsCall<{ alarms: number; notes: number; howtos: number; pages: number[] }>(c.env, "/content/publish", {
    body: {
      by: u.id, serial, lang: s.lang,
      notes: s.okNotes,
      alarms: s.okAlarms.map((a) => [a.code, a.text, a.note_id && s.okNoteIds.has(a.note_id) ? a.note_id : null]),
      howtos: s.okHowtos.map((h) => ({ id: h.id, title: h.title, area: h.area, skills: h.skills, from: h.page_from, to: h.page_to })),
    },
  });
  await audit(c.env.DB, { userId: u.id, action: "customer.content.publish", targetType: "machine_serial", targetId: serial, detail: { alarms: res.alarms, help: res.notes, howtos: res.howtos, held: s.held.filter((h) => h.state !== "approved").length }, ip: c.get("ip") });
  return c.json({ ok: true, alarms: res.alarms, help: res.notes, howtos: res.howtos, pages: res.pages });
});

/** Copy page pictures to the customer site, a few per call. The app calls this until the list is done. */
customerContent.post("/:serial/pages", async (c) => {
  requirePerm(c, "catalog.publish");
  const serial = serialOf(c.req.param("serial"));
  const b = await body(c);
  const pages = Array.isArray(b.pages) ? (b.pages as unknown[]).filter((p): p is number => Number.isInteger(p) && (p as number) > 0 && (p as number) <= 2000).slice(0, 8) : [];
  let copied = 0;
  const missing: number[] = [];
  for (const p of pages) {
    const obj = await c.env.FILES.get(howtoPageKey(serial, p));
    if (!obj) { missing.push(p); continue; }
    await partsCall(c.env, `/files/howto/${serial}/${p}`, { method: "PUT", raw: await obj.arrayBuffer(), type: "image/jpeg" });
    copied++;
  }
  return c.json({ ok: true, copied, missing });
});

/** Take a machine's alarm help and training off the customer site. */
customerContent.delete("/:serial", async (c) => {
  const u = requirePerm(c, "catalog.publish");
  const serial = serialOf(c.req.param("serial"));
  await partsCall(c.env, `/content/${serial}`, { method: "DELETE" });
  await audit(c.env.DB, { userId: u.id, action: "customer.content.unpublish", targetType: "machine_serial", targetId: serial, ip: c.get("ip") });
  return c.json({ ok: true });
});
