// A person's own notices: the unread ones (and the last few read) for Home, and marking them read.
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { now } from "../lib/db";
import { body, requireUser } from "../lib/http";

export const notices = new Hono<AppEnv>();

const shape = (r: { id: string; at: string; kind: string; detail: string; link: string; read_at: string | null }) => {
  let detail: Record<string, unknown> = {};
  try { detail = JSON.parse(r.detail); } catch { /* shows as a plain line */ }
  return { id: r.id, at: r.at, kind: r.kind, detail, link: r.link, read: !!r.read_at };
};

notices.get("/", async (c) => {
  const u = requireUser(c);
  const { results } = await c.env.DB.prepare(
    "SELECT id, at, kind, detail, link, read_at FROM notices WHERE user_id = ? AND (read_at IS NULL OR at > ?) ORDER BY read_at IS NOT NULL, at DESC LIMIT 30",
  ).bind(u.id, new Date(Date.now() - 7 * 86_400_000).toISOString()).all<Parameters<typeof shape>[0]>();
  return c.json({ notices: results.map(shape), unread: results.filter((r) => !r.read_at).length });
});

/** New ones since a moment, for the pop-up. Never more than the last 10 minutes. */
notices.get("/new", async (c) => {
  const u = requireUser(c);
  const since = c.req.query("since") ?? "";
  const floor = new Date(Date.now() - 10 * 60000).toISOString();
  const from = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(since) && since > floor ? since : floor;
  const [fresh, unread] = await Promise.all([
    c.env.DB.prepare("SELECT id, at, kind, detail, link, read_at FROM notices WHERE user_id = ? AND read_at IS NULL AND at > ? ORDER BY at DESC LIMIT 3").bind(u.id, from).all<Parameters<typeof shape>[0]>(),
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM notices WHERE user_id = ? AND read_at IS NULL").bind(u.id).first<{ n: number }>(),
  ]);
  return c.json({ now: now(), notices: fresh.results.map(shape), unread: unread?.n ?? 0 });
});

/** Mark one read (id) or all of them (no id). Only ever the person's own. */
notices.post("/read", async (c) => {
  const u = requireUser(c);
  const b = await body(c);
  const t = now();
  if (typeof b.id === "string") await c.env.DB.prepare("UPDATE notices SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL").bind(t, b.id, u.id).run();
  else await c.env.DB.prepare("UPDATE notices SET read_at = ? WHERE user_id = ? AND read_at IS NULL").bind(t, u.id).run();
  return c.json({ ok: true });
});
