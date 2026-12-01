// Alarm help and training for customers (Aaron's plan, approved 2026-11-30): what goes to the
// customer site, what stays Ronchi only until a person approves it, and who sees it there.
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import app from "../../src/portal/index";
import { sha256Hex } from "../../src/shared/crypto";
import { person } from "./helpers";
import { connectPartsSite, partsEnv } from "./parts-site";

const KEY = "k".repeat(40);
const loaderEnv = async () => ({ ...env, CATALOG_LOADER_KEY_HASH: await sha256Hex(KEY) });
const load = async (path: string, payload: unknown) =>
  app.request(`${env.ORIGIN}/api/catalog-loader/${path}`, {
    method: "POST", body: JSON.stringify(payload),
    headers: { "content-type": "application/json", "cf-connecting-ip": "10.9.9.8", authorization: `Bearer ${KEY}` },
  }, await loaderEnv());
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);
const picture = async (serial: string, page: number) =>
  app.request(`${env.ORIGIN}/api/catalog-loader/howtos/${serial}/page/${page}`, {
    method: "PUT", body: JPEG, headers: { "content-type": "image/jpeg", "cf-connecting-ip": "10.9.9.8", authorization: `Bearer ${KEY}` },
  }, await loaderEnv());
const hex = (ch: string) => ch.repeat(32);
const S = "7122MB";

async function seed() {
  const admin = await person("admin");
  await admin.json("/api/machines", { body: { serial: S, model: "EXACTA", customer: "Hidden Valley Bottling" } });
  await admin.json("/api/machines", { body: { serial: "7123MB", model: "EXACTA", customer: "Other Bottler Inc" } });
  await load("howtos", { machines: [{ serial: S, manual: "x", lang: "en", howtos: [
    { id: hex("a"), topic: "cc-switch-on_t", title: "Switch the machine on", area: "Use", skills: "Operator", from: 10, to: 11, text: "Press the green button." },
    { id: hex("b"), topic: "cc-format-change_t", title: "Change the format", area: "Format change", skills: "Operator", from: 20, to: 20, text: "Select the recipe and enter the password of level 2." },
    { id: hex("c"), topic: "cc-drive-replace_t", title: "Replace the drive", area: "Maintenance", skills: "Electrician", from: 30, to: 31, text: "Remove the cover." },
    { id: hex("d"), topic: "cc-install_ts", title: "Position the machine", area: "Installation", skills: "Mechanic", from: 40, to: 40, text: "Lift with a forklift." },
    { id: hex("e"), topic: "cc-belt_t", title: "Replace the belt", area: "Maintenance", skills: "Mechanic", from: 50, to: 51, text: "Loosen the tensioner." },
  ] }] });
  for (const p of [10, 11, 20, 50, 51]) expect((await picture(S, p)).status).toBe(200);
  const notes = [
    { id: hex("1"), title: "Guard open", description: "A guard is open.", consequence: "Stops at once", causes: "Door left open", procedure: "Close the door" },
    { id: hex("2"), title: "Inverter fault", description: "The drive reports a fault.", consequence: "Stops", causes: "Overload", procedure: "Open the electrical panel and reset the inverter" },
    { id: hex("3"), title: "Line full", description: "Seen first at Other Bottler Inc.", consequence: "Waits", causes: "Downstream stop", procedure: "Clear the line" },
    { id: hex("4"), title: "Air low", description: "Air pressure is low.", consequence: "Halts after the cycle", causes: "Compressor off", procedure: "Restore the air supply" },
  ];
  await load("alarms", { notes, machines: [{ serial: S, manual: "x", alarms: [[100, "Guard open", hex("1")], [101, "Inverter fault", hex("2")], [102, "Line full", hex("3")], [103, "Air pressure low", hex("4")], [104, "No help for this one", null]] }] });
  return admin;
}

describe("alarm help and training for customers", () => {
  beforeAll(() => connectPartsSite());

  it("sorts a machine's content: operator and maintenance material goes, risky entries are held with the reason", async () => {
    const admin = await seed();
    const r = await admin.json(`/api/customers/content/${S}`);
    expect(r.status).toBe(200);
    expect(r.data.loaded).toEqual({ alarms: 5, help: 4, howtos: 5 });
    expect(r.data.ready).toEqual({ alarms: 5, help: 2, howtos: 2, pages: 4 });
    const held = Object.fromEntries(r.data.held.map((h: any) => [h.title, [h.kind, h.reason, h.state]]));
    expect(held).toEqual({
      "Inverter fault": ["note", "inverter", "held"],
      "Line full": ["note", 'names "other bottler inc"', "kept"],
      "Change the format": ["howto", "password", "held"],
      "Replace the drive": ["howto", "electrician", "held"],
      "Position the machine": ["howto", "installation", "held"],
    });
    expect(r.data.published).toBeNull();
  });

  it("publishes only what may go, copies the page pictures, and a customer sees it for their own machine", async () => {
    const admin = await person("admin");
    const pub = await admin.json(`/api/customers/content/${S}/publish`, { body: {} });
    expect(pub.data).toMatchObject({ ok: true, alarms: 5, help: 2, howtos: 2, pages: [10, 11, 50, 51] });
    const copy = await admin.json(`/api/customers/content/${S}/pages`, { body: { pages: pub.data.pages } });
    expect(copy.data).toEqual({ ok: true, copied: 4, missing: [] });
    expect(await partsEnv.PARTS_FILES.head(`howto/${S}/p0010.jpg`)).not.toBeNull();
    expect(await partsEnv.PARTS_FILES.head(`howto/${S}/p0020.jpg`)).toBeNull();

    // What is on the customer side: no held help text, no other customer's name, no staff names.
    const notes = await partsEnv.PARTS_DB.prepare("SELECT title FROM alarm_notes WHERE id IN (?,?,?,?)").bind(hex("1"), hex("2"), hex("3"), hex("4")).all<{ title: string }>();
    expect(notes.results.map((n) => n.title).sort()).toEqual(["Air low", "Guard open"]);
    const alarms = await partsEnv.PARTS_DB.prepare("SELECT code, note_id FROM machine_alarms WHERE serial = ? ORDER BY code").bind(S).all<{ code: number; note_id: string | null }>();
    expect(alarms.results.map((a) => [a.code, !!a.note_id])).toEqual([[100, true], [101, false], [102, false], [103, true], [104, false]]);
    const howtos = await partsEnv.PARTS_DB.prepare("SELECT title FROM machine_howtos WHERE serial = ? ORDER BY sort").bind(S).all<{ title: string }>();
    expect(howtos.results.map((h) => h.title)).toEqual(["Switch the machine on", "Replace the belt"]);
    const dump = JSON.stringify([
      (await partsEnv.PARTS_DB.prepare("SELECT * FROM alarm_notes").all()).results,
      (await partsEnv.PARTS_DB.prepare("SELECT * FROM machine_howtos").all()).results,
      (await partsEnv.PARTS_DB.prepare("SELECT * FROM machine_alarms").all()).results,
    ]);
    expect(dump).not.toMatch(/Other Bottler|Hidden Valley|password|electrical panel/i);

    const status = await admin.json(`/api/customers/content/${S}`);
    expect(status.data.published).toMatchObject({ alarms: 5, howtos: 2 });
  });

  it("an approval lets a held entry through on the next publish, and can be taken back", async () => {
    const svc = await person("service");
    const sales = await person("sales");
    // Sales can manage customers but not approve manual content.
    expect((await sales.json("/api/customers/content/decide", { body: { kind: "howto", key: "cc-format-change_t", ok: true } })).status).toBe(403);
    expect((await svc.json("/api/customers/content/decide", { body: { kind: "howto", key: "no-such-topic", ok: true } })).status).toBe(404);
    expect((await svc.json("/api/customers/content/decide", { body: { kind: "howto", key: "cc-format-change_t", ok: true } })).status).toBe(200);
    expect((await svc.json("/api/customers/content/decide", { body: { kind: "note", key: hex("2"), ok: true } })).status).toBe(200);
    // Approving can't push through text that names another customer.
    await svc.json("/api/customers/content/decide", { body: { kind: "note", key: hex("3"), ok: true } });
    let r = await svc.json(`/api/customers/content/${S}`);
    expect(r.data.ready).toEqual({ alarms: 5, help: 3, howtos: 3, pages: 5 });
    expect(r.data.held.find((h: any) => h.title === "Change the format").state).toBe("approved");
    expect(r.data.held.find((h: any) => h.title === "Line full").state).toBe("kept");
    const pub = await svc.json(`/api/customers/content/${S}/publish`, { body: {} });
    expect(pub.data).toMatchObject({ help: 3, howtos: 3 });

    await svc.json("/api/customers/content/decide", { body: { kind: "howto", key: "cc-format-change_t", ok: false } });
    // A person can also hold back something that would have gone on its own.
    await svc.json("/api/customers/content/decide", { body: { kind: "howto", key: "cc-belt_t", ok: false } });
    r = await svc.json(`/api/customers/content/${S}`);
    expect(r.data.ready.howtos).toBe(1);
    expect((await svc.json(`/api/customers/content/${S}/publish`, { body: {} })).data.howtos).toBe(1);
    // Loading the manuals again keeps the decisions.
    await load("howtos", { machines: [{ serial: S, manual: "x", lang: "en", howtos: [
      { id: hex("a"), topic: "cc-switch-on_t", title: "Switch the machine on", area: "Use", skills: "Operator", from: 10, to: 11 },
      { id: hex("e"), topic: "cc-belt_t", title: "Replace the belt", area: "Maintenance", skills: "Mechanic", from: 50, to: 51 },
    ] }] });
    expect((await svc.json(`/api/customers/content/${S}`)).data.ready.howtos).toBe(1);
  });

  it("the company's switches go through the portal, and taking content down removes it", async () => {
    const admin = await person("admin");
    const co = await admin.json("/api/customers", { body: { name: "Hidden Valley Bottling" } });
    expect((await admin.json(`/api/customers/${co.data.id}`, { method: "PATCH", body: { modules: { alarms: true } } })).status).toBe(200);
    const list = await admin.json("/api/customers");
    expect(list.data.companies.find((c: any) => c.id === co.data.id).modules).toEqual({ alarms: true, training: false });
    const tech = await person("tech");
    expect((await tech.json(`/api/customers/content/${S}`)).status).toBe(403);
    expect((await tech.json(`/api/customers/content/${S}/publish`, { body: {} })).status).toBe(403);
    expect((await admin.json(`/api/customers/content/${S}`, { method: "DELETE" })).status).toBe(200);
    expect((await partsEnv.PARTS_DB.prepare("SELECT COUNT(*) AS n FROM machine_alarms WHERE serial = ?").bind(S).first<{ n: number }>())!.n).toBe(0);
    expect(await partsEnv.PARTS_FILES.head(`howto/${S}/p0010.jpg`)).toBeNull();
    expect((await admin.json(`/api/customers/content/${S}`)).data.published).toBeNull();
    expect((await admin.json("/api/customers/content/0000ZZ/publish", { body: {} })).status).toBe(400);
  });
  it("a new company gets its machines from the customer names in the machine list", async () => {
    const admin = await person("admin");
    for (const [serial, customer] of [["7701MB", "Blue Ridge Soap USA"], ["7702TP", "Blue Ridge Soap - Plant 2"], ["7703MB", "Quartz Filling Inc"]]) {
      expect((await admin.json("/api/machines", { body: { serial, customer } })).status).toBe(200);
    }
    const co = await admin.json("/api/customers", { body: { name: "Blue Ridge Soap, Inc." } });
    expect(co.data.assigned.map((m: any) => m.serial).sort()).toEqual(["7701MB", "7702TP"]);
    const list = await admin.json("/api/customers");
    expect(list.data.companies.find((c: any) => c.id === co.data.id).machines.map((m: any) => m.serial).sort()).toEqual(["7701MB", "7702TP"]);
    const none = await admin.json("/api/customers", { body: { name: "Nobody Known Here" } });
    expect(none.data.assigned).toEqual([]);
    expect((await admin.json("/api/customers/machine-matches?name=Quartz%20Filling")).data.machines.map((m: any) => m.serial)).toEqual(["7703MB"]);
    expect((await (await person("tech")).json("/api/customers/machine-matches?name=Other")).status).toBe(403);
  });
});
