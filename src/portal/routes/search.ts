// One search box for the whole portal (portal check, item 11): a machine, customer, order, job,
// shipment, part or article by its number or name. Each kind is searched only for people whose
// access shows that section, and nothing here carries money.
import { highestMachineFirst } from "../../shared/machine-number";
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { has, requireUser } from "../lib/http";
import type { Permission } from "../lib/roles";

export const search = new Hono<AppEnv>();

type Hit = { kind: string; label: string; sub: string | null; to: string };

search.get("/", async (c) => {
  const u = requireUser(c);
  const q = (c.req.query("q") ?? "").trim().slice(0, 80);
  if (q.length < 2) return c.json({ q, hits: [] });
  const db = c.env.DB;
  const like = `%${q.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
  const L = "LIKE ? ESCAPE '\\'";
  // "P-1004" and "M-1004" find the order or deal by its number.
  const seq = /^[pm]-?(\d{1,9})$/i.exec(q)?.[1] ?? (/^\d{3,9}$/.test(q) ? q : null);
  const hits: Hit[] = [];
  const run = async (perm: Permission, kind: string, sql: string, args: unknown[], shape: (r: Record<string, any>) => Omit<Hit, "kind">) => {
    if (!has(u, perm)) return;
    try {
      const { results } = await db.prepare(sql).bind(...args).all<Record<string, any>>();
      for (const r of results) hits.push({ kind, ...shape(r) });
    } catch {
      /* one kind failing must not hide the others */
    }
  };
  const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ") || null;
  await Promise.all([
    run("machines.view", "machine", `SELECT id, serial, model, customer, site FROM machines WHERE serial ${L} OR model ${L} OR customer ${L} OR site ${L} ORDER BY ${highestMachineFirst("serial")} LIMIT 6`, [like, like, like, like],
      (r) => ({ label: r.serial, sub: join(r.model, r.customer, r.site), to: `/machines/${r.id}` })),
    run("jobs.view", "job", `SELECT id, job_number, customer, machine FROM jobs WHERE job_number ${L} OR customer ${L} OR machine ${L} ORDER BY updated_at DESC LIMIT 6`, [like, like, like],
      (r) => ({ label: r.job_number, sub: join(r.customer, r.machine), to: `/jobs/${r.id}` })),
    run("partsorders.view", "parts_order", `SELECT id, seq, customer, customer_po, machine FROM parts_orders WHERE removed_at IS NULL AND (customer ${L} OR customer_po ${L} OR machine ${L} OR seq = ?) ORDER BY updated_at DESC LIMIT 6`, [like, like, like, seq ?? -1],
      (r) => ({ label: `P-${r.seq}`, sub: join(r.customer, r.customer_po, r.machine), to: `/parts-orders/${r.id}` })),
    run("orders.view", "change_part", `SELECT id, customer, machine, part FROM cp_orders WHERE removed_at IS NULL AND (customer ${L} OR machine ${L} OR part ${L} OR customer_po ${L}) ORDER BY updated_at DESC LIMIT 6`, [like, like, like, like],
      (r) => ({ label: r.customer, sub: join(r.machine, r.part), to: `/change-parts/${r.id}` })),
    run("machinesales.view", "machine_deal", `SELECT id, seq, customer, title FROM machine_deals WHERE removed_at IS NULL AND (customer ${L} OR title ${L} OR seq = ?) ORDER BY updated_at DESC LIMIT 6`, [like, like, seq ?? -1],
      (r) => ({ label: `M-${r.seq}`, sub: join(r.customer, r.title), to: `/machine-sales/${r.id}` })),
    run("shipping.view", "shipment", `SELECT id, number, party, machine, reference FROM shipments WHERE removed_at IS NULL AND (number ${L} OR party ${L} OR tracking ${L} OR reference ${L} OR rma_number ${L}) ORDER BY updated_at DESC LIMIT 6`, [like, like, like, like, like],
      (r) => ({ label: r.number, sub: join(r.party, r.machine, r.reference), to: `/shipping/${r.id}` })),
    run("inventory.view", "stock", `SELECT part_code, description, bin FROM stock_items WHERE part_code ${L} OR description ${L} ORDER BY part_code LIMIT 6`, [like, like],
      (r) => ({ label: r.part_code, sub: join(r.description, r.bin), to: `/inventory/${encodeURIComponent(r.part_code)}` })),
    run("kb.view", "article", `SELECT id, code, title FROM kb_articles WHERE archived_at IS NULL AND (code ${L} OR title ${L}) ORDER BY updated_at DESC LIMIT 6`, [like, like],
      (r) => ({ label: r.code, sub: r.title, to: `/kb/${r.id}` })),
  ]);
  const order = ["machine", "job", "parts_order", "change_part", "machine_deal", "shipment", "stock", "article"];
  hits.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  return c.json({ q, hits });
});
