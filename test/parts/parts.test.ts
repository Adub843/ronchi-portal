// The customer parts site. The most important tests here are the wall between companies:
// a customer only ever reaches the machines Ronchi America linked to their company.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { adminCall, Browser, company, customer, publish } from "./helpers";

describe("publish door (/admin)", () => {
  it("is invisible without the key, with a wrong key, and to a signed-in customer", async () => {
    expect((await adminCall("/companies", { key: null })).status).toBe(404);
    expect((await adminCall("/companies", { key: "x".repeat(40) })).status).toBe(404);
    expect((await adminCall("/companies", { key: env.TEST_ADMIN_KEY + "x" })).status).toBe(404);
    const co = await company(["1001AA"]);
    const c = await customer(co, "buyer");
    expect((await c.fetch("/admin/companies")).status).toBe(404);
    expect((await adminCall("/companies")).status).toBe(200);
  });

  it("logs refused calls", async () => {
    await adminCall("/quotes", { key: null });
    const row = await env.PARTS_DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'admin.refused'").first<{ n: number }>();
    expect(row!.n).toBeGreaterThan(0);
  });

  it("rejects bad machine numbers, sheet ids and part codes", async () => {
    expect((await adminCall("/publish", { body: { machine: { serial: "../x" }, sheets: [], parts: [] } })).status).toBe(400);
    expect((await adminCall("/publish", { body: { machine: { serial: "1002AA" }, sheets: [{ id: "<script>" }], parts: [] } })).status).toBe(400);
    expect((await adminCall("/publish", { body: { machine: { serial: "1002AA" }, sheets: [{ id: "sheet-ok-123", rows: [{ code: "DROP TABLE" }] }], parts: [] } })).status).toBe(400);
  });
});

describe("the wall between companies", () => {
  it("each customer sees only their own machines, sheets, files, parts and search results", async () => {
    const a = await company(["2001AA"]);
    const b = await company(["2002BB"]);
    const sa = await publish("2001AA");
    const sb = await publish("2002BB");
    await env.PARTS_FILES.put(`sheets/${sb.top}/drawing`, new Uint8Array([1, 2, 3]), { httpMetadata: { contentType: "image/webp" } });
    const alice = await customer(a);

    const machines = await alice.json("/api/machines");
    expect(machines.data.machines.map((m: any) => m.serial)).toEqual(["2001AA"]);

    expect((await alice.json("/api/machines/2001AA")).status).toBe(200);
    expect((await alice.json("/api/machines/2002BB")).status).toBe(404);
    expect((await alice.json(`/api/sheets/${sa.top}`)).status).toBe(200);
    expect((await alice.json(`/api/sheets/${sb.top}`)).status).toBe(404);
    expect((await alice.fetch(`/api/sheets/${sb.top}/drawing`)).status).toBe(404);
    expect((await alice.json("/api/machines/2002BB/spares")).status).toBe(404);

    // A part only on company B's machine: not found for A.
    expect((await alice.json("/api/parts/MB200201")).status).toBe(404);
    expect((await alice.json("/api/parts/MB200101")).status).toBe(200);
    // A shared part shows where-used on A's machines only.
    const shared = await alice.json("/api/parts/MB000200");
    expect(shared.data.usedOn.map((u: any) => u.serial)).toEqual(["2001AA"]);

    const search = await alice.json("/api/search?q=Bolt");
    expect(search.data.results.map((r: any) => r.serial)).toEqual(["2001AA"]);
    // Wildcards are text, not patterns.
    expect((await alice.json("/api/search?q=%25%25")).data.results).toEqual([]);
  });

  it("can't put another company's part or machine in a cart", async () => {
    const a = await company(["2101AA"]);
    await company(["2102BB"]);
    await publish("2101AA");
    await publish("2102BB");
    const alice = await customer(a);
    expect((await alice.json("/api/carts/active/lines", { body: { code: "MB210201", qty: 1 } })).status).toBe(400);
    expect((await alice.json("/api/carts/active/lines", { body: { code: "MB000300", qty: 1, serial: "2102BB" } })).status).toBe(400);
    expect((await alice.json("/api/carts/active/lines", { body: { code: "MB000300", qty: 1, serial: "2101AA" } })).status).toBe(200);
  });

  it("carts are personal, lists and quotes are shared within the company only", async () => {
    const a = await company(["2201AA"]);
    const b = await company(["2202BB"]);
    await publish("2201AA");
    await publish("2202BB");
    const alice = await customer(a, "buyer");
    const andy = await customer(a);
    const bob = await customer(b, "buyer");

    const add = await alice.json("/api/carts/active/lines", { body: { code: "MB220101", qty: 2, serial: "2201AA" } });
    const cartId = add.data.cartId;
    expect((await andy.json(`/api/carts/${cartId}`)).status).toBe(404);
    expect((await bob.json(`/api/carts/${cartId}`)).status).toBe(404);
    expect((await bob.json(`/api/carts/${cartId}/lines`, { body: { code: "MB000300", qty: 1 } })).status).toBe(404);

    const list = await alice.json("/api/lists", { body: { name: "Shutdown spares", fromCart: cartId } });
    expect(list.status).toBe(200);
    expect((await andy.json(`/api/lists/${list.data.id}`)).status).toBe(200);
    expect((await bob.json(`/api/lists/${list.data.id}`)).status).toBe(404);
    expect((await bob.fetch(`/api/lists/${list.data.id}/csv`)).status).toBe(404);

    const quote = await alice.json(`/api/carts/${cartId}/quote`, { body: { email: "buyer@example.com" } });
    expect(quote.status).toBe(200);
    expect(quote.data.number).toMatch(/^RQ-\d{6}-[0-9A-F]{5}$/);
    expect((await andy.json("/api/quotes")).data.quotes.map((q: any) => q.id)).toContain(quote.data.id);
    expect((await bob.json("/api/quotes")).data.quotes.map((q: any) => q.id)).not.toContain(quote.data.id);
    expect((await bob.json(`/api/quotes/${quote.data.id}`)).status).toBe(404);
  });

  it("favorites only point at the company's own machines and sheets", async () => {
    const a = await company(["2301AA"]);
    await company(["2302BB"]);
    const sa = await publish("2301AA");
    const sb = await publish("2302BB");
    const alice = await customer(a);
    expect((await alice.fetch("/api/favorites/machine/2302BB", { method: "PUT" })).status).toBe(404);
    expect((await alice.fetch(`/api/favorites/sheet/${sb.top}`, { method: "PUT" })).status).toBe(404);
    expect((await alice.fetch(`/api/favorites/sheet/${sa.top}`, { method: "PUT" })).status).toBe(200);
  });
});

describe("sign-in and roles", () => {
  it("nothing in the catalog without signing in", async () => {
    const anon = new Browser();
    for (const p of ["/api/machines", "/api/machines/2001AA", "/api/search?q=MB", "/api/carts", "/api/quotes", "/api/favorites"]) {
      expect((await anon.fetch(p)).status, p).toBe(401);
    }
  });

  it("a returning customer signs in with their passkey", async () => {
    const co = await company(["2401AA"]);
    const c = await customer(co);
    await c.fetch("/api/auth/logout", { method: "POST" });
    expect((await c.json("/api/auth/me")).data.user).toBeNull();
    expect((await c.signIn()).status).toBe(200);
    expect((await c.json("/api/auth/me")).data.user.email).toBe(c.email);
  });

  it("only a buyer can send a quote request", async () => {
    const co = await company(["2501AA"]);
    await publish("2501AA");
    const std = await customer(co);
    const add = await std.json("/api/carts/active/lines", { body: { code: "MB250101", qty: 1 } });
    expect((await std.json(`/api/carts/${add.data.cartId}/quote`, { body: { email: "x@example.com" } })).status).toBe(403);
  });

  it("an invite link works once", async () => {
    const co = await company(["2601AA"]);
    const inv = await adminCall(`/companies/${co}/invites`, { body: { email: "once@example.com", name: "Once" } });
    await new Browser().acceptInvite(inv.data.link);
    await expect(new Browser().acceptInvite(inv.data.link)).rejects.toThrow(/410/);
  });

  it("disabling a company ends its sessions and blocks sign-in", async () => {
    const co = await company(["2701AA"]);
    const c = await customer(co);
    expect((await c.fetch("/api/machines")).status).toBe(200);
    await adminCall(`/companies/${co}`, { method: "PATCH", body: { status: "disabled" } });
    expect((await c.fetch("/api/machines")).status).toBe(401);
    expect((await c.signIn()).status).toBe(401);
  });

  it("a machine shows before its catalog is published, but still only to its own company", async () => {
    const a = await company(["2901AA", "2902AA"]);
    const b = await company(["2903BB"]);
    await publish("2901AA");
    const alice = await customer(a);
    const list = (await alice.json("/api/machines")).data.machines;
    expect(list.map((m: any) => [m.serial, m.sheets])).toEqual([["2901AA", 2], ["2902AA", 0]]);
    const bare = await alice.json("/api/machines/2902AA");
    expect(bare.status).toBe(200);
    expect(bare.data.sheets).toEqual([]);
    expect((await alice.json("/api/machines/2902AA/spares")).status).toBe(200);
    // Unpublished machines of another company stay "not found".
    expect((await alice.json("/api/machines/2903BB")).status).toBe(404);
    const bob = await customer(b);
    expect((await bob.json("/api/machines")).data.machines.map((m: any) => m.serial)).toEqual(["2903BB"]);
    expect((await bob.json("/api/machines/2902AA")).status).toBe(404);
    // A machine-number search finds the company's own machines only, catalog or not.
    expect((await alice.json("/api/search?q=290")).data.machines.map((m: any) => m.serial)).toEqual(["2901AA", "2902AA"]);
    expect((await bob.json("/api/search?q=2902")).data.machines).toEqual([]);
    // Searching by company name lists that company's own machines, never another company's.
    expect((await alice.json("/api/search?q=bottler")).data.machines.map((m: any) => m.serial)).toEqual(["2901AA", "2902AA"]);
    expect((await bob.json("/api/search?q=bottler")).data.machines.map((m: any) => m.serial)).toEqual(["2903BB"]);
  });

  it("Ronchi America machine numbers (RA1018) work for companies", async () => {
    const co = await company(["RA1018"]);
    const c = await customer(co);
    expect((await c.json("/api/machines")).data.machines.map((m: any) => m.serial)).toEqual(["RA1018"]);
  });

  it("removing a machine from a company takes it away at once", async () => {
    const co = await company(["2801AA", "2802AA"]);
    await publish("2801AA");
    await publish("2802AA");
    const c = await customer(co);
    expect((await c.fetch("/api/machines/2802AA")).status).toBe(200);
    await adminCall(`/companies/${co}/machines`, { method: "PUT", body: { machines: [{ serial: "2801AA" }] } });
    expect((await c.fetch("/api/machines/2802AA")).status).toBe(404);
  });

  it("blocks changes from other sites", async () => {
    const co = await company(["2901AA"]);
    const c = await customer(co);
    expect((await c.fetch("/api/carts", { method: "POST", body: {}, headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect((await c.fetch("/api/carts", { method: "POST", body: {}, headers: { "x-ronchi": "0" } })).status).toBe(403);
  });
});

describe("catalog", () => {
  it("a sheet links to its sub-assembly and back", async () => {
    const co = await company(["3001AA"]);
    const s = await publish("3001AA");
    const c = await customer(co);
    const top = await c.json(`/api/sheets/${s.top}`);
    const clutch = top.data.rows.find((r: any) => r.code === "MB000200");
    expect(clutch.sub_sheet).toBe(s.sub);
    expect(clutch.hotspots).toHaveLength(1);
    const sub = await c.json(`/api/sheets/${s.sub}`);
    expect(sub.data.sheet.path.map((p: any) => p.id)).toEqual([s.top]);
    const spares = await c.json("/api/machines/3001AA/spares");
    expect(spares.data.spares.map((p: any) => p.code)).toEqual(["MB000300"]);
  });

  it("republishing replaces the catalog and deletes the files of sheets that are gone", async () => {
    const co = await company(["3101AA"]);
    const first = await publish("3101AA");
    await env.PARTS_FILES.put(`sheets/${first.sub}/drawing`, new Uint8Array([1]));
    await publish("3101AA", "-v2");
    expect(await env.PARTS_FILES.get(`sheets/${first.sub}/drawing`)).toBeNull();
    const c = await customer(co);
    expect((await c.json(`/api/sheets/${first.top}`)).status).toBe(404);
  });

  it("drawings are served sandboxed and only with the right type", async () => {
    const co = await company(["3201AA"]);
    const s = await publish("3201AA");
    expect((await adminCall(`/files/sheets/${s.top}/drawing`, { method: "PUT", raw: "<svg onload=alert(1)>", type: "image/svg+xml" })).status).toBe(400);
    expect((await adminCall(`/files/sheets/${s.top}/drawing`, { method: "PUT", raw: new Uint8Array([1, 2, 3]), type: "image/webp" })).status).toBe(200);
    const c = await customer(co);
    const res = await c.fetch(`/api/sheets/${s.top}/drawing`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("username and password sign-in", () => {
  const invite = async (co: string, over: Record<string, unknown> = {}) => {
    const email = `p-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const r = await adminCall(`/companies/${co}/invites`, { body: { email, name: "Dana Ruiz", role: "standard", ...over } });
    return { email, status: r.status, link: r.data?.link as string, username: r.data?.username as string, error: r.data?.error as string };
  };
  const token = (link: string) => link.split("#")[1]!;

  it("a new person opens the link, chooses a password, then signs in with username and password", async () => {
    const co = await company(["5001AA"]);
    const inv = await invite(co, { username: "dana.r" });
    expect(inv.username).toBe("dana.r");
    const b = new Browser();
    const check = await b.json("/api/auth/invite/check", { body: { token: token(inv.link) } });
    expect(check.data).toMatchObject({ name: "Dana Ruiz", username: "dana.r", addingDevice: false });
    // Weak passwords are refused and the link stays usable.
    expect((await b.json("/api/auth/password/setup", { body: { token: token(inv.link), password: "short" } })).status).toBe(400);
    expect((await b.json("/api/auth/password/setup", { body: { token: token(inv.link), password: "dana.r" } })).status).toBe(400);
    expect((await b.json("/api/auth/password/setup", { body: { token: token(inv.link), password: "Bottle-line-7" } })).status).toBe(200);
    expect((await b.json("/api/auth/me")).data.user).toMatchObject({ username: "dana.r", hasPassword: true });
    expect((await b.json("/api/machines")).data.machines.map((m: any) => m.serial)).toEqual(["5001AA"]);
    // The link works once.
    expect((await new Browser().json("/api/auth/password/setup", { body: { token: token(inv.link), password: "Another-pass-9" } })).status).toBe(410);

    const again = new Browser();
    expect((await again.json("/api/auth/password/login", { body: { username: "dana.r", password: "wrong-password" } })).status).toBe(401);
    expect((await again.json("/api/machines")).status).toBe(401);
    expect((await again.json("/api/auth/password/login", { body: { username: "DANA.R", password: "Bottle-line-7" } })).status).toBe(200);
    expect((await again.json("/api/machines")).status).toBe(200);
    // The email works as the login name too.
    expect((await new Browser().json("/api/auth/password/login", { body: { username: inv.email, password: "Bottle-line-7" } })).status).toBe(200);
    // The stored password is a slow salted hash, never the password.
    const row = await env.PARTS_DB.prepare("SELECT password_hash FROM users WHERE username = 'dana.r'").first<{ password_hash: string }>();
    expect(row!.password_hash).toMatch(/^pbkdf2\$100000\$/);
    expect(row!.password_hash).not.toContain("Bottle-line-7");
  });

  it("makes a username from the name when staff leave it empty, and never gives the same one twice", async () => {
    const co = await company(["5002AA"]);
    const one = await invite(co, { name: "Marco Bianchi" });
    const two = await invite(co, { name: "Maria Bianchi" });
    expect(one.username).toBe("mbianchi");
    expect(two.username).toBe("mbianchi2");
    expect((await invite(co, { username: "mbianchi" })).status).toBe(409);
    expect((await invite(co, { username: "has space" })).status).toBe(400);
  });

  it("an unknown username and a wrong password get the same answer", async () => {
    const co = await company(["5003AA"]);
    const inv = await invite(co, { username: "sam.k" });
    await new Browser().json("/api/auth/password/setup", { body: { token: token(inv.link), password: "Capper-head-22" } });
    const a = await new Browser().json("/api/auth/password/login", { body: { username: "sam.k", password: "nope-nope-nope" } });
    const b = await new Browser().json("/api/auth/password/login", { body: { username: "nobody.here", password: "nope-nope-nope" } });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.data.error).toBe(b.data.error);
  });

  it("locks the login for 15 minutes after 8 wrong passwords", async () => {
    const co = await company(["5004AA"]);
    const inv = await invite(co, { username: "lee.t" });
    await new Browser().json("/api/auth/password/setup", { body: { token: token(inv.link), password: "Filler-valve-31" } });
    for (let i = 0; i < 8; i++) expect((await new Browser().json("/api/auth/password/login", { body: { username: "lee.t", password: `wrong-${i}-wrong` } })).status).toBe(401);
    expect((await new Browser().json("/api/auth/password/login", { body: { username: "lee.t", password: "Filler-valve-31" } })).status).toBe(429);
    await env.PARTS_DB.prepare("UPDATE users SET locked_until = '2000-01-01T00:00:00.000Z' WHERE username = 'lee.t'").run();
    expect((await new Browser().json("/api/auth/password/login", { body: { username: "lee.t", password: "Filler-valve-31" } })).status).toBe(200);
  });

  it("a new sign-in link lets the person choose a new password and signs their other devices out", async () => {
    const co = await company(["5005AA"]);
    const inv = await invite(co, { username: "ana.p" });
    const old = new Browser();
    await old.json("/api/auth/password/setup", { body: { token: token(inv.link), password: "First-password-1" } });
    const fresh = await adminCall(`/companies/${co}/invites`, { body: { email: inv.email, name: "Dana Ruiz", role: "standard", username: "ignored" } });
    expect(fresh.data.username).toBe("ana.p");
    // The old password keeps working until the link is used.
    expect((await new Browser().json("/api/auth/password/login", { body: { username: "ana.p", password: "First-password-1" } })).status).toBe(200);
    const next = new Browser();
    expect((await next.json("/api/auth/invite/check", { body: { token: token(fresh.data.link) } })).data).toMatchObject({ username: "ana.p", addingDevice: true });
    expect((await next.json("/api/auth/password/setup", { body: { token: token(fresh.data.link), password: "Second-password-2" } })).status).toBe(200);
    expect((await old.json("/api/machines")).status).toBe(401);
    expect((await new Browser().json("/api/auth/password/login", { body: { username: "ana.p", password: "First-password-1" } })).status).toBe(401);
    expect((await new Browser().json("/api/auth/password/login", { body: { username: "ana.p", password: "Second-password-2" } })).status).toBe(200);
  });

  it("a person changes their own password, and needs the current one", async () => {
    const co = await company(["5006AA"]);
    const inv = await invite(co, { username: "kim.w" });
    const b = new Browser();
    await b.json("/api/auth/password/setup", { body: { token: token(inv.link), password: "Label-roll-55" } });
    const other = new Browser();
    await other.json("/api/auth/password/login", { body: { username: "kim.w", password: "Label-roll-55" } });
    expect((await b.json("/api/auth/password/change", { body: { current: "wrong-one-here", password: "Next-label-66" } })).status).toBe(400);
    expect((await b.json("/api/auth/password/change", { body: { current: "Label-roll-55", password: "Next-label-66" } })).status).toBe(200);
    expect((await b.json("/api/machines")).status).toBe(200);
    expect((await other.json("/api/machines")).status).toBe(401);
    expect((await new Browser().json("/api/auth/password/change", { body: { password: "No-session-77" } })).status).toBe(401);
  });

  it("a turned-off person or company can't sign in with a password", async () => {
    const co = await company(["5007AA"]);
    const inv = await invite(co, { username: "off.person" });
    await new Browser().json("/api/auth/password/setup", { body: { token: token(inv.link), password: "Conveyor-belt-8" } });
    await adminCall(`/companies/${co}`, { method: "PATCH", body: { status: "disabled" } });
    expect((await new Browser().json("/api/auth/password/login", { body: { username: "off.person", password: "Conveyor-belt-8" } })).status).toBe(401);
  });

  it("someone with a passkey from before can add a password, and staff see who has one", async () => {
    const co = await company(["5008AA"]);
    const c = await customer(co);
    expect((await c.json("/api/auth/me")).data.user.hasPassword).toBe(false);
    const set = await c.json("/api/auth/password/change", { body: { password: "Passkey-then-pass-1" } });
    expect(set.status).toBe(200);
    expect((await new Browser().json("/api/auth/password/login", { body: { username: set.data.username, password: "Passkey-then-pass-1" } })).status).toBe(200);
    const list = await adminCall("/companies");
    const person = list.data.companies.find((x: any) => x.id === co).users[0];
    expect(person).toMatchObject({ username: set.data.username, has_password: true });
    expect(person.last_sign_in).toBeTruthy();
    expect(JSON.stringify(list.data)).not.toContain("pbkdf2");
  });
});

describe("alarm help and training", () => {
  const hex = (s: string) => Array.from(new TextEncoder().encode(s.padEnd(16, "0").slice(0, 16)), (b) => b.toString(16).padStart(2, "0")).join("");
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  /** Publish a small set for a machine: 6 alarms with help, one alarm with the message only, 3 how-tos. */
  async function publishContent(serial: string) {
    const words = ["guard", "bottle", "cap", "pump", "valve", "label"];
    const causes = ["Door left open", "Infeed starved of containers", "Hopper ran empty", "Product tank level low", "Compressed air missing", "Reel finished"];
    const reactions = ["Stops at once", "Waits and restarts alone", "Finishes the cycle then halts", "Slows to minimum speed", "Closes every filling nozzle", "Sounds the horn only"];
    const notes = words.map((w, i) => ({
      id: hex(`${serial}n${i}`), title: `${w} alarm`, description: `The ${w} sensor reports a fault.`,
      consequence: reactions[i], causes: `${causes[i]}\nSensor dirty or jammed`, procedure: `Open the ${w} door\nClear the ${w}`,
    }));
    const res = await adminCall("/content/publish", {
      body: {
        serial, lang: "en", notes,
        alarms: [...notes.map((n, i) => [100 + i, `${words[i]} fault on ${serial}`, n.id]), [200, "Air pressure low", null], [201, "Points nowhere", hex("missing")]],
        howtos: [
          { id: hex(`${serial}h1`), title: "Switch the machine on", area: "Use", skills: "Operator", from: 10, to: 11 },
          { id: hex(`${serial}h2`), title: "Change the format", area: "Format change", skills: "Operator", from: 20, to: 20 },
          { id: hex(`${serial}h3`), title: "Replace the belt", area: "Maintenance", skills: "Mechanic", from: 30, to: 31 },
        ],
      },
    });
    if (res.status !== 200) throw new Error(`content publish ${res.status} ${JSON.stringify(res.data)}`);
    return { res: res.data, h1: hex(`${serial}h1`), h3: hex(`${serial}h3`) };
  }
  const modules = (co: string, m: { alarms?: boolean; training?: boolean }) => adminCall(`/companies/${co}`, { method: "PATCH", body: { modules: m } });

  it("is off for a company until Ronchi America switches it on, one part at a time", async () => {
    const co = await company(["6001AA"]);
    await publishContent("6001AA");
    const c = await customer(co);
    expect((await c.json("/api/auth/me")).data.user.modules).toEqual({ alarms: false, training: false });
    expect((await c.json("/api/alarms?machine=6001AA")).status).toBe(404);
    expect((await c.json("/api/training/machines")).status).toBe(404);
    await modules(co, { alarms: true });
    expect((await c.json("/api/auth/me")).data.user.modules).toEqual({ alarms: true, training: false });
    expect((await c.json("/api/alarms?machine=6001AA")).status).toBe(200);
    expect((await c.json("/api/training/machines")).status).toBe(404);
    // Switching a part on doesn't touch the name or the other part.
    await modules(co, { training: true });
    const list = await adminCall("/companies");
    expect(list.data.companies.find((x: any) => x.id === co).modules).toEqual({ alarms: true, training: true });
  });

  it("a customer finds alarms only on their own machines", async () => {
    const a = await company(["6002AA"]);
    const b = await company(["6003BB"]);
    await publishContent("6002AA");
    await publishContent("6003BB");
    await modules(a, { alarms: true, training: true });
    await modules(b, { alarms: true, training: true });
    const alice = await customer(a);
    expect((await alice.json("/api/alarms/machines")).data.machines.map((m: any) => m.serial)).toEqual(["6002AA"]);
    const all = await alice.json("/api/alarms?q=fault");
    expect(all.data.results.length).toBe(6);
    expect(new Set(all.data.results.map((r: any) => r.serial))).toEqual(new Set(["6002AA"]));
    expect((await alice.json("/api/alarms?machine=6003BB")).status).toBe(404);
    expect((await alice.json("/api/alarms/6003BB/100")).status).toBe(404);
    const one = await alice.json("/api/alarms/6002AA/100");
    expect(one.data).toMatchObject({ machine: "6002AA", code: 100, help: { title: "guard alarm", causes: expect.stringContaining("jammed") } });
    // A message with no help page, and one whose page wasn't sent, show the message alone.
    expect((await alice.json("/api/alarms/6002AA/200")).data.help).toBeNull();
    expect((await alice.json("/api/alarms/6002AA/201")).data.help).toBeNull();
    expect((await alice.json("/api/alarms?machine=6002AA&q=100")).data.results).toEqual([{ serial: "6002AA", code: 100, text: "guard fault on 6002AA", hasHelp: true }]);
  });

  it("training: lessons, page pictures, read ticks and the check stay inside the company", async () => {
    const a = await company(["6004AA"]);
    const b = await company(["6005BB"]);
    const pa = await publishContent("6004AA");
    const pb = await publishContent("6005BB");
    expect(pa.res.pages).toEqual([10, 11, 20, 30, 31]);
    expect((await adminCall("/files/howto/6004AA/10", { method: "PUT", raw: JPEG, type: "image/jpeg" })).status).toBe(200);
    expect((await adminCall("/files/howto/6005BB/10", { method: "PUT", raw: JPEG, type: "image/jpeg" })).status).toBe(200);
    // Only real JPEGs, and only pages of a published procedure.
    expect((await adminCall("/files/howto/6004AA/10", { method: "PUT", raw: new Uint8Array([1, 2, 3]), type: "image/jpeg" })).status).toBe(400);
    expect((await adminCall("/files/howto/6004AA/99", { method: "PUT", raw: JPEG, type: "image/jpeg" })).status).toBe(404);
    await modules(a, { training: true });
    await modules(b, { training: true });
    const alice = await customer(a);

    expect((await alice.json("/api/training/machines")).data.machines.map((m: any) => m.serial)).toEqual(["6004AA"]);
    const op = await alice.json("/api/training/course?machine=6004AA&track=operator");
    expect(op.data.modules.map((m: any) => m.key)).toEqual(["use", "format"]);
    // The operator course is the basics, with no check; the technician course has the rest and the check.
    expect(op.data).toMatchObject({ lessons: 2, done: 0, complete: false, check: { available: false } });
    expect((await alice.json("/api/training/check?machine=6004AA&track=operator")).status).toBe(404);
    const mt = await alice.json("/api/training/course?machine=6004AA&track=maintenance");
    expect(mt.data.modules.map((m: any) => m.key)).toEqual(["maintenance"]);
    expect(mt.data.check.available).toBe(true);
    expect((await alice.json("/api/training/course?machine=6005BB&track=operator")).status).toBe(404);

    expect((await alice.json(`/api/training/lesson/${pa.h1}`)).data).toMatchObject({ title: "Switch the machine on", pages: [10, 11] });
    expect((await alice.json(`/api/training/lesson/${pb.h1}`)).status).toBe(404);
    const pic = await alice.fetch("/api/training/page/6004AA/10");
    expect(pic.status).toBe(200);
    expect(pic.headers.get("content-type")).toBe("image/jpeg");
    expect(pic.headers.get("content-security-policy")).toContain("sandbox");
    expect((await alice.fetch("/api/training/page/6005BB/10")).status).toBe(404);
    expect((await alice.fetch("/api/training/page/6004AA/99")).status).toBe(404);

    expect((await alice.json("/api/training/lesson", { body: { id: pb.h1 } })).status).toBe(404);
    for (const l of op.data.modules.flatMap((m: any) => m.lessons)) expect((await alice.json("/api/training/lesson", { body: { id: l.id } })).status).toBe(200);
    expect((await alice.json("/api/training/course?machine=6004AA&track=operator")).data).toMatchObject({ done: 2, complete: true });

    // The check: answers never leave the server until an attempt is marked.
    const check = await alice.json("/api/training/check?machine=6004AA&track=maintenance");
    expect(check.status).toBe(200);
    expect(JSON.stringify(check.data)).not.toContain("answer");
    expect((await alice.json("/api/training/check", { body: { machine: "6004AA", track: "maintenance", answers: [0] } })).status).toBe(400);
    const wrong = await alice.json("/api/training/check", { body: { machine: "6004AA", track: "maintenance", answers: check.data.questions.map(() => 9) } });
    expect(wrong.data).toMatchObject({ score: 0, passed: false });
    // Second attempt: learn the answers from the first marking of each new question set.
    const again = await alice.json("/api/training/check?machine=6004AA&track=maintenance");
    const key = await alice.json("/api/training/check", { body: { machine: "6004AA", track: "maintenance", answers: again.data.questions.map(() => 9) } });
    const third = await alice.json("/api/training/check?machine=6004AA&track=maintenance");
    const helpByCode = new Map<number, any>();
    for (const q of third.data.questions) helpByCode.set(q.alarm, (await alice.json(`/api/alarms/6004AA/${q.alarm}`)).status);
    expect(key.data.results.length).toBe(again.data.questions.length);
    // Training alone doesn't open alarm help.
    expect([...helpByCode.values()].every((s) => s === 404)).toBe(true);
    // Another person at the company has their own record.
    const bob = await customer(a);
    expect((await bob.json("/api/training/course?machine=6004AA&track=operator")).data.done).toBe(0);
    expect((await alice.json("/api/training/check", { body: { machine: "6005BB", track: "operator", answers: [] } })).status).toBe(404);
  });

  it("publishing again replaces the machine's content and removes pictures that are gone; taking it down removes it all", async () => {
    const co = await company(["6006AA"]);
    await publishContent("6006AA");
    await modules(co, { alarms: true, training: true });
    await adminCall("/files/howto/6006AA/30", { method: "PUT", raw: JPEG, type: "image/jpeg" });
    await adminCall("/files/howto/6006AA/10", { method: "PUT", raw: JPEG, type: "image/jpeg" });
    const c = await customer(co);
    const again = await adminCall("/content/publish", { body: { serial: "6006AA", notes: [], alarms: [[100, "Only one left", null]], howtos: [{ id: hex("6006AAh1"), title: "Switch the machine on", area: "Use", from: 10, to: 10 }] } });
    expect(again.data).toMatchObject({ alarms: 1, howtos: 1, pages: [10] });
    expect(await env.PARTS_FILES.head("howto/6006AA/p0030.jpg")).toBeNull();
    expect(await env.PARTS_FILES.head("howto/6006AA/p0010.jpg")).not.toBeNull();
    expect((await c.json("/api/alarms?machine=6006AA")).data.results.length).toBe(1);
    const notes = await env.PARTS_DB.prepare("SELECT COUNT(*) AS n FROM alarm_notes WHERE id LIKE ?").bind(`${hex("6006AAn").slice(0, 14)}%`).first<{ n: number }>();
    expect(notes!.n).toBe(0);
    expect((await adminCall("/content")).data.machines.find((m: any) => m.serial === "6006AA")).toMatchObject({ alarms: 1, howtos: 1 });
    expect((await adminCall("/content/6006AA", { method: "DELETE" })).status).toBe(200);
    expect(await env.PARTS_FILES.head("howto/6006AA/p0010.jpg")).toBeNull();
    expect((await c.json("/api/alarms/machines")).data.machines).toEqual([]);
    expect((await c.json("/api/training/machines")).data.machines).toEqual([]);
  });

  it("nothing here is reachable without signing in, and the publish door needs the key", async () => {
    const anon = new Browser();
    for (const p of ["/api/alarms?q=1", "/api/alarms/machines", "/api/alarms/6001AA/100", "/api/training/machines", "/api/training/course?machine=6001AA&track=operator", "/api/training/page/6001AA/10"]) {
      expect((await anon.fetch(p)).status, p).toBe(401);
    }
    expect((await adminCall("/content", { key: null })).status).toBe(404);
    expect((await adminCall("/content/publish", { key: "x".repeat(40), body: { serial: "6001AA" } })).status).toBe(404);
  });
});
