// Customer parts logins and their quote requests, managed from the staff portal.
// The data lives on the customer parts site (parts-db); every call here goes through the
// one-way door in lib/parts-site.ts. Nothing about customers' logins is kept in portal-db.
import { highestMachineFirst } from "../../shared/machine-number";
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { audit } from "../lib/db";
import { body, fail, requirePerm } from "../lib/http";
import { partsCall } from "../lib/parts-site";
import { sameCustomer } from "../../shared/customer-match";

export const customers = new Hono<AppEnv>();

// Changes sent to the parts site carry the staff id (by: u.id), never a staff name: parts-db must hold no
// staff names (README, "The wall"). The portal's own audit log says who it was.

const ID = /^[A-Za-z0-9_-]{8,40}$/;
const id = (v: string) => (ID.test(v) ? v : fail(404, "Not found."));

customers.get("/", async (c) => {
  requirePerm(c, "customers.manage");
  return c.json(await partsCall(c.env, "/companies"));
});

/**
 * The machines whose customer name in the machine list is this company. Those names came from the
 * SharePoint machine folders, so this is the SharePoint record of who owns which machine.
 */
async function machinesOf(db: D1Database, name: unknown): Promise<{ serial: string; model: string | null; customer: string }[]> {
  if (typeof name !== "string" || !name.trim()) return [];
  const { results } = await db.prepare(`SELECT serial, model, customer FROM machines WHERE customer IS NOT NULL AND customer <> '' ORDER BY ${highestMachineFirst("serial")}`)
    .all<{ serial: string; model: string | null; customer: string }>();
  return results.filter((m) => sameCustomer(name, m.customer)).slice(0, 500);
}

/** For a company that already exists: the machines the SharePoint records give it. Nothing is changed. */
customers.get("/machine-matches", async (c) => {
  requirePerm(c, "customers.manage");
  return c.json({ machines: await machinesOf(c.env.DB, c.req.query("name")) });
});

/** Add a company. Its machines are found in the machine list by customer name and assigned at once (Aaron, 2026-12-01). */
customers.post("/", async (c) => {
  const u = requirePerm(c, "customers.manage");
  const b = await body(c);
  const res = await partsCall(c.env, "/companies", { body: { name: b.name, by: u.id } });
  await audit(c.env.DB, { userId: u.id, action: "customer.company.create", targetType: "parts_company", targetId: res.id, ip: c.get("ip") });
  const found = await machinesOf(c.env.DB, b.name);
  let assigned: typeof found = [];
  if (found.length) {
    try {
      await partsCall(c.env, `/companies/${res.id}/machines`, { method: "PUT", body: { machines: found.map((m) => ({ serial: m.serial.toUpperCase(), label: null })), by: u.id } });
      assigned = found;
      await audit(c.env.DB, { userId: u.id, action: "customer.machines", targetType: "parts_company", targetId: res.id, detail: { serials: found.map((m) => m.serial), from: "machine list customer name" }, ip: c.get("ip") });
    } catch { /* the company is added; its machines can be set by hand */ }
  }
  return c.json({ ...res, assigned });
});

customers.patch("/:id", async (c) => {
  const u = requirePerm(c, "customers.manage");
  const b = await body(c);
  const res = await partsCall(c.env, `/companies/${id(c.req.param("id"))}`, { method: "PATCH", body: { name: b.name, status: b.status, modules: b.modules, by: u.id } });
  await audit(c.env.DB, { userId: u.id, action: "customer.company.update", targetType: "parts_company", targetId: c.req.param("id"), detail: { status: b.status, modules: b.modules }, ip: c.get("ip") });
  return c.json(res);
});

/** Set which machines a company sees. Only machine numbers in the portal's registry can be given. */
customers.put("/:id/machines", async (c) => {
  const u = requirePerm(c, "customers.manage");
  const b = await body(c);
  if (!Array.isArray(b.machines) || b.machines.length > 500) fail(400, "Send the list of machines.");
  const list = (b.machines as Record<string, unknown>[]).map((m) => ({ serial: String(m?.serial ?? "").trim().toUpperCase(), label: typeof m?.label === "string" ? m.label : null }));
  for (const m of list) {
    if (!(await c.env.DB.prepare("SELECT 1 FROM machines WHERE serial = ?").bind(m.serial).first())) fail(400, `${m.serial || "That machine"} isn't in the machine list.`);
  }
  const res = await partsCall(c.env, `/companies/${id(c.req.param("id"))}/machines`, { method: "PUT", body: { machines: list, by: u.id } });
  await audit(c.env.DB, { userId: u.id, action: "customer.machines", targetType: "parts_company", targetId: c.req.param("id"), detail: { serials: list.map((m) => m.serial) }, ip: c.get("ip") });
  return c.json(res);
});

/** A one-time sign-up link for a person at the company. Staff send it themselves. */
customers.post("/:id/invites", async (c) => {
  const u = requirePerm(c, "customers.invite");
  const b = await body(c);
  const res = await partsCall(c.env, `/companies/${id(c.req.param("id"))}/invites`, { body: { email: b.email, name: b.name, username: b.username, role: b.role, by: u.id } });
  await audit(c.env.DB, { userId: u.id, action: "customer.invite", targetType: "parts_company", targetId: c.req.param("id"), detail: { role: b.role }, ip: c.get("ip") });
  return c.json(res);
});

customers.patch("/users/:id", async (c) => {
  const u = requirePerm(c, "customers.invite");
  const b = await body(c);
  const res = await partsCall(c.env, `/users/${id(c.req.param("id"))}`, { method: "PATCH", body: { role: b.role, status: b.status, by: u.id } });
  await audit(c.env.DB, { userId: u.id, action: "customer.user.update", targetType: "parts_user", targetId: c.req.param("id"), detail: { role: b.role, status: b.status }, ip: c.get("ip") });
  return c.json(res);
});

customers.delete("/invites/:id", async (c) => {
  const u = requirePerm(c, "customers.invite");
  const res = await partsCall(c.env, `/invites/${id(c.req.param("id"))}`, { method: "DELETE" });
  await audit(c.env.DB, { userId: u.id, action: "customer.invite.cancel", targetType: "parts_invite", targetId: c.req.param("id"), ip: c.get("ip") });
  return c.json(res);
});

// ---------- Quote requests from customers ----------

export const quotes = new Hono<AppEnv>();

quotes.get("/", async (c) => {
  requirePerm(c, "quotes.manage");
  const status = c.req.query("status");
  const q = status && ["sent", "received", "quoted", "closed"].includes(status) ? `?status=${status}` : "";
  return c.json(await partsCall(c.env, `/quotes${q}`));
});

quotes.get("/:id", async (c) => {
  requirePerm(c, "quotes.manage");
  return c.json(await partsCall(c.env, `/quotes/${id(c.req.param("id"))}`));
});

quotes.patch("/:id", async (c) => {
  const u = requirePerm(c, "quotes.manage");
  const b = await body(c);
  const res = await partsCall(c.env, `/quotes/${id(c.req.param("id"))}`, { method: "PATCH", body: { status: b.status, by: u.id } });
  await audit(c.env.DB, { userId: u.id, action: "quote.status", targetType: "parts_quote", targetId: c.req.param("id"), detail: { status: b.status }, ip: c.get("ip") });
  return c.json(res);
});
