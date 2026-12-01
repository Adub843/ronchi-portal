import { describe, expect, it } from "vitest";
import { person } from "./helpers";

describe("notices", () => {
  it("tells an engineer they were put on a job, and only them; reading it clears it", async () => {
    const meagan = await person("scheduling");
    const eng = await person("tech");
    const other = await person("tech");
    const me = (await eng.json("/api/auth/me")).data.user;
    const job = await meagan.json("/api/jobs", { body: { job_number: "NTC-1", customer: "Notice Co", techIds: [me.id], notify: false } });
    expect(job.status).toBe(200);
    const got = (await eng.json("/api/notices")).data;
    expect(got.unread).toBe(1);
    expect(got.notices[0]).toMatchObject({ kind: "job_assigned", detail: { job: "NTC-1", customer: "Notice Co" }, link: `/jobs/${job.data.id}`, read: false });
    expect((await other.json("/api/notices")).data.unread).toBe(0);
    expect((await meagan.json("/api/notices")).data.unread).toBe(0); // never for the person who did it
    expect((await eng.json("/api/notices/new")).data.notices).toHaveLength(1);
    // Someone else cannot mark it read.
    await other.json("/api/notices/read", { body: { id: got.notices[0].id } });
    expect((await eng.json("/api/notices")).data.unread).toBe(1);
    await eng.json("/api/notices/read", { body: {} });
    expect((await eng.json("/api/notices")).data).toMatchObject({ unread: 0, notices: [{ read: true }] });
  });

  it("tells the person who made a parts order when someone else moves it a step", async () => {
    const maker = await person("sales");
    const boss = await person("admin");
    const made = await maker.json("/api/parts-orders", { body: { customer: "Notice Parts Co", status: "quoted", customer_po: "PO-77" } });
    expect(made.status).toBe(200);
    const o = (await boss.json(`/api/parts-orders/${made.data.id}`)).data.order;
    const mv = await boss.json(`/api/parts-orders/${made.data.id}`, { method: "PATCH", body: { revision: o.revision, status: "shipped", tracking: "1Z999" } });
    expect(mv.status, JSON.stringify(mv.data)).toBe(200);
    const got = (await maker.json("/api/notices")).data;
    expect(got.notices[0]).toMatchObject({ kind: "order_status", detail: { customer: "Notice Parts Co", status: "shipped" } });
    expect(JSON.stringify(got)).not.toMatch(/price|cost|\$/);
  });
});
