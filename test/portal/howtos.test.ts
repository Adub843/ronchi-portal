// How-tos from the manuals (Aaron, 2026-11-29: how-tos from the back of the manuals, by machine).
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import app from "../../src/portal/index";
import { sha256Hex } from "../../src/shared/crypto";
import { person } from "./helpers";

const KEY = "k".repeat(40);
const bindings = async () => ({ ...env, CATALOG_LOADER_KEY_HASH: await sha256Hex(KEY) });
const load = async (payload: unknown, key: string | null = KEY) =>
  app.request(`${env.ORIGIN}/api/catalog-loader/howtos`, {
    method: "POST", body: JSON.stringify(payload),
    headers: { "content-type": "application/json", "cf-connecting-ip": "10.9.9.9", ...(key ? { authorization: `Bearer ${key}` } : {}) },
  }, await bindings());
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const putPage = async (serial: string, page: number, bytes: Uint8Array = JPEG, type = "image/jpeg") =>
  app.request(`${env.ORIGIN}/api/catalog-loader/howtos/${serial}/page/${page}`, {
    method: "PUT", body: bytes, headers: { "content-type": type, "cf-connecting-ip": "10.9.9.9", authorization: `Bearer ${KEY}` },
  }, await bindings());

const A = "a".repeat(32), B = "b".repeat(32), C = "c".repeat(32);
const sample = {
  machines: [
    { serial: "9122MB", manual: "/sites/x/9122MB_MANUAL.pdf", lang: "en", howtos: [
      { id: A, topic: "machine-switch-on_t", title: "Switch the machine on", area: "Use", skills: "Operator", from: 110, to: 111, text: "Turn the main switch. Press reset." },
      { id: B, topic: "filler-nozzle-replace_t", title: "Replace a filling nozzle", area: "Maintenance", skills: "Mechanic", from: 240, to: 242, text: "Remove the clamp and the nozzle." },
    ] },
    { serial: "9123TP", manual: "/sites/x/9123TP_MANUAL.pdf", lang: "en", howtos: [
      { id: C, topic: "machine-switch-on_t", title: "Switch the machine on", area: "Use", skills: "Operator", from: 98, to: 99, text: "Turn the main switch." },
    ] },
  ],
};

describe("how-tos from the manuals", () => {
  it("are loaded with the loader key only", async () => {
    expect((await load(sample, null)).status).toBe(404);
    const r = await load(sample);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ machines: 2, howtos: 3 });
  });

  it("lists a machine's how-tos in the manual's order and finds them by words", async () => {
    await load(sample);
    const tech = await person("tech");
    const m = await tech.json("/api/howtos?machine=9122");
    expect(m.data.machine).toBe("9122MB");
    expect(m.data.results.map((x: any) => [x.title, x.area, x.pages])).toEqual([["Switch the machine on", "Use", 2], ["Replace a filling nozzle", "Maintenance", 3]]);
    const q = await tech.json("/api/howtos?q=switch");
    expect(q.data.results).toHaveLength(1);
    expect(q.data.results[0]).toMatchObject({ title: "Switch the machine on", machines: 2 });
    expect((await tech.json("/api/howtos?q=clamp nozzle")).data.results.map((x: any) => x.title)).toEqual(["Replace a filling nozzle"]);
    expect((await tech.json("/api/howtos?machine=9122MB&q=nozzle")).data.results).toHaveLength(1);
    expect((await tech.json("/api/howtos?machine=912")).data.machines).toEqual(["9122MB", "9123TP"]);
  });

  it("shows one how-to with its pages and the other machines that have it", async () => {
    await load(sample);
    const tech = await person("tech");
    const d = await tech.json(`/api/howtos/${A}`);
    expect(d.data).toMatchObject({ serial: "9122MB", title: "Switch the machine on", pages: [110, 111], skills: "Operator" });
    expect(d.data.also).toEqual([{ id: C, serial: "9123TP" }]);
    expect((await tech.fetch(`/api/howtos/${"d".repeat(32)}`)).status).toBe(404);
  });

  it("serves only page pictures that belong to a how-to, and only JPEG is taken", async () => {
    await load(sample);
    expect((await putPage("9122MB", 110)).status).toBe(200);
    expect((await putPage("9122MB", 5)).status).toBe(200);
    expect((await putPage("9122MB", 111, new Uint8Array([1, 2, 3, 4]))).status).toBe(400);
    expect((await putPage("9122MB", 111, JPEG, "image/png")).status).toBe(400);
    const tech = await person("tech");
    const pic = await tech.fetch("/api/howtos/page/9122MB/110");
    expect(pic.status).toBe(200);
    expect(pic.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await pic.arrayBuffer())).toEqual(JPEG);
    // Page 5 was saved but is not part of any how-to: not served.
    expect((await tech.fetch("/api/howtos/page/9122MB/5")).status).toBe(404);
    expect((await tech.fetch("/api/howtos/page/9122MB/111")).status).toBe(404);
  });

  it("loading a machine again replaces its list, and bad rows are left out", async () => {
    await load(sample);
    const r = await load({ machines: [{ serial: "9122MB", howtos: [
      { id: A, topic: "machine-switch-on_t", title: "Switch the machine on", area: "Nonsense", from: 110, to: 111 },
      { id: "nope", topic: "x", title: "No id", from: 1, to: 1 },
      { id: B, topic: "x", title: "Backwards pages", from: 9, to: 3 },
    ] }] });
    expect(await r.json()).toEqual({ machines: 1, howtos: 1 });
    const admin = await person("admin");
    const m = await admin.json("/api/howtos?machine=9122MB");
    expect(m.data.results.map((x: any) => [x.title, x.area])).toEqual([["Switch the machine on", "Use"]]);
    expect((await admin.json("/api/howtos/stats")).data).toEqual({ machines: 2, howtos: 2, topics: 1 });
    expect((await load({})).status).toBe(400);
  });

  it("needs knowledge base access", async () => {
    await load(sample);
    const res = await app.request(`${env.ORIGIN}/api/howtos?q=switch`, {}, env);
    expect(res.status).toBe(401);
  });
});
