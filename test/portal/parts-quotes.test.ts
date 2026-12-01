// Parts quotes from the catalog (Aaron, 2026-11-29: "selecting a part right click add to quote that
// starts the quote then next right click add to quote goes to the same quote and that quote is stored
// as a draft until deleted each log in can have stored quotes ... The tech can then send it to Meagan").
import { describe, expect, it } from "vitest";
import { person } from "./helpers";

const add = (p: Awaited<ReturnType<typeof person>>, code: string, extra: Record<string, unknown> = {}) =>
  p.json("/api/parts-quotes/add", { body: { code, name: `Part ${code}`, qty: 1, machine: "4075MB", ...extra } });

describe("parts quotes", () => {
  it("the first Add to quote starts a draft and the next goes to the same draft", async () => {
    const tech = await person("tech");
    const a = await add(tech, "GF001111");
    expect(a.status).toBe(200);
    const b = await add(tech, "CA002222", { qty: 3 });
    expect(b.data.quote.id).toBe(a.data.quote.id);
    expect(b.data.quote.status).toBe("draft");
    expect(b.data.quote.lines.map((l: any) => [l.code, l.qty])).toEqual([["GF001111", 1], ["CA002222", 3]]);
    // The same part again adds to its quantity instead of a second row.
    const c = await add(tech, "gf001111", { qty: 2 });
    expect(c.data.quote.lines.find((l: any) => l.code === "GF001111").qty).toBe(3);
    expect(c.data.quote.lines).toHaveLength(2);
  });

  it("a quote started from a machine's parts list carries that machine's customer", async () => {
    const admin = await person("admin");
    await admin.json("/api/machines", { body: { serial: "5977MB", model: "EXACTA", customer: "Example Bottling" } });
    const tech = await person("tech");
    const a = await add(tech, "GF003333", { machine: "5977MB" });
    expect(a.data.quote.customer).toBe("Example Bottling");
    expect(a.data.quote.machine).toBe("5977MB");
  });

  it("each login keeps its own drafts until it deletes them", async () => {
    const tech = await person("tech");
    const other = await person("tech");
    const q = (await add(tech, "GF003333")).data.quote;
    const mine = (await tech.json("/api/parts-quotes")).data.quotes;
    expect(mine.map((x: any) => x.id)).toContain(q.id);
    expect(mine.find((x: any) => x.id === q.id).items).toBe(1);
    expect((await other.json("/api/parts-quotes")).data.quotes.map((x: any) => x.id)).not.toContain(q.id);
    expect((await other.json(`/api/parts-quotes/${q.id}`)).status).toBe(404);
    expect((await other.fetch(`/api/parts-quotes/${q.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await tech.fetch(`/api/parts-quotes/${q.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await tech.json("/api/parts-quotes")).data.quotes.map((x: any) => x.id)).not.toContain(q.id);
  });

  it("a new quote can be started by hand, becomes the current one, and the current one can be switched", async () => {
    const tech = await person("tech");
    const first = (await add(tech, "GF004444")).data.quote;
    const made = await tech.json("/api/parts-quotes", { body: { title: "Capper rebuild", customer: "Acme", machine: "3907TP" } });
    expect(made.status).toBe(200);
    expect(made.data.quote.current).toBe(true);
    expect((await add(tech, "CA005555")).data.quote.id).toBe(made.data.quote.id);
    expect((await tech.json(`/api/parts-quotes/${first.id}`, { method: "PATCH", body: { current: true } })).status).toBe(200);
    expect((await add(tech, "CA006666")).data.quote.id).toBe(first.id);
    const list = (await tech.json("/api/parts-quotes")).data.quotes;
    expect(list.filter((x: any) => x.current)).toHaveLength(1);
  });

  it("quantities and notes change, lines come off, and a quantity must be above zero", async () => {
    const tech = await person("tech");
    const q = (await add(tech, "GF007777")).data.quote;
    const line = q.lines[0].id;
    expect((await tech.json(`/api/parts-quotes/${q.id}/lines/${line}`, { method: "PATCH", body: { qty: 0 } })).status).toBe(400);
    const changed = await tech.json(`/api/parts-quotes/${q.id}/lines/${line}`, { method: "PATCH", body: { qty: 4, note: "urgent" } });
    expect(changed.data.quote.lines[0]).toMatchObject({ qty: 4, note: "urgent" });
    expect((await tech.json(`/api/parts-quotes/${q.id}`, { method: "PATCH", body: { title: "Line 4 spares", notes: "Call before shipping" } })).data.quote.title).toBe("Line 4 spares");
    expect((await tech.fetch(`/api/parts-quotes/${q.id}/lines/${line}`, { method: "DELETE" })).status).toBe(200);
    expect((await tech.json(`/api/parts-quotes/${q.id}`)).data.quote.lines).toHaveLength(0);
  });

  it("sending hands the quote to the people who handle quote requests, and it stops being a draft", async () => {
    const tech = await person("tech");
    const meagan = await person("scheduling", { name: "Meagan Test" });
    const empty = (await tech.json("/api/parts-quotes", { body: { title: "Empty" } })).data.quote;
    expect((await tech.json(`/api/parts-quotes/${empty.id}/send`, { body: {} })).status).toBe(400);
    const q = (await add(tech, "GF008888")).data.quote;
    // Nobody but the owner sees a draft, not even the people who handle quote requests.
    expect((await meagan.json(`/api/parts-quotes/${q.id}`)).status).toBe(404);
    const sent = await tech.json(`/api/parts-quotes/${q.id}/send`, { body: {} });
    expect(sent.status).toBe(200);
    expect(sent.data.quote.status).toBe("sent");
    expect(sent.data.sentTo).toContain("Meagan Test");
    // Meagan gets a notice that it arrived; the sender does not.
    expect((await meagan.json("/api/notices")).data.notices.find((n: any) => n.link === `/quotes/staff/${q.id}`)).toMatchObject({ kind: "quote_request", detail: { parts: 1 } });
    expect((await tech.json("/api/notices")).data.notices.filter((n: any) => n.kind === "quote_request")).toEqual([]);
    const inbox = (await meagan.json("/api/parts-quotes?inbox=1")).data.quotes;
    expect(inbox.map((x: any) => x.id)).toContain(q.id);
    expect(inbox.find((x: any) => x.id === q.id).from).toBeTruthy();
    expect((await meagan.json(`/api/parts-quotes/${q.id}`)).data.quote.lines).toHaveLength(1);
    // A sent quote is closed to changes by its owner, and the next Add to quote starts a new draft.
    expect((await add(tech, "GF009999")).data.quote.id).not.toBe(q.id);
    expect((await tech.json(`/api/parts-quotes/${q.id}/lines/${q.lines[0].id}`, { method: "PATCH", body: { qty: 9 } })).status).toBe(409);
    // The person handling it moves it along.
    expect((await meagan.json(`/api/parts-quotes/${q.id}/status`, { method: "PATCH", body: { status: "quoted" } })).data.quote.status).toBe("quoted");
    expect((await tech.json(`/api/parts-quotes/${q.id}/status`, { method: "PATCH", body: { status: "closed" } })).status).toBe(403);
    expect((await tech.json("/api/parts-quotes?inbox=1")).status).toBe(403);
  });

  it("never carries a dollar amount", async () => {
    const tech = await person("tech");
    const q = (await add(tech, "GF010101", { price: 12.5, unit_cost: 9 })).data.quote;
    const text = JSON.stringify((await tech.json(`/api/parts-quotes/${q.id}`)).data);
    expect(text).not.toMatch(/price|cost|\$/i);
  });
});
