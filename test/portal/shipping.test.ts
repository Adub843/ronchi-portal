import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { person } from "./helpers";

const year = new Date().getUTCFullYear();

const outgoing = (extra: Record<string, unknown> = {}) => ({
  direction: "out", kind: "spare_parts", party: "Acme Bottling", machine: "4110mb", reference: "PO 5521",
  address: "1 Main St\nPottstown, PA 19464", contact_name: "Dana Smith", contact_phone: "555-0100", contact_email: "dana@acme.test",
  carrier: "ups", service: "Ground", planned_date: "2026-12-01",
  packages: [{ type: "box", count: 2, weight: 14, length: 18, width: 12, height: 10 }],
  lines: [{ part_code: "R-10442", description: "Piston O-ring kit", qty: 4 }, { part_code: "R-2210", description: "Star wheel 38mm", qty: 1 }],
  ...extra,
});
const incoming = (extra: Record<string, unknown> = {}) => ({
  direction: "in", kind: "from_italy", party: "Ronchi Mario S.p.A.", reference: "IT-ORD-88", carrier: "forwarder", planned_date: "2026-12-10",
  lines: [{ part_code: "R-10442", description: "Piston O-ring kit", qty: 10 }, { part_code: "R-7781", description: "Capping head clutch", qty: 2 }],
  ...extra,
});

describe("shipping and receiving", () => {
  it("scheduling makes an outgoing shipment with a number, packages, a packing list and tracking links", async () => {
    const meagan = await person("scheduling");
    const r = await meagan.json("/api/shipping", { body: outgoing() });
    expect(r.status).toBe(200);
    expect(r.data.number).toMatch(new RegExp(`^SH-${year}-\\d{4}$`));
    const s = await meagan.json(`/api/shipping/${r.data.id}`);
    expect(s.data.shipment).toMatchObject({ direction: "out", kind: "spare_parts", status: "to_pack", party: "Acme Bottling", machine: "4110MB", carrier: "ups" });
    expect(s.data.shipment.packages).toHaveLength(1);
    expect(s.data.totals).toEqual({ pieces: 2, weight: 28 });
    expect(s.data.lines.map((l: any) => [l.line_no, l.part_code, l.qty])).toEqual([[1, "R-10442", 4], [2, "R-2210", 1]]);
    // A second one counts up.
    const r2 = await meagan.json("/api/shipping", { body: outgoing() });
    expect(Number(r2.data.number.slice(-4))).toBe(Number(r.data.number.slice(-4)) + 1);
  });

  it("every staff member can look, only shipping editors can change", async () => {
    const meagan = await person("scheduling");
    const tech = await person("tech");
    const billing = await person("billing");
    const r = await meagan.json("/api/shipping", { body: outgoing() });
    expect((await tech.json(`/api/shipping/${r.data.id}`)).status).toBe(200);
    expect((await tech.json("/api/shipping", { body: outgoing() })).status).toBe(403);
    expect((await billing.json(`/api/shipping/${r.data.id}`, { method: "PATCH", body: { revision: 1, status: "packed" } })).status).toBe(403);
    expect((await (await person("sales")).json("/api/shipping", { body: outgoing() })).status).toBe(200);
  });

  it("refuses a shipment without a customer or supplier, a wrong status, or nonsense packages", async () => {
    const m = await person("scheduling");
    expect((await m.json("/api/shipping", { body: outgoing({ party: "" }) })).status).toBe(400);
    expect((await m.json("/api/shipping", { body: outgoing({ direction: "sideways" }) })).status).toBe(400);
    expect((await m.json("/api/shipping", { body: outgoing({ kind: "from_italy" }) })).status).toBe(400);
    expect((await m.json("/api/shipping", { body: outgoing({ packages: [{ type: "box", count: -1 }] }) })).status).toBe(400);
    expect((await m.json("/api/shipping", { body: outgoing({ lines: [{ description: "", qty: 1 }] }) })).status).toBe(400);
    const r = await m.json("/api/shipping", { body: outgoing() });
    expect((await m.json(`/api/shipping/${r.data.id}`, { method: "PATCH", body: { revision: 1, status: "received" } })).status).toBe(400);
  });

  it("marking shipped stamps the ship date; two people editing at once can't overwrite each other", async () => {
    const m = await person("scheduling");
    const r = await m.json("/api/shipping", { body: outgoing() });
    const p = await m.json(`/api/shipping/${r.data.id}`, { method: "PATCH", body: { revision: 1, status: "shipped", tracking: "1Z999AA10123456784" } });
    expect(p.status).toBe(200);
    const s = await m.json(`/api/shipping/${r.data.id}`);
    expect(s.data.shipment.status).toBe("shipped");
    expect(s.data.shipment.shipped_date).toBe(new Date().toISOString().slice(0, 10));
    expect(s.data.tracking).toEqual([{ number: "1Z999AA10123456784", url: "https://www.ups.com/track?loc=en_US&tracknum=1Z999AA10123456784" }]);
    expect((await m.json(`/api/shipping/${r.data.id}`, { method: "PATCH", body: { revision: 1, notes: "late" } })).status).toBe(409);
    expect(s.data.history.length).toBeGreaterThanOrEqual(2);
  });

  it("receiving checks items in a bit at a time, notes where they went and any problem", async () => {
    const olivia = await person("scheduling");
    const r = await olivia.json("/api/shipping", { body: incoming() });
    expect(r.data.number).toMatch(new RegExp(`^RC-${year}-\\d{4}$`));
    let s = await olivia.json(`/api/shipping/${r.data.id}`);
    expect(s.data.shipment.status).toBe("expected");
    const [kit, clutch] = s.data.lines;
    const a = await olivia.json(`/api/shipping/${r.data.id}/receive`, { body: { revision: s.data.shipment.revision, lines: [{ id: kit.id, qty: 6, bin: "Shelf B3" }], problem: "short", problem_note: "Only 6 kits in the crate" } });
    expect(a.status).toBe(200);
    s = await olivia.json(`/api/shipping/${r.data.id}`);
    expect(s.data.shipment).toMatchObject({ status: "partly_received", problem: "short", problem_note: "Only 6 kits in the crate" });
    expect(s.data.shipment.shipped_date).toBe(new Date().toISOString().slice(0, 10)); // arrived today
    expect(s.data.lines[0]).toMatchObject({ qty_received: 6, bin: "Shelf B3" });
    // Receiving more than was expected is refused unless it's noted as extra.
    expect((await olivia.json(`/api/shipping/${r.data.id}/receive`, { body: { revision: s.data.shipment.revision, lines: [{ id: clutch.id, qty: 5 }] } })).status).toBe(400);
    await olivia.json(`/api/shipping/${r.data.id}/receive`, { body: { revision: s.data.shipment.revision, lines: [{ id: kit.id, qty: 4 }, { id: clutch.id, qty: 2, bin: "Cage 1" }] } });
    s = await olivia.json(`/api/shipping/${r.data.id}`);
    expect(s.data.shipment.status).toBe("received");
    expect(s.data.shipment.done_date).toBe(new Date().toISOString().slice(0, 10));
    expect(s.data.lines.map((l: any) => l.qty_received)).toEqual([10, 2]);
    // Outgoing shipments aren't received.
    const out = await olivia.json("/api/shipping", { body: outgoing() });
    expect((await olivia.json(`/api/shipping/${out.data.id}/receive`, { body: { revision: 1, lines: [] } })).status).toBe(400);
  });

  it("keeps the Italy details (mode, vessel, container, broker) and puts doubtful parts on quality hold", async () => {
    const m = await person("scheduling");
    const r = await m.json("/api/shipping", { body: incoming({ mode: "ocean", vessel: "MSC Aurora 2251W", container: "MSCU1234567", broker: "Example Customs", bol_number: "MEDU8877" }) });
    expect((await m.json("/api/shipping", { body: incoming({ mode: "rocket" }) })).status).toBe(400);
    let s = await m.json(`/api/shipping/${r.data.id}`);
    expect(s.data.shipment).toMatchObject({ mode: "ocean", vessel: "MSC Aurora 2251W", container: "MSCU1234567", broker: "Example Customs", bol_number: "MEDU8877" });
    const [kit] = s.data.lines;
    await m.json(`/api/shipping/${r.data.id}/receive`, { body: { revision: s.data.shipment.revision, lines: [{ id: kit.id, qty: 10, hold: true, hold_note: "Seals look cracked, ask Italy" }] } });
    s = await m.json(`/api/shipping/${r.data.id}`);
    expect(s.data.lines[0]).toMatchObject({ hold: 1, hold_note: "Seals look cracked, ask Italy" });
    const held = await m.json("/api/shipping?view=hold");
    expect(held.data.shipments.map((x: any) => x.id)).toContain(r.data.id);
    expect(held.data.counts.hold).toBeGreaterThan(0);
    // Clearing the hold
    const c = await m.json(`/api/shipping/${r.data.id}/lines/${kit.id}/hold`, { body: { revision: s.data.shipment.revision, hold: false } });
    expect(c.status).toBe(200);
    s = await m.json(`/api/shipping/${r.data.id}`);
    expect(s.data.lines[0].hold).toBe(0);
  });

  it("lists open work, and finds shipments by text, machine or what they're for", async () => {
    const m = await person("scheduling");
    const party = `Findme ${crypto.randomUUID().slice(0, 6)}`;
    const a = await m.json("/api/shipping", { body: outgoing({ party, machine: "4999XX" }) });
    await m.json("/api/shipping", { body: incoming({ party }) });
    const list = await m.json(`/api/shipping?q=${encodeURIComponent(party)}`);
    expect(list.data.shipments).toHaveLength(2);
    const outs = await m.json(`/api/shipping?direction=out&q=${encodeURIComponent(party)}`);
    expect(outs.data.shipments.map((s: any) => s.id)).toEqual([a.data.id]);
    expect(outs.data.shipments[0]).toMatchObject({ pieces: 2, lines: 2 });
    const byMachine = await m.json("/api/shipping?machine=4999xx");
    expect(byMachine.data.shipments.map((s: any) => s.id)).toEqual([a.data.id]);
    expect(list.data.counts).toMatchObject({ to_pack: expect.any(Number), expected: expect.any(Number) });
  });

  it("ties a shipment to a change-part order: shipping it fills the order's ship date and status", async () => {
    const sales = await person("sales");
    const o = await sales.json("/api/change-parts", { body: { customer: "Acme Bottling", machine: "4110MB", part: "38mm star wheel set", status: "Ready to ship" } });
    const pre = await sales.json(`/api/shipping/prefill?source=cp_order&id=${o.data.id}`);
    expect(pre.data).toMatchObject({ party: "Acme Bottling", machine: "4110MB", kind: "change_parts" });
    expect(pre.data.lines[0].description).toBe("38mm star wheel set");
    const r = await sales.json("/api/shipping", { body: outgoing({ ...pre.data, source_type: "cp_order", source_id: o.data.id }) });
    expect(r.status).toBe(200);
    await sales.json(`/api/shipping/${r.data.id}`, { method: "PATCH", body: { revision: 1, status: "shipped" } });
    const order = await sales.json(`/api/change-parts/${o.data.id}`);
    expect(order.data.order).toMatchObject({ status: "Shipped to customer", ship_date: new Date().toISOString().slice(0, 10) });
    const linked = await sales.json(`/api/shipping?link=cp_order:${o.data.id}`);
    expect(linked.data.shipments.map((s: any) => s.id)).toEqual([r.data.id]);
 
    // A later step (waiting on the customer's approval) isn't pulled back when another box ships.
    const cur = (await sales.json(`/api/change-parts/${o.data.id}`)).data.order;
    expect((await sales.json(`/api/change-parts/${o.data.id}`, { method: "PATCH", body: { revision: cur.revision, status: "Waiting on customer approval" } })).status).toBe(200);
    const r2 = await sales.json("/api/shipping", { body: outgoing({ ...pre.data, status: "shipped", source_type: "cp_order", source_id: o.data.id }) });
    expect(r2.status).toBe(200);
    expect((await sales.json(`/api/change-parts/${o.data.id}`)).data.order.status).toBe("Waiting on customer approval");
  });

  it("receiving a customer's sample bottles for a change-part order fills 'samples received'", async () => {
    const sales = await person("sales");
    const o = await sales.json("/api/change-parts", { body: { customer: "Acme Bottling", part: "Trigger cap chuck" } });
    const r = await sales.json("/api/shipping", { body: incoming({ kind: "samples", party: "Acme Bottling", source_type: "cp_order", source_id: o.data.id, lines: [{ description: "Sample bottles 500 ml", qty: 24 }] }) });
    const s = await sales.json(`/api/shipping/${r.data.id}`);
    await sales.json(`/api/shipping/${r.data.id}/receive`, { body: { revision: s.data.shipment.revision, lines: [{ id: s.data.lines[0].id, qty: 24 }] } });
    const order = await sales.json(`/api/change-parts/${o.data.id}`);
    expect(order.data.order.samples_received).toBe(new Date().toISOString().slice(0, 10));
  });

  it("prefills from a job (customer, machine, site address and contact) and refuses links to things that don't exist", async () => {
    const meagan = await person("scheduling");
    const job = await meagan.json("/api/jobs", { body: { job_number: `J-${crypto.randomUUID().slice(0, 6)}`, customer: "Example Foods", machine: "4222TP", location: "1200 Example Pkwy, Atlanta, GA", contact_name: "Lee", contact_phone: "555", work_days: [] } });
    const pre = await meagan.json(`/api/shipping/prefill?source=job&id=${job.data.id}`);
    expect(pre.data).toMatchObject({ party: "Example Foods", machine: "4222TP", address: "1200 Example Pkwy, Atlanta, GA", contact_name: "Lee" });
    expect((await meagan.json("/api/shipping/prefill?source=job&id=nope")).status).toBe(404);
    expect((await meagan.json("/api/shipping", { body: outgoing({ source_type: "job", source_id: "nope" }) })).status).toBe(400);
  });

  it("only fills in from an order or job the person may see", async () => {
    const sales = await person("sales");
    const meagan = await person("scheduling"); // can ship, but can't see change-part orders
    const o = await sales.json("/api/change-parts", { body: { customer: "Secret Bottling", part: "Neck guide" } });
    expect((await meagan.json(`/api/shipping/prefill?source=cp_order&id=${o.data.id}`)).status).toBe(403);
    const r = await sales.json("/api/shipping", { body: outgoing({ source_type: "cp_order", source_id: o.data.id }) });
    const tech = await person("tech");
    const s = await tech.json(`/api/shipping/${r.data.id}`);
    expect(s.data.source).toMatchObject({ type: "cp_order", open: false, label: null });
  });

  it("won't check items into a cancelled receipt, and a hold needs the current revision", async () => {
    const m = await person("scheduling");
    const r = await m.json("/api/shipping", { body: incoming() });
    let s = await m.json(`/api/shipping/${r.data.id}`);
    const line = s.data.lines[0];
    expect((await m.json(`/api/shipping/${r.data.id}/lines/${line.id}/hold`, { body: { revision: 99, hold: true } })).status).toBe(409);
    expect((await m.json(`/api/shipping/${r.data.id}/lines/${line.id}/hold`, { body: { revision: s.data.shipment.revision, hold: true } })).status).toBe(200);
    s = await m.json(`/api/shipping/${r.data.id}`);
    await m.json(`/api/shipping/${r.data.id}`, { method: "PATCH", body: { revision: s.data.shipment.revision, status: "cancelled" } });
    s = await m.json(`/api/shipping/${r.data.id}`);
    expect((await m.json(`/api/shipping/${r.data.id}/receive`, { body: { revision: s.data.shipment.revision, lines: [{ id: line.id, qty: 1 }] } })).status).toBe(400);
    // Outgoing items can't go on quality hold.
    const out = await m.json("/api/shipping", { body: outgoing() });
    const o = await m.json(`/api/shipping/${out.data.id}`);
    expect((await m.json(`/api/shipping/${out.data.id}/lines/${o.data.lines[0].id}/hold`, { body: { revision: 1, hold: true } })).status).toBe(400);
  });

  it("keeps a new order of the items", async () => {
    const m = await person("scheduling");
    const r = await m.json("/api/shipping", { body: outgoing() });
    const s = await m.json(`/api/shipping/${r.data.id}`);
    await m.json(`/api/shipping/${r.data.id}`, { method: "PATCH", body: { revision: 1, lines: [...s.data.lines].reverse() } });
    const after = await m.json(`/api/shipping/${r.data.id}`);
    expect(after.data.lines.map((l: any) => l.part_code)).toEqual(["R-2210", "R-10442"]);
  });

  it("keeps the ship-from address of the last outgoing shipment for the next one", async () => {
    const m = await person("scheduling");
    await m.json("/api/shipping", { body: outgoing({ origin: "Ronchi America\nDock 2" }) });
    const d = await m.json("/api/shipping/prefill");
    expect(d.data.origin).toBe("Ronchi America\nDock 2");
  });

  it("takes photos and papers, and an editor can remove a shipment (kept for the record)", async () => {
    const m = await person("scheduling");
    const r = await m.json("/api/shipping", { body: outgoing() });
    const form = new FormData();
    form.append("files", new File(["%PDF-1.4 signed bol"], "Signed BOL.pdf", { type: "application/pdf" }));
    const up = await m.form(`/api/shipping/${r.data.id}/files`, form);
    expect(up.status).toBe(200);
    const s = await m.json(`/api/shipping/${r.data.id}`);
    expect(s.data.files.map((f: any) => f.name)).toEqual(["Signed BOL.pdf"]);
    const file = await m.fetch(`/api/shipping/files/${s.data.files[0].id}`);
    expect(file.status).toBe(200);
    expect((await m.json(`/api/shipping/${r.data.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await m.json(`/api/shipping/${r.data.id}`)).status).toBe(404);
  });

  it("goes away for everyone but admins when the section is switched off", async () => {
    const admin = await person("admin");
    const m = await person("scheduling");
    await admin.json("/api/settings", { method: "PUT", body: { sections: { shipping: false } } });
    try {
      expect((await m.json("/api/shipping")).status).toBe(403);
      expect((await admin.json("/api/shipping")).status).toBe(200);
    } finally {
      await admin.json("/api/settings", { method: "PUT", body: { sections: { shipping: true } } });
    }
  });

  it("writes every change to the activity log", async () => {
    const m = await person("scheduling");
    const r = await m.json("/api/shipping", { body: outgoing() });
    const { results } = await env.DB.prepare("SELECT action FROM audit_log WHERE target_type = 'shipment' AND target_id = ?").bind(r.data.id).all();
    expect(results.map((x: any) => x.action)).toEqual(["shipment.create"]);
  });
});

describe("linking a shipment to an order", () => {
  it("needs permission to see that kind of order", async () => {
    const sales = await person("sales");
    const cp = await sales.json("/api/change-parts", { body: { customer: "Acme", part: "Star wheels", status: "Ready to ship" } });
    expect(cp.status, JSON.stringify(cp.data)).toBe(200);
    const body = { direction: "out", kind: "change_parts", party: "Acme", source_type: "cp_order", source_id: cp.data.id, status: "shipped", lines: [{ description: "Star wheels", qty: 1 }] };
    // Service ships things but can't see change-part orders, so it can't tie a shipment to one.
    const service = await person("service");
    expect((await service.json("/api/shipping", { body })).status).toBe(403);
    expect((await sales.json("/api/shipping", { body })).status).toBe(200);
  });
});

describe("orders waiting to ship", () => {
  it("lists confirmed parts orders and change-part orders with no shipment, ready ones first, and drops them once shipped", async () => {
    const sales = await person("sales");
    const ready = (await sales.json("/api/parts-orders", { body: { customer: "Waiting Ready Co", status: "ready", promised: "2026-12-05", lines: [{ part_code: "R-1", description: "Seal", qty: 3, unit_price: 99 }] } })).data;
    const sourcing = (await sales.json("/api/parts-orders", { body: { customer: "Waiting Sourcing Co", status: "sourcing", lines: [{ part_code: "R-2", description: "Valve", qty: 1 }] } })).data;
    const quoted = (await sales.json("/api/parts-orders", { body: { customer: "Waiting Quoted Co", status: "quoted", lines: [{ part_code: "R-3", description: "Nozzle", qty: 1 }] } })).data;
    const cp = (await sales.json("/api/change-parts", { body: { customer: "Waiting CP Co", part: "Star wheels 250 ml", status: "Ready to ship" } })).data;
    const before = await sales.json("/api/shipping/waiting");
    expect(before.status).toBe(200);
    const mine = (rows: any[]) => rows.filter((o) => o.customer.startsWith("Waiting "));
    expect(mine(before.data.orders).map((o: any) => [o.customer, o.ready])).toEqual([["Waiting Ready Co", true], ["Waiting CP Co", true], ["Waiting Sourcing Co", false]]); // ready first, dated before undated
    expect(mine(before.data.orders).some((o: any) => o.id === quoted.id)).toBe(false);
    // No money anywhere in the answer.
    expect(JSON.stringify(before.data)).not.toMatch(/price|cost|total|freight/i);
    const n0 = (await sales.json("/api/shipping")).data.counts.waiting;
    expect(n0).toBeGreaterThanOrEqual(2);

    // Start the shipment from the row: everything still to send comes filled in. Once made, the order leaves the list.
    const pre = await sales.json(`/api/shipping/prefill?source=parts_order&id=${ready.id}`);
    expect(pre.data.lines).toHaveLength(1);
    const made = await sales.json("/api/shipping", { body: { direction: "out", kind: "spare_parts", party: pre.data.party, source_type: "parts_order", source_id: ready.id, lines: pre.data.lines } });
    expect(made.status).toBe(200);
    expect((await sales.json("/api/shipping", { body: { direction: "out", kind: "change_parts", party: "Waiting CP Co", source_type: "cp_order", source_id: cp.id } })).status).toBe(200);
    const after = mine((await sales.json("/api/shipping/waiting")).data.orders);
    expect(after.map((o: any) => o.id)).toEqual([sourcing.id]);
    expect((await sales.json("/api/shipping")).data.counts.waiting).toBe(n0 - 2);
  });

  it("shows each person only the kinds of order their role may see", async () => {
    const sales = await person("sales");
    await sales.json("/api/parts-orders", { body: { customer: "Waiting Wall Co", status: "ready", lines: [{ part_code: "R-9", description: "Gasket", qty: 1 }] } });
    await sales.json("/api/change-parts", { body: { customer: "Waiting Wall CP", part: "Guides", status: "Ready to ship" } });
    const tech = await person("tech"); // sees shipping, not parts orders or change-part orders
    const t = await tech.json("/api/shipping/waiting");
    expect(t.status).toBe(200);
    expect(t.data.orders).toEqual([]);
    expect((await tech.json("/api/shipping")).data.counts.waiting).toBe(0);
    const meagan = await person("scheduling"); // parts orders yes, change-part orders no
    const kinds = new Set((await meagan.json("/api/shipping/waiting")).data.orders.map((o: any) => o.type));
    expect([...kinds]).toEqual(["parts_order"]);
  });
});

describe("customer returns and samples", () => {
  it("a customer return gets an RMA number, keeps the reason and the shipment it came from, and records what was decided", async () => {
    const m = await person("scheduling");
    const sent = (await m.json("/api/shipping", { body: outgoing() })).data;
    const r = await m.json("/api/shipping", { body: { direction: "in", kind: "return", party: "Acme Bottling", machine: "4110mb", return_reason: "Wrong star wheel size", return_of: sent.number.toLowerCase(), lines: [{ part_code: "R-2210", description: "Star wheel 38mm", qty: 1 }] } });
    expect(r.status).toBe(200);
    const one = (await m.json(`/api/shipping/${r.data.id}`)).data;
    expect(one.shipment.rma_number).toMatch(new RegExp(`^RMA-${year}-\\d{4}$`));
    expect(one.shipment).toMatchObject({ return_reason: "Wrong star wheel size", return_of: sent.number, return_outcome: null });
    expect(one.returnOf).toEqual({ id: sent.id, number: sent.number });
    // The next return counts up; a supplier delivery gets no RMA number.
    const r2 = await m.json("/api/shipping", { body: { direction: "in", kind: "return", party: "Beta Foods" } });
    const two = (await m.json(`/api/shipping/${r2.data.id}`)).data.shipment;
    expect(Number(two.rma_number.slice(-4))).toBe(Number(one.shipment.rma_number.slice(-4)) + 1);
    const sup = await m.json("/api/shipping", { body: incoming() });
    expect((await m.json(`/api/shipping/${sup.data.id}`)).data.shipment.rma_number).toBe(null);
    // Changed into a return later: it gets its number then.
    expect((await m.json(`/api/shipping/${sup.data.id}`, { method: "PATCH", body: { revision: 1, kind: "return" } })).status).toBe(200);
    expect((await m.json(`/api/shipping/${sup.data.id}`)).data.shipment.rma_number).toMatch(/^RMA-/);
    // What was decided.
    expect((await m.json(`/api/shipping/${r.data.id}`, { method: "PATCH", body: { revision: one.shipment.revision, return_outcome: "sideways" } })).status).toBe(400);
    expect((await m.json(`/api/shipping/${r.data.id}`, { method: "PATCH", body: { revision: one.shipment.revision, return_outcome: "replace" } })).status).toBe(200);
    expect((await m.json(`/api/shipping/${r.data.id}`)).data.shipment.return_outcome).toBe("replace");
    // Found by its RMA number in the list.
    const found = await m.json(`/api/shipping?q=${one.shipment.rma_number}`);
    expect(found.data.shipments.map((s: any) => s.id)).toEqual([r.data.id]);
  });

  it("samples keep where they are stored and a return or dispose by date, until marked returned or disposed of", async () => {
    const m = await person("scheduling");
    const r = await m.json("/api/shipping", { body: { direction: "in", kind: "samples", party: "Acme Bottling", sample_location: "Rack 3, bin C", sample_due: "2026-12-15" } });
    expect(r.status).toBe(200);
    expect((await m.json("/api/shipping", { body: { direction: "in", kind: "samples", party: "Acme", sample_due: "soon" } })).status).toBe(400);
    const row = (await m.json("/api/shipping?q=Acme%20Bottling&direction=in")).data.shipments.find((s: any) => s.id === r.data.id);
    expect(row).toMatchObject({ sample_due: "2026-12-15", sample_done: null });
    expect((await m.json(`/api/shipping/${r.data.id}`, { method: "PATCH", body: { revision: 1, sample_done: "kept" } })).status).toBe(400);
    expect((await m.json(`/api/shipping/${r.data.id}`, { method: "PATCH", body: { revision: 1, sample_done: "disposed" } })).status).toBe(200);
    expect((await m.json(`/api/shipping/${r.data.id}`)).data.shipment).toMatchObject({ sample_location: "Rack 3, bin C", sample_done: "disposed" });
  });

  it("this week lists open work planned up to the end day, late ones included, and nothing later or undated", async () => {
    const m = await person("scheduling");
    const mk = async (body: Record<string, unknown>) => (await m.json("/api/shipping", { body })).data.id as string;
    const late = await mk(outgoing({ party: "Week Late", planned_date: "2031-03-01" }));
    const inWeek = await mk(incoming({ party: "Week In", planned_date: "2031-03-08" }));
    const after = await mk(outgoing({ party: "Week After", planned_date: "2031-03-12" }));
    const undated = await mk(outgoing({ party: "Week Undated", planned_date: null }));
    const r = await m.json("/api/shipping?view=week&until=2031-03-10&q=Week");
    const ids = r.data.shipments.map((x: any) => x.id);
    expect(ids).toEqual([late, inWeek]);
    expect(ids).not.toContain(after);
    expect(ids).not.toContain(undated);
    expect((await m.fetch("/api/shipping?view=week")).status).toBe(400);
    expect((await m.fetch("/api/shipping?view=week&until=soon")).status).toBe(400);
  });

  it("commercial invoice: codes and origin for anyone who ships, values only for people who may see prices", async () => {
    const m = await person("scheduling"); // ships, sees no prices
    const boss = await person("admin");
    const r = await m.json("/api/shipping", { body: outgoing({ party: "Invoice Co" }) });
    const id = r.data.id;
    const [l1] = (await m.json(`/api/shipping/${id}`)).data.lines;
    // An admin fills in everything.
    expect((await boss.json(`/api/shipping/${id}/customs`, { method: "PUT", body: { incoterm: "dap", reason: "sale", lines: [{ line_id: l1.id, hs_code: "8422.90.9195", origin: "Italy", unit_value: 125.5 }] } })).status).toBe(200);
    const full = (await boss.json(`/api/shipping/${id}/customs`)).data;
    expect(full).toMatchObject({ mayPrice: true, customs: { incoterm: "DAP", reason: "sale", lines: [{ line_id: l1.id, hs_code: "8422.90.9195", origin: "Italy", unit_value: 125.5 }] } });
    // Someone without prices sees the codes, never the value, and saving does not wipe or change it.
    const seen = await m.fetch(`/api/shipping/${id}/customs`);
    const text = await seen.text();
    expect(text).not.toContain("125.5");
    expect(JSON.parse(text)).toMatchObject({ mayPrice: false, suggested: {}, customs: { lines: [{ hs_code: "8422.90.9195", unit_value: null }] } });
    expect((await m.json(`/api/shipping/${id}/customs`, { method: "PUT", body: { incoterm: "EXW", reason: "sale", lines: [{ line_id: l1.id, hs_code: "842290", origin: "Italy", unit_value: 1 }] } })).status).toBe(200);
    expect((await boss.json(`/api/shipping/${id}/customs`)).data.customs).toMatchObject({ incoterm: "EXW", lines: [{ hs_code: "842290", unit_value: 125.5 }] });
    // Checks.
    const bad = (body: Record<string, unknown>) => boss.fetch(`/api/shipping/${id}/customs`, { method: "PUT", body });
    expect((await bad({ lines: [{ line_id: l1.id, hs_code: "abc" }] })).status).toBe(400);
    expect((await bad({ lines: [{ line_id: "not-a-line" }] })).status).toBe(400);
    expect((await bad({ incoterm: "XYZ", lines: [] })).status).toBe(400);
    expect((await bad({ lines: [{ line_id: l1.id, unit_value: -1 }] })).status).toBe(400);
    const inc = await m.json("/api/shipping", { body: incoming() });
    expect((await boss.fetch(`/api/shipping/${inc.data.id}/customs`, { method: "PUT", body: { lines: [] } })).status).toBe(400);
    expect((await (await person("tech")).fetch(`/api/shipping/${id}/customs`, { method: "PUT", body: { lines: [] } })).status).toBe(403);
  });

  it("landed cost: shares freight, duty and fees over the lines by value, only for people who may see stock costs, and sets the part cost", async () => {
    const boss = await person("admin");
    const m = await person("scheduling"); // receives, sees no costs
    const r = await boss.json("/api/shipping", { body: incoming({ party: "Landed Co", lines: [{ part_code: "LC-A", description: "Valve", qty: 10 }, { part_code: "LC-B", description: "Seal", qty: 100 }] }) });
    const id = r.data.id;
    const [a, b] = (await boss.json(`/api/shipping/${id}`)).data.lines;
    for (const p of [`/api/shipping/${id}/costs`]) expect((await m.fetch(p)).status).toBe(403);
    expect((await m.fetch(`/api/shipping/${id}/costs`, { method: "PUT", body: { lines: [] } })).status).toBe(403);
    expect((await m.fetch(`/api/shipping/${id}/costs/apply`, { method: "POST", body: {} })).status).toBe(403);
    // Valve 10 x $90 = $900, Seal 100 x $1 = $100. $200 of extras: $180 to the valves, $20 to the seals.
    const put = await boss.json(`/api/shipping/${id}/costs`, { method: "PUT", body: { freight: 120, duty: 50, fees: 30, lines: [{ line_id: a.id, unit_cost: 90 }, { line_id: b.id, unit_cost: 1 }] } });
    expect(put.data.lines).toEqual([{ line_id: a.id, unit_cost: 90, landed: 108 }, { line_id: b.id, unit_cost: 1, landed: 1.2 }]);
    expect((await boss.json(`/api/shipping/${id}/costs`)).data.costs).toMatchObject({ freight: 120, duty: 50, fees: 30, applied_at: null });
    // Only parts already in Inventory get their cost set.
    await boss.json("/api/inventory/import", { body: { rows: [{ part_code: "LC-A", location: "LC1", qty: 1 }] } });
    const ap = await boss.json(`/api/shipping/${id}/costs/apply`, { method: "POST", body: {} });
    expect(ap.data).toMatchObject({ updated: 1, notInStock: 1 });
    expect((await boss.json("/api/inventory/part/LC-A")).data.item.unit_cost).toBe(108);
    // Checks.
    expect((await boss.fetch(`/api/shipping/${id}/costs`, { method: "PUT", body: { freight: -1, lines: [] } })).status).toBe(400);
    expect((await boss.fetch(`/api/shipping/${id}/costs`, { method: "PUT", body: { lines: [{ line_id: "nope", unit_cost: 1 }] } })).status).toBe(400);
    const outId = (await boss.json("/api/shipping", { body: outgoing() })).data.id;
    expect((await boss.fetch(`/api/shipping/${outId}/costs`, { method: "PUT", body: { lines: [] } })).status).toBe(400);
  });
});
