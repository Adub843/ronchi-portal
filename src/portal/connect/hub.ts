// Ronchi Connect: the meeting point for remote support sessions (Aaron, 2026-11-30: "the whole
// point of this is for a tech to be able to connect to a customers machine and control their pc").
//
// This is the server from Aaron's Ronchi Connect v0.1 (server/src/hub.js and sessions.js), moved
// onto Cloudflare as one Durable Object. It speaks the same messages (docs in that repository:
// docs/PROTOCOL.md), so the customer program's support code, Allow prompt and banner work as built.
//
// Two kinds of connection:
//   host  a customer computer waiting for help. No account. It gets a random 9-digit code.
//   tech  a signed-in field service engineer, let in with a one-minute ticket from the portal.
//         It gets a 9-digit code of its own.
//
// The code works both ways (Aaron, 2026-12-14: "the code should be generated both ways so we can
// exchange"): the engineer types the customer's code, or the customer types the engineer's code.
// Either way the customer gets the same Allow prompt, and nothing is shared before they press it.
//
// Only small control messages pass through here: "this person wants to connect", "the customer
// said yes", chat, and the handshake that lets the two computers find each other. Screen, mouse,
// keyboard and files travel between the two computers (WebRTC, encrypted end to end), never here.
//
// The sockets hibernate: a customer program that sits open and waits costs nothing, so everything
// that must outlive a pause is kept on the socket (its attachment) or in this object's storage.
import { DurableObject } from "cloudflare:workers";
import type { Env } from "../env";
import { sessionIce, STUN } from "./relay";

const CONSENT_SECONDS = 60;
const TICKET_SECONDS = 60;
const MAX_MESSAGE = 256 * 1024;
const MAX_CHAT = 4000;
const MAX_NOTES = 20000;
const MAX_CHAT_LINES = 500;
const MAX_HOSTS = 300;         // customer programs waiting at once
const MAX_HOSTS_PER_IP = 6;
const WRONG_CODES = 8;         // wrong codes one person may type...
const WRONG_WINDOW = 10 * 60;  // ...in ten minutes

type Person = { id: string; name: string };
type Device = { deviceName: string; os: string; appVersion: string };
type Att = { id: string; role: "host" | "tech" | null; ip: string; user?: Person; device?: Device; code?: string; sessionId?: string | null };
type Perms = { control: boolean; files: boolean };
type Session = {
  id: string; hostId: string; device: Device; hostIp: string;
  techs: Record<string, { user: Person; joinedAt: string }>;
  pending: Record<string, { user: Person; until: number }>;
  permissions: Perms; startedAt: string | null; notes: string; machine: string;
  chat: { from: { role: string; name: string; id?: string }; text: string; at: string }[];
  log: { userId: string; name: string; joinedAt: string; leftAt: string | null }[];
};

class Problem extends Error {
  constructor(public code: string, message: string) { super(message); }
}
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const iso = () => new Date().toISOString();

export class ConnectHub extends DurableObject<Env> {
  private sessions: Map<string, Session> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Keep-alives are answered without waking this object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  // ------------------------------------------------------------------ doors

  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    // The portal asks for a ticket for a signed-in person (routes/connect.ts).
    if (url.pathname === "/ticket" && req.method === "POST") {
      const user = (await req.json()) as Person;
      const ticket = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
      await this.ctx.storage.put(`t:${ticket}`, { user, exp: Date.now() + TICKET_SECONDS * 1000 });
      return Response.json({ ticket });
    }
    if (url.pathname === "/waiting") return Response.json({ hosts: this.sockets("host").length, sessions: (await this.all()).size });
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket.", { status: 426 });

    const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
    const att: Att = { id: crypto.randomUUID(), role: null, ip };
    if (url.pathname === "/tech") {
      const key = `t:${url.searchParams.get("ticket") ?? ""}`;
      const found = await this.ctx.storage.get<{ user: Person; exp: number }>(key);
      await this.ctx.storage.delete(key); // a ticket works once
      if (!found || found.exp < Date.now()) return new Response("Sign in to the portal again.", { status: 401 });
      att.role = "tech";
      att.user = found.user;
    } else if (url.pathname === "/host") {
      const hosts = this.sockets("host");
      if (hosts.length >= MAX_HOSTS || hosts.filter((w) => this.att(w).ip === ip).length >= MAX_HOSTS_PER_IP) {
        return new Response("Too many connections. Try again in a minute.", { status: 429 });
      }
    } else {
      return new Response("Not found.", { status: 404 });
    }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [url.pathname === "/tech" ? "tech" : "host"]);
    pair[1].serializeAttachment(att);
    if (att.role === "tech") {
      att.code = this.freeCode();
      pair[1].serializeAttachment(att);
      this.send(pair[1], "hello", { peerId: att.id, user: att.user, iceServers: STUN, code: att.code });
    }
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (typeof data !== "string" || data.length > MAX_MESSAGE) return;
    let msg: Record<string, unknown>;
    try { msg = JSON.parse(data); } catch { return this.send(ws, "reply", { ok: false, error: { code: "bad_json", message: "Message was not valid JSON." } }); }
    const reqId = msg.reqId;
    const reply = (body: object) => { if (reqId !== undefined) this.send(ws, "reply", { reqId, ...body }); };
    try {
      const result = await this.handle(ws, String(msg.type), msg);
      reply({ ok: true, ...(result ?? {}) });
    } catch (err) {
      if (!(err instanceof Problem)) console.error("Ronchi Connect handler failed", msg.type, err);
      reply({ ok: false, error: err instanceof Problem ? { code: err.code, message: err.message } : { code: "server_error", message: "Something went wrong on the server." } });
    }
  }

  override async webSocketClose(ws: WebSocket) { await this.gone(ws); }
  override async webSocketError(ws: WebSocket) { await this.gone(ws); }

  /** The consent prompt timed out. */
  override async alarm() {
    const now = Date.now();
    for (const s of [...(await this.all()).values()]) {
      for (const [peerId, p] of Object.entries(s.pending)) if (p.until <= now) await this.deny(s, peerId, "timeout");
    }
    await this.setAlarm();
  }

  // ------------------------------------------------------------------ messages

  private async handle(ws: WebSocket, type: string, msg: Record<string, unknown>): Promise<object | void> {
    const me = this.att(ws);
    const host = () => { if (me.role !== "host") throw new Problem("not_allowed", "You are not allowed to do that."); };
    const tech = () => { if (me.role !== "tech") throw new Problem("not_allowed", "You are not allowed to do that."); };
    switch (type) {
      case "ping": return {};
      case "host.register": {
        if (me.role === "tech") throw new Problem("not_allowed", "A staff connection cannot register as a customer computer.");
        if (me.sessionId) throw new Problem("in_session", "The code cannot change during a session.");
        me.role = "host";
        me.device = { deviceName: text(msg.deviceName, 80) || "Customer computer", os: text(msg.os, 40), appVersion: text(msg.appVersion, 20) };
        return this.newCode(ws, me);
      }
      case "host.newCode": host(); if (me.sessionId) throw new Problem("in_session", "The code cannot change during a session."); return this.newCode(ws, me);
      case "host.connect": host(); return this.requestByHost(ws, me, msg);
      case "tech.newCode": tech(); if (me.sessionId) throw new Problem("in_session", "The code cannot change during a session."); return this.newTechCode(ws, me);
      case "session.connect": tech(); return this.request(ws, me, msg);
      case "session.cancel": tech(); return this.cancel(me);
      case "session.consent": host(); return this.consent(ws, me, msg);
      case "session.permissions": host(); return this.setPermissions(me, msg);
      case "session.leave": tech(); return this.leave(me, "left");
      case "session.end": return this.endBy(me);
      case "session.chat": return this.chat(me, msg);
      case "session.notes": tech(); return this.notes(me, msg);
      case "session.machine": tech(); return this.machine(me, msg);
      case "signal": return this.signal(me, msg);
      default: throw new Problem("unknown_type", `Unknown message type "${type}".`);
    }
  }

  /** Give a customer computer a fresh random code. The old one stops working at once. */
  private newCode(ws: WebSocket, me: Att) {
    me.code = this.freeCode();
    ws.serializeAttachment(me);
    const result = { code: me.code, iceServers: STUN };
    this.send(ws, "host.code", result);
    return result;
  }

  /** Give an engineer a fresh code to read to the customer. The old one stops working at once. */
  private newTechCode(ws: WebSocket, me: Att) {
    me.code = this.freeCode();
    ws.serializeAttachment(me);
    this.send(ws, "tech.code", { code: me.code });
    return { code: me.code };
  }

  /** A code no customer computer and no engineer holds right now, so a code names one side only. */
  private freeCode(): string {
    const taken = new Set(this.ctx.getWebSockets().map((w) => this.att(w).code));
    let code: string;
    do { code = randomCode(); } while (taken.has(code));
    return code;
  }

  /** Count a wrong code against whoever typed it, and refuse once they have typed too many. */
  private async wrongCodes(key: string) {
    const fails = (await this.ctx.storage.get<{ n: number; until: number }>(key)) ?? { n: 0, until: 0 };
    if (fails.until > Date.now() && fails.n >= WRONG_CODES) throw new Problem("rate_limited", "Too many wrong codes. Wait a few minutes and try again.");
    return () => this.ctx.storage.put(key, fails.until > Date.now() ? { n: fails.n + 1, until: fails.until } : { n: 1, until: Date.now() + WRONG_WINDOW * 1000 });
  }

  /** The engineer typed the customer's code. */
  private async request(ws: WebSocket, me: Att, msg: Record<string, unknown>) {
    const wrong = await this.wrongCodes(`f:${me.user!.id}`);
    const code = String(msg.code ?? "").replace(/\D/g, "");
    const hostWs = code.length === 9 ? this.sockets("host").find((w) => this.att(w).code === code) : undefined;
    if (!hostWs) {
      await wrong();
      throw new Problem("bad_code", "No computer is waiting with that code. Check the code with the customer.");
    }
    if (me.sessionId) throw new Problem("in_session", "You are already in a session. End it before starting another.");
    const s = await this.ask(hostWs, ws, me);
    return { sessionId: s.id, host: s.device };
  }

  /** The customer typed the engineer's code. The customer still gets the Allow prompt. */
  private async requestByHost(hostWs: WebSocket, me: Att, msg: Record<string, unknown>) {
    const wrong = await this.wrongCodes(`f:ip:${me.ip}`);
    const code = String(msg.code ?? "").replace(/\D/g, "");
    const techWs = code.length === 9 ? this.sockets("tech").find((w) => this.att(w).code === code) : undefined;
    if (!techWs) {
      await wrong();
      throw new Problem("bad_code", "Nobody at Ronchi is waiting with that code. Check the code with your field service engineer.");
    }
    const techAtt = this.att(techWs);
    if (techAtt.sessionId) throw new Problem("busy", "That field service engineer is in another session. Ask them for a new code when they are free.");
    const s = await this.ask(hostWs, techWs, techAtt);
    // The engineer's page shows who it is waiting for, as if they had typed the code themselves.
    this.send(techWs, "session.asked", { sessionId: s.id, host: s.device });
    return { sessionId: s.id, peer: { name: techAtt.user!.name } };
  }

  /** Put the engineer in front of the customer: the customer's program shows the Allow prompt. */
  private async ask(hostWs: WebSocket, ws: WebSocket, me: Att): Promise<Session> {
    const hostAtt = this.att(hostWs);
    const all = await this.all();
    let s = hostAtt.sessionId ? all.get(hostAtt.sessionId) : undefined;
    if (!s) {
      s = { id: crypto.randomUUID(), hostId: hostAtt.id, device: hostAtt.device!, hostIp: hostAtt.ip, techs: {}, pending: {}, permissions: { control: false, files: false }, startedAt: null, notes: "", machine: "", chat: [], log: [] };
      all.set(s.id, s);
      hostAtt.sessionId = s.id;
      hostWs.serializeAttachment(hostAtt);
    }
    me.sessionId = s.id;
    ws.serializeAttachment(me);
    s.pending[me.id] = { user: me.user!, until: Date.now() + CONSENT_SECONDS * 1000 };
    await this.save(s);
    await this.setAlarm();
    this.send(hostWs, "session.request", { sessionId: s.id, peer: this.peer(me), timeoutSeconds: CONSENT_SECONDS });
    return s;
  }

  private async cancel(me: Att) {
    const s = await this.session(me.sessionId);
    if (s?.pending[me.id]) await this.deny(s, me.id, "cancelled");
  }

  /** The customer answered the Allow prompt. */
  private async consent(hostWs: WebSocket, me: Att, msg: Record<string, unknown>) {
    // Fetched first: other messages can arrive while it waits, so everything below reads the state after it.
    const asked = (await this.session(me.sessionId))?.pending[String(msg.peerId ?? "")];
    const iceServers = msg.accept && asked ? await sessionIce(this.env) : STUN;
    me = this.att(hostWs);
    const s = await this.session(me.sessionId);
    const peerId = String(msg.peerId ?? "");
    const waiting = s?.pending[peerId];
    if (!s || !waiting) throw new Problem("no_request", "That request is no longer waiting.");
    if (!msg.accept) return this.deny(s, peerId, "declined");
    delete s.pending[peerId];
    const techWs = this.byId(peerId);
    if (!techWs) { await this.endIfEmpty(s, "no_technician"); throw new Problem("no_request", "That person is no longer connected."); }
    const now = iso();
    if (!s.startedAt) { s.startedAt = now; s.permissions = cleanPerms(msg.permissions); }
    const others = Object.entries(s.techs).map(([id, t]) => ({ peerId: id, ...t.user }));
    s.techs[peerId] = { user: waiting.user, joinedAt: now };
    s.log.push({ userId: waiting.user.id, name: waiting.user.name, joinedAt: now, leftAt: null });
    await this.save(s);
    const peer = { peerId, ...waiting.user };
    this.send(techWs, "session.started", { sessionId: s.id, host: s.device, permissions: s.permissions, peers: others, notes: s.notes, chat: s.chat, machine: s.machine, iceServers });
    // The customer's computer starts the direct link when it sees this.
    this.send(hostWs, "session.techJoined", { sessionId: s.id, peer, iceServers });
    for (const id of Object.keys(s.techs)) if (id !== peerId) this.sendTo(id, "session.peerJoined", { sessionId: s.id, peer });
  }

  private async deny(s: Session, peerId: string, reason: string) {
    if (!s.pending[peerId]) return;
    delete s.pending[peerId];
    await this.save(s);
    const w = this.byId(peerId);
    if (w) { const a = this.att(w); a.sessionId = null; w.serializeAttachment(a); this.send(w, "session.denied", { sessionId: s.id, reason }); this.newTechCode(w, a); }
    this.sendTo(s.hostId, "session.requestClosed", { sessionId: s.id, peerId, reason });
    await this.endIfEmpty(s, "no_technician");
  }

  private async member(me: Att): Promise<Session> {
    const s = await this.session(me.sessionId);
    if (!s || !(s.hostId === me.id || s.techs[me.id])) throw new Problem("no_session", "You are not in a session.");
    return s;
  }

  /** The customer changes what is allowed, for example switches to view only. */
  private async setPermissions(me: Att, msg: Record<string, unknown>) {
    const s = await this.member(me);
    s.permissions = cleanPerms(msg.permissions);
    await this.save(s);
    for (const id of Object.keys(s.techs)) this.sendTo(id, "session.permissions", { sessionId: s.id, permissions: s.permissions });
    return { permissions: s.permissions };
  }

  /** Pass the connection handshake between the customer's computer and one engineer. */
  private async signal(me: Att, msg: Record<string, unknown>) {
    const s = await this.member(me);
    if (me.id === s.hostId) {
      const to = String(msg.to ?? "");
      if (!s.techs[to]) throw new Problem("not_found", "That person is not in the session.");
      this.sendTo(to, "signal", { sessionId: s.id, from: "host", data: msg.data });
    } else {
      this.sendTo(s.hostId, "signal", { sessionId: s.id, from: me.id, data: msg.data });
    }
  }

  private async chat(me: Att, msg: Record<string, unknown>) {
    const s = await this.member(me);
    const body = text(msg.text, MAX_CHAT);
    if (!body || s.chat.length >= MAX_CHAT_LINES) return;
    const entry = { from: me.id === s.hostId ? { role: "customer", name: "Customer" } : { role: "tech", name: me.user!.name, id: me.user!.id }, text: body, at: iso() };
    s.chat.push(entry);
    await this.save(s);
    for (const id of [s.hostId, ...Object.keys(s.techs)]) this.sendTo(id, "session.chat", { sessionId: s.id, message: entry });
  }

  /** Notes only Ronchi sees. Saved with the session record. */
  private async notes(me: Att, msg: Record<string, unknown>) {
    const s = await this.member(me);
    s.notes = String(msg.text ?? "").slice(0, MAX_NOTES);
    await this.save(s);
    for (const id of Object.keys(s.techs)) if (id !== me.id) this.sendTo(id, "session.notes", { sessionId: s.id, text: s.notes, by: me.user!.name });
  }

  /** Which machine this session is about, so the record shows on that machine's page. */
  private async machine(me: Att, msg: Record<string, unknown>) {
    const s = await this.member(me);
    s.machine = text(msg.serial, 40).toUpperCase();
    await this.save(s);
  }

  // ------------------------------------------------------------------ leaving

  private async leave(me: Att, reason: string) {
    const s = await this.session(me.sessionId);
    if (!s) return;
    if (s.pending[me.id]) return this.deny(s, me.id, "cancelled");
    if (!s.techs[me.id]) return;
    delete s.techs[me.id];
    const entry = s.log.find((t) => t.userId === me.user!.id && !t.leftAt);
    if (entry) entry.leftAt = iso();
    await this.save(s);
    const w = this.byId(me.id);
    if (w) { me.sessionId = null; w.serializeAttachment(me); this.newTechCode(w, me); }
    const event = { sessionId: s.id, peerId: me.id, name: me.user!.name, reason };
    this.sendTo(s.hostId, "session.techLeft", event);
    for (const id of Object.keys(s.techs)) this.sendTo(id, "session.peerLeft", event);
    await this.endIfEmpty(s, "technician_left");
  }

  private async endBy(me: Att) {
    const s = await this.session(me.sessionId);
    if (!s) return;
    if (me.id === s.hostId) await this.end(s, "customer_ended");
    else await this.leave(me, "left");
  }

  private async gone(ws: WebSocket) {
    const me = this.att(ws);
    const s = await this.session(me.sessionId);
    if (!s) return;
    if (me.id === s.hostId) await this.end(s, "customer_disconnected", true);
    else await this.leave(me, "disconnected");
  }

  private async endIfEmpty(s: Session, reason: string) {
    if (!Object.keys(s.techs).length && !Object.keys(s.pending).length) await this.end(s, reason);
  }

  private async end(s: Session, reason: string, hostGone = false) {
    const all = await this.all();
    if (!all.has(s.id)) return;
    all.delete(s.id);
    await this.ctx.storage.delete(`s:${s.id}`);
    const endedAt = iso();
    const free = (id: string, type: string) => {
      const w = this.byId(id);
      if (!w) return;
      const a = this.att(w); a.sessionId = null; w.serializeAttachment(a);
      this.send(w, type, { sessionId: s.id, reason: type === "session.denied" ? "ended" : reason });
      if (a.role === "tech") this.newTechCode(w, a);
    };
    for (const id of Object.keys(s.pending)) free(id, "session.denied");
    for (const id of Object.keys(s.techs)) free(id, "session.ended");
    if (!hostGone) free(s.hostId, "session.ended");
    // Only sessions the customer allowed get a record.
    if (s.startedAt) {
      for (const t of s.log) t.leftAt ??= endedAt;
      await this.env.DB.prepare(
        "INSERT OR IGNORE INTO connect_sessions (id, started_at, ended_at, end_reason, device_name, os, app_version, host_ip, machine, people, allowed, notes, chat) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      ).bind(s.id, s.startedAt, endedAt, reason, s.device.deviceName, s.device.os, s.device.appVersion, s.hostIp, s.machine, JSON.stringify(s.log), JSON.stringify(s.permissions), s.notes, JSON.stringify(s.chat)).run();
    }
    // A used code never works again.
    const hostWs = hostGone ? undefined : this.byId(s.hostId);
    if (hostWs) this.newCode(hostWs, this.att(hostWs));
  }

  // ------------------------------------------------------------------ helpers

  private att(ws: WebSocket): Att { return ws.deserializeAttachment() as Att; }
  private sockets(tag: "host" | "tech") { return this.ctx.getWebSockets(tag); }
  private byId(id: string) { return this.ctx.getWebSockets().find((w) => this.att(w).id === id); }
  private peer(a: Att) { return { peerId: a.id, ...a.user! }; }
  private send(ws: WebSocket, type: string, payload: object = {}) {
    try { ws.send(JSON.stringify({ type, ...payload })); } catch { /* the socket just closed */ }
  }
  private sendTo(id: string, type: string, payload: object) { const w = this.byId(id); if (w) this.send(w, type, payload); }

  private async all(): Promise<Map<string, Session>> {
    this.sessions ??= new Map([...(await this.ctx.storage.list<Session>({ prefix: "s:" })).values()].map((s) => [s.id, s]));
    return this.sessions;
  }
  private async session(id: string | null | undefined) { return id ? (await this.all()).get(id) ?? null : null; }
  private async save(s: Session) { await this.ctx.storage.put(`s:${s.id}`, s); }
  private async setAlarm() {
    const times = [...(await this.all()).values()].flatMap((s) => Object.values(s.pending).map((p) => p.until));
    if (times.length) await this.ctx.storage.setAlarm(Math.min(...times) + 50);
  }
}

/** Nine random digits, every code equally likely (numbers past the last full block are drawn again). */
function randomCode(): string {
  const LIMIT = 4_000_000_000; // 4 x 10^9, the largest multiple of 10^9 a 32-bit number can reach
  let n: number;
  do { n = crypto.getRandomValues(new Uint32Array(1))[0]!; } while (n >= LIMIT);
  return String(n % 1_000_000_000).padStart(9, "0");
}

function cleanPerms(input: unknown): Perms {
  const p = (input ?? {}) as Record<string, unknown>;
  return { control: Boolean(p.control), files: Boolean(p.files) };
}
