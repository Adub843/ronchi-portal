// Ronchi Connect, the portal side (Aaron, 2026-11-30). The meeting point itself is the Durable
// Object in connect/hub.ts; this file is how a signed-in person gets to it and reads the records.
//
//   POST /api/connect/ticket   a one-minute, one-use pass for the live connection
//   GET  /api/connect/history  past sessions (who, when, which computer, notes, chat)
//
// The live connection is a WebSocket at /connect/tech?ticket=... (staff) and /connect/host
// (the customer program). Both are handed to the hub before the rest of the portal sees them.
import { Hono } from "hono";
import type { AppEnv, Env } from "../env";
import { audit } from "../lib/db";
import { fail, requirePerm } from "../lib/http";

export const connect = new Hono<AppEnv>();

const hub = (env: Env) => {
  if (!env.CONNECT) fail(503, "Ronchi Connect is not set up on this server.");
  return env.CONNECT.get(env.CONNECT.idFromName("main"));
};

connect.post("/ticket", async (c) => {
  const u = requirePerm(c, "connect.use");
  const res = await hub(c.env).fetch("https://hub/ticket", { method: "POST", body: JSON.stringify({ id: u.id, name: u.name }) });
  const { ticket } = (await res.json()) as { ticket: string };
  await audit(c.env.DB, { userId: u.id, action: "connect.open", targetType: "connect", ip: c.get("ip") });
  return c.json({ ticket });
});

connect.get("/history", async (c) => {
  requirePerm(c, "connect.use");
  const machine = (c.req.query("machine") ?? "").trim().toUpperCase().slice(0, 40);
  const rows = (await c.env.DB.prepare(
    `SELECT id, started_at, ended_at, end_reason, device_name, os, app_version, machine, people, allowed, notes, chat
       FROM connect_sessions ${machine ? "WHERE machine = ?" : ""} ORDER BY started_at DESC LIMIT 200`,
  ).bind(...(machine ? [machine] : [])).all<Record<string, string>>()).results;
  return c.json({ sessions: rows.map((r) => ({ ...r, people: JSON.parse(r.people!), allowed: JSON.parse(r.allowed!), chat: JSON.parse(r.chat!) })) });
});

/** The live connections go straight to the hub. Returns null for every other request. */
export function connectSocket(req: Request, env: Env): Promise<Response> | null {
  const { pathname, search } = new URL(req.url);
  if (pathname !== "/connect/tech" && pathname !== "/connect/host") return null;
  if (!env.CONNECT) return Promise.resolve(new Response("Ronchi Connect is not set up on this server.", { status: 503 }));
  if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return Promise.resolve(new Response("Expected a WebSocket.", { status: 426 }));
  // A browser page on another site must not open the staff door, even with a ticket.
  const origin = req.headers.get("origin");
  if (pathname === "/connect/tech" && origin !== env.ORIGIN) return Promise.resolve(new Response("Request blocked.", { status: 403 }));
  const headers = new Headers({ upgrade: "websocket", "cf-connecting-ip": req.headers.get("cf-connecting-ip") ?? "unknown" });
  return env.CONNECT.get(env.CONNECT.idFromName("main")).fetch(`https://hub${pathname.slice("/connect".length)}${search}`, { headers });
}
