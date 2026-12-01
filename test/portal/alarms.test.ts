// Alarm help from the manuals (Aaron, 2026-11-29: "searchable by alarm code, machine number, serial").
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import app from "../../src/portal/index";
import { sha256Hex } from "../../src/shared/crypto";
import { person } from "./helpers";

const KEY = "k".repeat(40);
const NOTE = "a".repeat(32);
const load = async (payload: unknown, key: string | null = KEY) =>
  app.request(`${env.ORIGIN}/api/catalog-loader/alarms`, {
    method: "POST", body: JSON.stringify(payload),
    headers: { "content-type": "application/json", "cf-connecting-ip": "10.9.9.9", ...(key ? { authorization: `Bearer ${key}` } : {}) },
  }, { ...env, CATALOG_LOADER_KEY_HASH: await sha256Hex(KEY) });

const sample = {
  notes: [{ id: NOTE, title: "Alarms 100 and 101", description: "A guard is open.", consequence: "Machine stop category 1.", causes: "Guard door open. Switch faulty.", procedure: "Close the guard. Press reset." }],
  machines: [
    { serial: "9122MB", manual: "/sites/x/9122MB_MANUAL.pdf", alarms: [[1, "machine isolator - front", null], [100, "safety guards open front 1", NOTE], [101, "safety guards open front 2", NOTE]] },
    { serial: "9123TP", manual: "/sites/x/9123TP_MANUAL.pdf", alarms: [[100, "safety guards open front 1", NOTE], [250, "cap chute empty", null]] },
  ],
};

describe("alarm help", () => {
  it("is loaded with the loader key only", async () => {
    expect((await load(sample, null)).status).toBe(404);
    const r = await load(sample);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ machines: 2, alarms: 5, notes: 1 });
  });

  it("finds an alarm by number across machines", async () => {
    await load(sample);
    const tech = await person("tech");
    const r = await tech.json("/api/alarms?q=100");
    expect(r.data.results).toEqual([{ code: 100, text: "safety guards open front 1", hasHelp: true, machines: 2 }]);
    const d = await tech.json("/api/alarms/code/100");
    expect(d.data.variants).toHaveLength(1);
    expect(d.data.variants[0].note).toMatchObject({ description: "A guard is open.", causes: "Guard door open. Switch faulty.", procedure: "Close the guard. Press reset." });
    expect(d.data.variants[0].machines.map((m: any) => m.serial)).toEqual(["9122MB", "9123TP"]);
  });

  it("finds by words in the message and by machine number", async () => {
    await load(sample);
    const tech = await person("tech");
    expect((await tech.json("/api/alarms?q=chute")).data.results.map((x: any) => x.code)).toEqual([250]);
    const m = await tech.json("/api/alarms?machine=9122");
    expect(m.data.machine).toBe("9122MB");
    expect(m.data.results.map((x: any) => x.code)).toEqual([1, 100, 101]);
    const both = await tech.json("/api/alarms?machine=9122mb&q=101");
    expect(both.data.results).toEqual([{ code: 101, text: "safety guards open front 2", hasHelp: true, machines: 1 }]);
    // Several machines start with these digits: the page offers them instead of guessing.
    const many = await tech.json("/api/alarms?machine=912");
    expect(many.data.machines).toEqual(["9122MB", "9123TP"]);
    expect(many.data.results).toEqual([]);
    expect((await tech.json("/api/alarms/code/100?machine=9123TP")).data.variants[0].machines).toHaveLength(1);
    expect((await tech.fetch("/api/alarms/code/77777")).status).toBe(404);
  });

  it("loading a machine again replaces its list", async () => {
    await load(sample);
    await load({ machines: [{ serial: "9122MB", alarms: [[1, "machine isolator - front", null]] }] });
    const admin = await person("admin");
    expect((await admin.json("/api/alarms?machine=9122MB")).data.results.map((x: any) => x.code)).toEqual([1]);
    expect((await admin.json("/api/alarms?q=100")).data.results[0].machines).toBe(1);
    const s = await admin.json("/api/alarms/stats");
    expect(s.data).toMatchObject({ machines: 2, notes: 1 });
  });

  it("refuses a file that is not alarm data, and people without access", async () => {
    expect((await load({})).status).toBe(400);
    expect((await load({ machines: [{ serial: "", alarms: [] }] })).status).toBe(400);
    const tech = await person("tech");
    expect((await tech.fetch("/api/alarms/import", { method: "POST", body: JSON.stringify(sample), headers: { "content-type": "application/json" } })).status).toBe(403);
  });
});
