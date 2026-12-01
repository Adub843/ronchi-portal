// Training from the manuals (Aaron, 2026-11-29: operator and maintenance training per machine).
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import app from "../../src/portal/index";
import { sha256Hex } from "../../src/shared/crypto";
import { person } from "./helpers";

const KEY = "k".repeat(40);
const load = async (path: string, payload: unknown) =>
  app.request(`${env.ORIGIN}/api/catalog-loader/${path}`, {
    method: "POST", body: JSON.stringify(payload),
    headers: { "content-type": "application/json", "cf-connecting-ip": "10.9.9.9", authorization: `Bearer ${KEY}` },
  }, { ...env, CATALOG_LOADER_KEY_HASH: await sha256Hex(KEY) });
const hex = (ch: string) => ch.repeat(32);
const post = (p: Awaited<ReturnType<typeof person>>, path: string, body: unknown) => p.json(path, { body });

async function seed() {
  await load("howtos", { machines: [{ serial: "9122MB", manual: "x", lang: "en", howtos: [
    { id: hex("a"), topic: "safety-guards-open_ts", title: "Open an interlocked guard", area: "Safety", skills: "Operator", from: 30, to: 31 },
    { id: hex("b"), topic: "machine-switch-on_t", title: "Switch the machine on", area: "Use", skills: "Operator", from: 110, to: 111 },
    { id: hex("c"), topic: "filler-nozzle-replace_t", title: "Replace a filling nozzle", area: "Maintenance", skills: "Mechanic", from: 240, to: 242 },
    { id: hex("d"), topic: "machine-dismantle_ts", title: "Dismantle the machine", area: "Decommissioning", from: 300, to: 301 },
  ] }] });
  const W = ["", "alpha", "bravo", "charlie", "delta", "echo", "foxtrot"];
  const notes = [1, 2, 3, 4, 5, 6].map((n) => ({ id: hex(String(n)), title: `Alarm ${n}`, description: `Thing ${n}`, consequence: `${W[n]} stop ${n}`, causes: `${W[n]} sensor ${n}\nOther cause ${n}`, procedure: n === 6 ? "Check the wiring diagram." : `Fix ${n}` }));
  await load("alarms", { notes, machines: [{ serial: "9122MB", manual: "x", alarms: notes.map((n, i) => [100 + i, `message ${i + 1}`, n.id]) }] });
}

describe("training from the manuals", () => {
  it("builds an operator and a maintenance course from the machine's how-tos", async () => {
    await seed();
    const tech = await person("tech");
    const op = await tech.json("/api/training/course?machine=9122mb&track=operator");
    expect(op.data.modules.map((m: any) => [m.key, m.lessons.map((l: any) => l.title)])).toEqual([["use", ["Switch the machine on"]]]);
    // Operator training is only the basics: running the machine and the format change (Aaron, 2026-11-30).
    expect(op.data).toMatchObject({ lessons: 1, done: 0, complete: false, check: { available: true, attempts: 0 } });
    const mt = await tech.json("/api/training/course?machine=9122MB&track=maintenance");
    // The field service engineer course has everything the operator course leaves out (Aaron, 2026-11-30).
    expect(mt.data.modules.map((m: any) => m.key)).toEqual(["safety", "maintenance", "decommissioning"]);
    expect((await tech.fetch("/api/training/course?machine=0000XX&track=operator")).status).toBe(404);
    expect((await tech.fetch("/api/training/course?machine=9122MB&track=other")).status).toBe(400);
    expect((await tech.json("/api/training/machines?q=91")).data.machines.map((m: any) => m.serial)).toEqual(["9122MB"]);
  });

  it("keeps what each person has read, per person", async () => {
    await seed();
    const tech = await person("tech");
    const other = await person("service");
    expect((await post(tech, "/api/training/lesson", { id: hex("b") })).status).toBe(200);
    expect((await post(tech, "/api/training/lesson", { id: hex("f") })).status).toBe(404);
    expect((await tech.json("/api/training/course?machine=9122MB&track=operator")).data.done).toBe(1);
    expect((await other.json("/api/training/course?machine=9122MB&track=operator")).data.done).toBe(0);
    await post(tech, "/api/training/lesson", { id: hex("b"), done: false });
    expect((await tech.json("/api/training/course?machine=9122MB&track=operator")).data.done).toBe(0);
  });

  it("checks with questions from the machine's alarm help and never sends the answers", async () => {
    await seed();
    const tech = await person("tech");
    const q = await tech.json("/api/training/check?machine=9122MB&track=operator");
    expect(q.data.questions.length).toBe(8);
    expect(JSON.stringify(q.data)).not.toContain("answer");
    for (const x of q.data.questions) {
      expect(x.options).toHaveLength(4);
      expect(new Set(x.options).size).toBe(4);
      // The operator check leaves out alarm 105, whose fix is in the wiring diagram.
      expect(x.alarm).not.toBe(105);
    }
    // The right option is the one that carries the alarm's own number in this test data.
    const right = q.data.questions.map((x: any) => x.options.findIndex((o: string) => o.endsWith(` ${x.alarm - 99}`)));
    const wrong = await post(tech, "/api/training/check", { machine: "9122MB", track: "operator", answers: right.map((a: number) => (a + 1) % 4) });
    expect(wrong.data).toMatchObject({ score: 0, total: 8, passed: false });
    expect(wrong.data.results[0].answer).toBe(q.data.questions[0].options[right[0]]);
    // A new attempt gets its own questions; answer them right.
    const q2 = await tech.json("/api/training/check?machine=9122MB&track=operator");
    const right2 = q2.data.questions.map((x: any) => x.options.findIndex((o: string) => o.endsWith(` ${x.alarm - 99}`)));
    const ok = await post(tech, "/api/training/check", { machine: "9122MB", track: "operator", answers: right2 });
    expect(ok.data).toMatchObject({ score: 8, total: 8, passed: true });
    const k = await tech.json("/api/training/course?machine=9122MB&track=operator");
    expect(k.data.check).toMatchObject({ attempts: 2, score: 8, total: 8 });
    expect(k.data.check.passedAt).toBeTruthy();
    expect(k.data.complete).toBe(false); // lessons not read yet
    await post(tech, "/api/training/lesson", { id: hex("a") });
    await post(tech, "/api/training/lesson", { id: hex("b") });
    expect((await tech.json("/api/training/course?machine=9122MB&track=operator")).data.complete).toBe(true);
    expect((await post(tech, "/api/training/check", { machine: "9122MB", track: "operator", answers: [0] })).status).toBe(400);
  });

  it("shows a trainer who has done what, and a sign-off sheet", async () => {
    await seed();
    const tech = await person("tech", { name: "Pat Field" });
    await post(tech, "/api/training/lesson", { id: hex("b") });
    expect((await tech.fetch("/api/training/people?machine=9122MB&track=operator")).status).toBe(403);
    const lead = await person("service");
    const people = await lead.json("/api/training/people?machine=9122MB&track=operator");
    const pat = people.data.people.find((x: any) => x.name === "Pat Field");
    expect(pat).toMatchObject({ name: "Pat Field", done: 1, lessons: 1, complete: false });
    const sheet = await lead.json(`/api/training/sheet?machine=9122MB&track=operator&user=${pat.id}`);
    expect(sheet.data).toMatchObject({ person: "Pat Field", machine: "9122MB", done: 1 });
    expect((await tech.fetch(`/api/training/sheet?machine=9122MB&track=operator&user=${pat.id}`)).status).toBe(200);
    const other = await person("tech");
    expect((await other.fetch(`/api/training/sheet?machine=9122MB&track=operator&user=${pat.id}`)).status).toBe(403);
  });
});
