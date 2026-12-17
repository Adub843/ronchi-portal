// Machine registry. Every machine has one page; later steps hang manuals,
// service reports, boards, orders and remote sessions off it.
import { Hono } from "hono";
import { randomId } from "../../shared/crypto";
import { parseCsv } from "../../shared/change-parts";
import { MACHINE_NUMBER, highestMachineFirst } from "../../shared/machine-number";
import type { AppEnv } from "../env";
import { audit, now } from "../lib/db";
import { body, fail, mustStr, requirePerm, str, has } from "../lib/http";

export const machines = new Hono<AppEnv>();


machines.get("/", async (c) => {
  requirePerm(c, "machines.view");
  const q = (c.req.query("q") ?? "").trim().slice(0, 100);
  const like = `%${q.replace(/[%_\\]/g, (m) => "\\" + m)}%`;
  const { results } = await c.env.DB.prepare(
    `SELECT id, serial, model, customer, site, updated_at FROM machines
      WHERE ? = '' OR serial LIKE ? ESCAPE '\\' OR model LIKE ? ESCAPE '\\' OR customer LIKE ? ESCAPE '\\' OR site LIKE ? ESCAPE '\\'
      ORDER BY ${highestMachineFirst("serial")} LIMIT 5000`,
  ).bind(q, like, like, like, like).all();
  return c.json({ machines: results });
});

machines.get("/:id", async (c) => {
  requirePerm(c, "machines.view");
  const m = await c.env.DB.prepare("SELECT * FROM machines WHERE id = ?").bind(c.req.param("id")).first();
  if (!m) fail(404, "Not found.");
  const boards = await c.env.DB.prepare("SELECT id, name FROM boards WHERE machine_id = ? AND archived_at IS NULL").bind(c.req.param("id")).all();
  // Change-part orders for this machine, only for people who may see orders.
  const orders = has(c.get("user"), "orders.view")
    ? (await c.env.DB.prepare("SELECT id, part, status, ship_date, updated_at FROM cp_orders WHERE instr(upper(machine), ?) > 0 AND phase = 'order' AND removed_at IS NULL ORDER BY updated_at DESC").bind(m.serial).all()).results
    : null;
  // The rest of the portal's record for this machine, each part only for people allowed to see it:
  // its jobs (the workbook's work orders), knowledge-base notes and the parts catalog.
  const u = c.get("user");
  const db = c.env.DB;
  const serial = String(m.serial);
  const [jobs, notes, catalog] = await Promise.all([
    has(u, "jobs.view")
      ? db.prepare("SELECT id, job_number, customer, status, first_day, last_day FROM jobs WHERE machine = ? COLLATE NOCASE AND status != 'cancelled' ORDER BY first_day IS NULL, first_day DESC LIMIT 100").bind(serial).all().then((r) => r.results)
      : null,
    has(u, "kb.view")
      ? db.prepare("SELECT id, code, kind, title, updated_at FROM kb_articles WHERE serial = ? COLLATE NOCASE AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 50").bind(serial).all().then((r) => r.results)
      : null,
    has(u, "catalog.view")
      ? db.prepare("SELECT COUNT(*) AS sheets FROM catalog_sheets WHERE machine_id = ?").bind(m.id).first<{ sheets: number }>().then((r) => ({ sheets: r?.sheets ?? 0 }))
      : null,
  ]);
  // Spare parts orders for this machine, only for people who may see parts orders.
  const partsOrders = has(u, "partsorders.view")
    ? (await db.prepare("SELECT id, 'P-' || seq AS number, customer, status, customer_po, updated_at FROM parts_orders WHERE machine = ? AND removed_at IS NULL ORDER BY updated_at DESC LIMIT 100").bind(serial.toUpperCase()).all()).results
    : undefined;
  // Past service projects kept in SharePoint, for people who may see jobs. Matched on the machine
  // number without its type letters, because the old folder names often leave them off.
  const service = has(u, "jobs.view")
    ? (await db.prepare("SELECT id, customer, project_no, year, title, reports, sharepoint_url FROM service_history WHERE instr(machines, ?) > 0 ORDER BY year IS NULL, year DESC, project_no DESC LIMIT 200").bind(` ${machineKey(serial)} `).all()).results
    : null;
  // The written service reports for this machine: those that name it, and those filed under one of
  // its service projects.
  const projectNos = (service ?? []).map((r) => (r as { project_no: string | null }).project_no).filter((x): x is string => !!x).slice(0, 80);
  const serviceReports = has(u, "jobs.view")
    ? (await db.prepare(
        `SELECT id, project_no, year, requested, performed, follow_up, sharepoint_url FROM service_reports
          WHERE instr(machines, ?) > 0${projectNos.length ? ` OR (machines = '' AND project_no IN (${projectNos.map(() => "?").join(",")}))` : ""}
          ORDER BY year IS NULL, year DESC, project_no DESC LIMIT 200`,
      ).bind(` ${machineKey(serial)} `, ...projectNos).all()).results
    : null;
  // This machine's own software backups (a software package that carries its number), for people who may download software.
  const software = has(u, "software.view")
    ? (await db.prepare(
        `SELECT p.id, p.name, p.description, COUNT(f.id) AS files, COALESCE(SUM(f.size), 0) AS size FROM software_packages p
           LEFT JOIN software_files f ON f.package_id = p.id AND f.deleted_at IS NULL AND f.ready_at IS NOT NULL
          WHERE p.machine = ? AND p.archived_at IS NULL GROUP BY p.id`,
      ).bind(serial.toUpperCase()).all()).results
    : null;
  return c.json({ machine: m, boards: boards.results, orders, jobs, notes, catalog, partsOrders, service, serviceReports, software });
});

/** A machine number without its type letters: 4005MB and #4005 are the same machine. */
function machineKey(serial: string): string {
  const s = serial.trim().toUpperCase();
  return (/^RA\d{4}/.exec(s) ?? /^\d{3,4}/.exec(s) ?? [s])[0];
}

function fields(b: Record<string, unknown>) {
  return {
    model: str(b.model, 100),
    customer: str(b.customer, 200),
    site: str(b.site, 200),
    notes: str(b.notes, 5000),
    sharepoint_url: (() => {
      const u = str(b.sharepointUrl, 1000);
      if (u && !/^https:\/\/[a-z0-9-]+\.sharepoint\.com\//i.test(u)) fail(400, "The SharePoint link must start with https://<company>.sharepoint.com/");
      return u;
    })(),
  };
}

machines.post("/", async (c) => {
  const u = requirePerm(c, "machines.add");
  const b = await body(c);
  const serial = mustStr(b.serial, 20, "Machine number").toUpperCase();
  if (!MACHINE_NUMBER.test(serial)) fail(400, "Machine numbers look like 3069MB or RA1018.");
  const f = fields(b);
  const id = randomId();
  const t = now();
  try {
    await c.env.DB.prepare("INSERT INTO machines (id, serial, model, customer, site, notes, sharepoint_url, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(id, serial, f.model, f.customer, f.site, f.notes, f.sharepoint_url, t, t)
      .run();
  } catch {
    fail(409, `Machine ${serial} is already in the registry.`);
  }
  await audit(c.env.DB, { userId: u.id, action: "machine.create", targetType: "machine", targetId: id, detail: { serial }, ip: c.get("ip") });
  return c.json({ id });
});

machines.patch("/:id", async (c) => {
  const u = requirePerm(c, "machines.edit");
  const id = c.req.param("id");
  const before = await c.env.DB.prepare("SELECT * FROM machines WHERE id = ?").bind(id).first();
  if (!before) fail(404, "Not found.");
  const b = await body(c);
  // Someone else saved this machine after this person opened it: don't overwrite their change.
  if (typeof b.updated_at === "string" && b.updated_at !== before.updated_at) fail(409, "Someone else changed this machine while you were editing. Reload to see their change, then edit again.");
  const all = fields(b);
  // Only the fields that were sent change; a field left out keeps what it had.
  const sent: Record<string, string> = { model: "model", customer: "customer", site: "site", notes: "notes", sharepointUrl: "sharepoint_url" };
  const f = Object.fromEntries(Object.entries(sent).filter(([k]) => k in b).map(([, col]) => [col, all[col as keyof typeof all]]));
  const cols = Object.keys(f);
  if (!cols.length) return c.json({ ok: true });
  // Only lands if nobody saved in between (two saves at the same moment: the second is told to reload).
  const r = await c.env.DB.prepare(`UPDATE machines SET ${cols.map((k) => `${k} = ?`).join(", ")}, updated_at = ? WHERE id = ? AND updated_at = ?`)
    .bind(...cols.map((k) => f[k] ?? null), now(), id, before.updated_at)
    .run();
  if (!r.meta.changes) fail(409, "Someone else changed this machine while you were editing. Reload to see their change, then edit again.");
  await audit(c.env.DB, { userId: u.id, action: "machine.update", targetType: "machine", targetId: id, detail: { before, after: f }, ip: c.get("ip") });
  return c.json({ ok: true });
});

/**
 * Add many machines at once from a CSV file (columns: machine, model, customer, site, sharepoint,
 * notes; the header names can vary). Without confirm it only answers with what it found. A machine
 * already in the registry is never overwritten: only its empty fields are filled in.
 */
machines.post("/import", async (c) => {
  // It adds machines and fills in empty fields on existing ones, so it takes both permissions.
  requirePerm(c, "machines.add");
  const u = requirePerm(c, "machines.edit");
  const b = await body(c);
  if (typeof b.csv !== "string" || !b.csv.trim()) fail(400, "Choose a CSV file to import.");
  if (b.csv.length > 2_000_000) fail(400, "That file is too big (limit 2 MB).");
  const table = parseCsv(b.csv).filter((r) => r.some((x) => x.trim()));
  const head = (table.shift() ?? []).map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.some((n) => h === n || h.startsWith(n)));
  const at = {
    serial: col("machine", "serial", "number"), model: col("model", "type"), customer: col("customer"),
    site: col("site", "line", "plant"), sharepoint_url: col("sharepoint", "link", "folder"), notes: col("notes", "what"),
  };
  if (at.serial < 0) fail(400, "The file needs a column named Machine.");
  const cell = (r: string[], i: number, max: number) => (i >= 0 ? (r[i] ?? "").trim().slice(0, max) || null : null);
  const bad: string[] = [];
  const rows = new Map<string, { serial: string; model: string | null; customer: string | null; site: string | null; sharepoint_url: string | null; notes: string | null }>();
  for (const r of table) {
    const serial = (cell(r, at.serial, 20) ?? "").toUpperCase();
    if (!MACHINE_NUMBER.test(serial)) { if (serial) bad.push(serial); continue; }
    const link = cell(r, at.sharepoint_url, 1000);
    rows.set(serial, {
      serial, model: cell(r, at.model, 100), customer: cell(r, at.customer, 200), site: cell(r, at.site, 200),
      sharepoint_url: link && /^https:\/\/[a-z0-9-]+\.sharepoint\.com\//i.test(link) ? link : null, notes: cell(r, at.notes, 5000),
    });
  }
  const { results: have } = await c.env.DB.prepare("SELECT serial FROM machines").all<{ serial: string }>();
  const known = new Set(have.map((h) => h.serial.toUpperCase()));
  const list = [...rows.values()];
  const adding = list.filter((r) => !known.has(r.serial));
  const summary = { found: list.length, adding: adding.length, updating: list.length - adding.length, notMachines: bad.slice(0, 30) };
  if (b.confirm !== true) return c.json(summary);
  const t = now();
  const ins = c.env.DB.prepare("INSERT INTO machines (id, serial, model, customer, site, notes, sharepoint_url, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)");
  const fill = c.env.DB.prepare(
    `UPDATE machines SET model = COALESCE(model, ?), customer = COALESCE(customer, ?), site = COALESCE(site, ?),
            notes = COALESCE(notes, ?), sharepoint_url = COALESCE(sharepoint_url, ?), updated_at = ? WHERE serial = ? COLLATE NOCASE`,
  );
  const stmts = list.map((r) => known.has(r.serial)
    ? fill.bind(r.model, r.customer, r.site, r.notes, r.sharepoint_url, t, r.serial)
    : ins.bind(randomId(), r.serial, r.model, r.customer, r.site, r.notes, r.sharepoint_url, t, t));
  for (let i = 0; i < stmts.length; i += 50) await c.env.DB.batch(stmts.slice(i, i + 50));
  await audit(c.env.DB, { userId: u.id, action: "machine.import", targetType: "machine", detail: { added: adding.length, filled: summary.updating }, ip: c.get("ip") });
  return c.json({ ...summary, imported: adding.length });
});

/**
 * Bring in past service projects from SharePoint: one row per project folder, with the machines it
 * names. Sending the same folder again updates it, so a list can be sent twice safely.
 */
machines.post("/service-history/import", async (c) => {
  requirePerm(c, "machines.add");
  const u = requirePerm(c, "machines.edit");
  const b = await body(c);
  if (!Array.isArray(b.rows) || !b.rows.length) fail(400, "There is nothing to import.");
  if (b.rows.length > 1000) fail(400, "Import up to 1000 service projects at a time.");
  const t = now();
  const put = c.env.DB.prepare(
    `INSERT INTO service_history (id, customer, project_no, year, title, machines, reports, sharepoint_url, created_at) VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(sharepoint_url) DO UPDATE SET customer = excluded.customer, project_no = excluded.project_no, year = excluded.year,
       title = excluded.title, machines = excluded.machines, reports = excluded.reports`,
  );
  const stmts = (b.rows as unknown[]).map((raw, i) => {
    if (!raw || typeof raw !== "object") fail(400, `Row ${i + 1} is not a service project.`);
    const r = raw as Record<string, unknown>;
    const url = mustStr(r.url, 1000, "SharePoint link");
    if (!/^https:\/\/[a-z0-9-]+\.sharepoint\.com\//i.test(url)) fail(400, `Row ${i + 1}: the SharePoint link must start with https://<company>.sharepoint.com/`);
    const year = typeof r.year === "number" && r.year >= 1990 && r.year <= 2100 ? Math.round(r.year) : null;
    const reports = typeof r.reports === "number" && r.reports > 0 ? Math.min(Math.round(r.reports), 9999) : 0;
    const keys = (Array.isArray(r.machines) ? r.machines : [])
      .filter((x): x is string => typeof x === "string" && MACHINE_NUMBER.test(x.trim()))
      .map(machineKey);
    const machinesText = keys.length ? ` ${[...new Set(keys)].slice(0, 20).join(" ")} ` : "";
    return put.bind(randomId(), mustStr(r.customer, 200, "Customer"), str(r.project_no, 40), year, mustStr(r.title, 300, "Title"), machinesText, reports, url, t);
  });
  const before = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM service_history").first<{ n: number }>())?.n ?? 0;
  for (let i = 0; i < stmts.length; i += 50) await c.env.DB.batch(stmts.slice(i, i + 50));
  const after = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM service_history").first<{ n: number }>())?.n ?? 0;
  await audit(c.env.DB, { userId: u.id, action: "machine.service_history.import", targetType: "machine", detail: { sent: stmts.length, added: after - before }, ip: c.get("ip") });
  return c.json({ added: after - before, updated: stmts.length - (after - before), total: after });
});

/**
 * Bring in the written part of past service reports: what was asked, what was done and what is
 * left to do. Sending the same workbook again updates it. Text that carries a money amount is
 * refused, because service reports here never show amounts.
 */
machines.post("/service-reports/import", async (c) => {
  requirePerm(c, "machines.add");
  const u = requirePerm(c, "machines.edit");
  return c.json(await importServiceReports(c.env.DB, await body(c), { userId: u.id, ip: c.get("ip") }));
});

/** The import itself, shared by the route above and the PC loader (routes/catalog-loader.ts). */
export async function importServiceReports(db: D1Database, b: Record<string, unknown> | null, who: { userId: string | null; ip: string }) {
  if (!b || !Array.isArray(b.rows) || !b.rows.length) fail(400, "There is nothing to import.");
  if (b.rows.length > 200) fail(400, "Import up to 200 service reports at a time.");
  const t = now();
  const put = db.prepare(
    `INSERT INTO service_reports (id, project_no, year, machines, requested, performed, follow_up, sharepoint_url, created_at) VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(sharepoint_url) DO UPDATE SET project_no = excluded.project_no, year = excluded.year, machines = excluded.machines,
       requested = excluded.requested, performed = excluded.performed, follow_up = excluded.follow_up`,
  );
  const text = (v: unknown, i: number): string => {
    const s = typeof v === "string" ? v.trim().slice(0, 20000) : "";
    if (/[$€£]\s?\d|\d\s?(?:USD|EUR|dollars)\b/i.test(s)) fail(400, `Row ${i + 1}: the text carries a money amount. Take it out and send it again.`);
    return s;
  };
  const stmts = (b.rows as unknown[]).map((raw, i) => {
    if (!raw || typeof raw !== "object") fail(400, `Row ${i + 1} is not a service report.`);
    const r = raw as Record<string, unknown>;
    const url = mustStr(r.url, 1000, "SharePoint link");
    if (!/^https:\/\/[a-z0-9-]+\.sharepoint\.com\//i.test(url)) fail(400, `Row ${i + 1}: the SharePoint link must start with https://<company>.sharepoint.com/`);
    const year = typeof r.year === "number" && r.year >= 1990 && r.year <= 2100 ? Math.round(r.year) : null;
    const keys = (Array.isArray(r.machines) ? r.machines : [])
      .filter((x): x is string => typeof x === "string" && MACHINE_NUMBER.test(x.trim()))
      .map(machineKey);
    const machinesText = keys.length ? ` ${[...new Set(keys)].slice(0, 20).join(" ")} ` : "";
    const requested = text(r.requested, i), performed = text(r.performed, i), followUp = text(r.follow_up, i);
    if (!requested && !performed && !followUp) fail(400, `Row ${i + 1}: the report has no text.`);
    return put.bind(randomId(), str(r.project_no, 40), year, machinesText, requested, performed, followUp, url, t);
  });
  const before = (await db.prepare("SELECT COUNT(*) AS n FROM service_reports").first<{ n: number }>())?.n ?? 0;
  for (let i = 0; i < stmts.length; i += 25) await db.batch(stmts.slice(i, i + 25));
  const after = (await db.prepare("SELECT COUNT(*) AS n FROM service_reports").first<{ n: number }>())?.n ?? 0;
  await audit(db, { userId: who.userId, action: "machine.service_reports.import", targetType: "machine", detail: { sent: stmts.length, added: after - before }, ip: who.ip });
  return { added: after - before, updated: stmts.length - (after - before), total: after };
}
