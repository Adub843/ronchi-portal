// Ronchi Connect (Aaron, 2026-11-30): a field service engineer connects to a customer's computer
// with the customer's 9-digit code, and only after the customer presses Allow.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../../src/portal/index";
import { sessionIce, STUN } from "../../src/portal/connect/relay";
import { person } from "./helpers";

type Msg = Record<string, any>;
class Sock {
  got: Msg[] = [];
  private waiters: (() => void)[] = [];
  private n = 1;
  constructor(public ws: WebSocket) {
    ws.accept();
    ws.addEventListener("message", (e) => { this.got.push(JSON.parse(e.data as string)); this.waiters.splice(0).forEach((w) => w()); });
  }
  async next(type: string, match: (m: Msg) => boolean = () => true): Promise<Msg> {
    for (let i = 0; i < 200; i++) {
      const at = this.got.findIndex((m) => m.type === type && match(m));
      if (at >= 0) return this.got.splice(at, 1)[0]!;
      await new Promise<void>((r) => { this.waiters.push(r); setTimeout(r, 25); });
    }
    throw new Error(`No "${type}" arrived. Got: ${JSON.stringify(this.got)}`);
  }
  async ask(type: string, payload: Msg = {}): Promise<Msg> {
    const reqId = this.n++;
    this.ws.send(JSON.stringify({ type, reqId, ...payload }));
    return this.next("reply", (m) => m.reqId === reqId);
  }
}

const open = async (path: string, headers: Record<string, string> = {}) =>
  app.request(`${env.ORIGIN}${path}`, { headers: { upgrade: "websocket", "cf-connecting-ip": "10.7.7.7", ...headers } }, env);

async function host(name = "Line 3 HMI") {
  const res = await open("/connect/host");
  expect(res.status).toBe(101);
  const s = new Sock(res.webSocket!);
  const reg = await s.ask("host.register", { deviceName: name, os: "Windows 11", appVersion: "0.2.0" });
  await s.next("host.code");
  return { s, code: reg.code as string };
}
async function staff(role: Parameters<typeof person>[0] = "tech") {
  const p = await person(role);
  const t = await p.json("/api/connect/ticket", { body: {} });
  expect(t.status).toBe(200);
  const res = await open(`/connect/tech?ticket=${t.data.ticket}`, { origin: env.ORIGIN });
  expect(res.status).toBe(101);
  const s = new Sock(res.webSocket!);
  const hello = await s.next("hello");
  return { p, s, peerId: hello.peerId as string, ticket: t.data.ticket as string, code: hello.code as string };
}

const RELAY = [{ urls: ["turns:turn.cloudflare.com:443?transport=tcp"], username: "u", credential: "c" }];
let relay: ReturnType<typeof vi.fn>;
beforeEach(() => {
  relay = vi.fn(async () => Response.json({ iceServers: RELAY }, { status: 201 }));
  vi.stubGlobal("fetch", relay);
});
afterEach(() => vi.unstubAllGlobals());

describe("Ronchi Connect relay", () => {
  it("gives both computers a relay pass, and only after the customer presses Allow", async () => {
    const h = await host("Strict network PC");
    const t = await staff();
    await t.s.ask("session.connect", { code: h.code });
    await h.s.next("session.request");
    expect(relay).not.toHaveBeenCalled();
    await h.s.ask("session.consent", { peerId: "someone-else", accept: true });
    expect(relay).not.toHaveBeenCalled();
    await h.s.ask("session.consent", { peerId: t.peerId, accept: true, permissions: { control: true, files: true } });
    expect((await t.s.next("session.started")).iceServers).toEqual(RELAY);
    expect((await h.s.next("session.techJoined")).iceServers).toEqual(RELAY);
    expect(relay).toHaveBeenCalledTimes(1);
    h.s.ws.close(1000, "done"); // one address may only have a few computers waiting
  });

  it("makes no pass when the customer says no", async () => {
    const h = await host("No thanks PC");
    const t = await staff();
    await t.s.ask("session.connect", { code: h.code });
    await h.s.next("session.request");
    await h.s.ask("session.consent", { peerId: t.peerId, accept: false });
    expect(relay).not.toHaveBeenCalled();
    h.s.ws.close(1000, "done");
  });

  it("still tries a direct link when the relay is off or not answering", async () => {
    expect(await sessionIce({})).toEqual(STUN);
    expect(relay).not.toHaveBeenCalled();
    relay.mockResolvedValueOnce(new Response("no", { status: 500 }));
    expect(await sessionIce({ TURN_KEY_ID: "k", TURN_KEY_API_TOKEN: "t" })).toEqual(STUN);
  });
});

describe("Ronchi Connect", () => {
  it("lets only signed-in people with the permission through the staff door", async () => {
    expect((await open("/connect/tech?ticket=nope", { origin: env.ORIGIN })).status).toBe(401);
    const billing = await person("billing");
    expect((await billing.json("/api/connect/ticket", { body: {} })).status).toBe(403);
    expect((await billing.fetch("/api/connect/history")).status).toBe(403);
    const { ticket } = await staff();
    // A ticket works once, and never from another site.
    expect((await open(`/connect/tech?ticket=${ticket}`, { origin: env.ORIGIN })).status).toBe(401);
    const p = await person("service");
    const t = await p.json("/api/connect/ticket", { body: {} });
    expect((await open(`/connect/tech?ticket=${t.data.ticket}`, { origin: "https://evil.example" })).status).toBe(403);
  });

  it("gives the customer a 9-digit code and shares nothing until they press Allow", async () => {
    const h = await host();
    expect(h.code).toMatch(/^\d{9}$/);
    const t = await staff();
    expect((await t.s.ask("session.connect", { code: "000000000" })).error.code).toBe("bad_code");
    // A customer computer can't use a code, and can't pass for staff.
    expect((await h.s.ask("session.connect", { code: h.code })).error.code).toBe("not_allowed");
    const asked = await t.s.ask("session.connect", { code: `${h.code.slice(0, 3)} ${h.code.slice(3, 6)} ${h.code.slice(6)}` });
    expect(asked).toMatchObject({ ok: true, host: { deviceName: "Line 3 HMI" } });
    const req = await h.s.next("session.request");
    expect(req.peer).toMatchObject({ peerId: t.peerId });
    // Before Allow: no handshake passes.
    expect((await t.s.ask("signal", { data: { sdp: "x" } })).error.code).toBe("no_session");
    await h.s.ask("session.consent", { peerId: t.peerId, accept: true, permissions: { control: true, files: false } });
    expect(await t.s.next("session.started")).toMatchObject({ permissions: { control: true, files: false }, host: { deviceName: "Line 3 HMI" } });
    expect((await h.s.next("session.techJoined")).peer.peerId).toBe(t.peerId);

    // The handshake and the chat pass both ways.
    await h.s.ask("signal", { to: t.peerId, data: { sdp: "offer" } });
    expect(await t.s.next("signal")).toMatchObject({ from: "host", data: { sdp: "offer" } });
    await t.s.ask("signal", { data: { sdp: "answer" } });
    expect(await h.s.next("signal")).toMatchObject({ from: t.peerId, data: { sdp: "answer" } });
    await t.s.ask("session.chat", { text: "I can see the screen." });
    expect((await h.s.next("session.chat")).message.text).toBe("I can see the screen.");
    await t.s.ask("session.notes", { text: "Reset the capper drive." });
    await t.s.ask("session.machine", { serial: "4071mb" });
    // The customer switches to view only.
    await h.s.ask("session.permissions", { permissions: { control: false } });
    expect((await t.s.next("session.permissions")).permissions).toEqual({ control: false, files: false });

    // The customer ends it: everyone is told, a record is kept, and the code is replaced.
    await h.s.ask("session.end");
    expect((await t.s.next("session.ended")).reason).toBe("customer_ended");
    const fresh = await h.s.next("host.code");
    expect(fresh.code).not.toBe(h.code);
    expect((await t.s.ask("session.connect", { code: h.code })).error.code).toBe("bad_code");
    const hist = await t.p.json("/api/connect/history?machine=4071MB");
    expect(hist.data.sessions).toHaveLength(1);
    expect(hist.data.sessions[0]).toMatchObject({ device_name: "Line 3 HMI", machine: "4071MB", end_reason: "customer_ended", notes: "Reset the capper drive.", allowed: { control: false, files: false } });
    expect(hist.data.sessions[0].chat[0].text).toBe("I can see the screen.");
    expect(hist.data.sessions[0].people[0].leftAt).toBeTruthy();
  });

  it("works the other way too: the customer types the engineer's code, and still has to press Allow", async () => {
    const h = await host("Capper HMI");
    const t = await staff();
    expect(t.code).toMatch(/^\d{9}$/);
    expect(t.code).not.toBe(h.code);
    // Only a customer computer may use an engineer's code, and a customer's own code is not one.
    expect((await t.s.ask("host.connect", { code: t.code })).error.code).toBe("not_allowed");
    expect((await h.s.ask("host.connect", { code: h.code })).error.code).toBe("bad_code");
    const asked = await h.s.ask("host.connect", { code: `${t.code.slice(0, 3)} ${t.code.slice(3, 6)} ${t.code.slice(6)}` });
    expect(asked.ok).toBe(true);
    expect(asked.peer.name).toBeTruthy();
    expect(await t.s.next("session.asked")).toMatchObject({ host: { deviceName: "Capper HMI" } });
    // The customer gets the same Allow prompt, and nothing passes before they answer it.
    const req = await h.s.next("session.request");
    expect(req.peer.peerId).toBe(t.peerId);
    expect((await t.s.ask("signal", { data: { sdp: "x" } })).error.code).toBe("no_session");
    await h.s.ask("session.consent", { peerId: t.peerId, accept: true, permissions: { control: false, files: false } });
    expect(await t.s.next("session.started")).toMatchObject({ host: { deviceName: "Capper HMI" }, permissions: { control: false, files: false } });
    // While in a session the engineer's code is not open to a second customer.
    const other = await host("Other PC");
    expect((await other.s.ask("host.connect", { code: t.code })).error.code).toBe("busy");
    // After the session both sides get a fresh code and the used ones stop working.
    await t.s.ask("session.leave");
    const fresh = await t.s.next("tech.code");
    expect(fresh.code).not.toBe(t.code);
    expect((await other.s.ask("host.connect", { code: t.code })).error.code).toBe("bad_code");
    // The engineer can ask for a new code at any time.
    const again = await t.s.ask("tech.newCode");
    expect(again.code).toMatch(/^\d{9}$/);
    expect(again.code).not.toBe(fresh.code);
  });

  it("keeps no record and connects nothing when the customer says no", async () => {
    const h = await host("Office PC");
    const t = await staff("service");
    await t.s.ask("session.connect", { code: h.code });
    await h.s.next("session.request");
    await h.s.ask("session.consent", { peerId: t.peerId, accept: false });
    expect((await t.s.next("session.denied")).reason).toBe("declined");
    expect((await t.s.ask("signal", { data: {} })).error.code).toBe("no_session");
    const hist = await t.p.json("/api/connect/history");
    expect(hist.data.sessions.filter((s: Msg) => s.device_name === "Office PC")).toHaveLength(0);
  });

  it("ends the session when the customer's program closes", async () => {
    const h = await host("Closing PC");
    const t = await staff();
    await t.s.ask("session.connect", { code: h.code });
    await h.s.next("session.request");
    await h.s.ask("session.consent", { peerId: t.peerId, accept: true, permissions: { control: true, files: true } });
    await t.s.next("session.started");
    h.s.ws.close(1000, "bye");
    expect((await t.s.next("session.ended")).reason).toBe("customer_disconnected");
  });
});
