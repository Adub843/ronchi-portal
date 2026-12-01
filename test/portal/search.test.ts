import { describe, expect, it } from "vitest";
import { person } from "./helpers";

describe("search across the portal", () => {
  it("finds things by number or name, only in sections the person may see", async () => {
    const boss = await person("admin");
    await boss.json("/api/machines", { body: { serial: "RA7707", model: "Exacta", customer: "Findable Foods" } });
    const order = await boss.json("/api/parts-orders", { body: { customer: "Findable Foods", customer_po: "PO-FIND" } });
    await boss.json("/api/shipping", { body: { direction: "out", kind: "spare_parts", party: "Findable Foods", carrier: "ups", lines: [{ description: "Seal", qty: 1 }] } });
    const all = (await boss.json("/api/search?q=findable")).data.hits;
    expect(all.map((h: any) => h.kind)).toEqual(expect.arrayContaining(["machine", "parts_order", "shipment"]));
    expect(all.find((h: any) => h.kind === "parts_order").to).toBe(`/parts-orders/${order.data.id}`);
    expect((await boss.json("/api/search?q=RA7707")).data.hits[0]).toMatchObject({ kind: "machine", label: "RA7707" });
    // A field service engineer does not see parts orders, so none come back.
    const eng = (await (await person("tech")).json("/api/search?q=findable")).data.hits;
    expect(eng.some((h: any) => h.kind === "machine")).toBe(true);
    expect(eng.some((h: any) => h.kind === "parts_order")).toBe(false);
    // Too short, odd characters, signed out.
    expect((await boss.json("/api/search?q=f")).data.hits).toEqual([]);
    expect((await boss.json("/api/search?q=" + encodeURIComponent("100%_'\\"))).status).toBe(200);
    const { Browser } = await import("./helpers");
    expect((await new Browser().fetch("/api/search?q=findable")).status).toBe(401);
  });
});
