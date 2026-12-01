// The open-work numbers on the home page tiles (portal check, item 10). One request for all of them,
// each number only for people whose access shows that section. No money here.
import { Hono } from "hono";
import type { AppEnv } from "../env";
import { has, requireUser } from "../lib/http";

export const home = new Hono<AppEnv>();

home.get("/counts", async (c) => {
  const u = requireUser(c);
  const db = c.env.DB;
  const today = new Date().toISOString().slice(0, 10);
  const one = async (sql: string, ...args: unknown[]) => (await db.prepare(sql).bind(...args).first<{ n: number }>())?.n ?? 0;
  const out: Record<string, number> = {};
  const work: Promise<void>[] = [];
  const add = (key: string, p: Promise<number>) => work.push(p.then((n) => { out[key] = n; }));
  if (has(u, "jobs.view")) {
    add("jobs", one("SELECT COUNT(*) AS n FROM jobs j WHERE (j.last_day IS NULL OR j.last_day >= ?) AND j.status NOT IN ('done','cancelled')", today));
    add("myJobs", one("SELECT COUNT(*) AS n FROM jobs j WHERE (j.last_day IS NULL OR j.last_day >= ?) AND j.status NOT IN ('done','cancelled') AND j.id IN (SELECT job_id FROM job_techs WHERE user_id = ?)", today, u.id));
  }
  if (has(u, "partsorders.view")) add("partsOrders", one("SELECT COUNT(*) AS n FROM parts_orders WHERE removed_at IS NULL AND status NOT IN ('closed','lost','cancelled')"));
  if (has(u, "machinesales.view")) add("machineDeals", one("SELECT COUNT(*) AS n FROM machine_deals WHERE removed_at IS NULL AND stage NOT IN ('paid','lost')"));
  if (has(u, "shipping.view")) {
    add("shipOut", one("SELECT COUNT(*) AS n FROM shipments WHERE removed_at IS NULL AND direction = 'out' AND status NOT IN ('delivered','received','cancelled')"));
    add("shipIn", one("SELECT COUNT(*) AS n FROM shipments WHERE removed_at IS NULL AND direction = 'in' AND status NOT IN ('delivered','received','cancelled')"));
  }
  if (has(u, "inventory.view")) {
    add("stockParts", one("SELECT COUNT(*) AS n FROM stock_items WHERE active = 1"));
    add("stockLow", one("SELECT COUNT(*) AS n FROM stock_items i WHERE i.active = 1 AND i.reorder_point IS NOT NULL AND COALESCE((SELECT SUM(l.qty) FROM stock_levels l WHERE l.part_code = i.part_code), 0) <= i.reorder_point"));
  }
  await Promise.all(work);
  return c.json({ counts: out });
});
