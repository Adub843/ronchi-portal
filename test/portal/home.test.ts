import { describe, expect, it } from "vitest";
import { person } from "./helpers";

describe("home page counts", () => {
  it("gives each person only the numbers for sections their access shows", async () => {
    const meagan = await person("scheduling");
    await meagan.json("/api/shipping", { body: { direction: "out", kind: "spare_parts", party: "Home Count Co", carrier: "ups", lines: [{ description: "Seal", qty: 1 }] } });
    const got = (await meagan.json("/api/home/counts")).data.counts;
    expect(got.shipOut).toBeGreaterThan(0);
    expect(got).toHaveProperty("jobs");
    // A field service engineer sees jobs but no order or sales numbers.
    const eng = (await (await person("tech")).json("/api/home/counts")).data.counts;
    expect(eng).toHaveProperty("myJobs");
    expect(eng).not.toHaveProperty("partsOrders");
    expect((await new (await import("./helpers")).Browser().fetch("/api/home/counts")).status).toBe(401);
  });
});
