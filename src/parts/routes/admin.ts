// The staff portal's door into the customer parts site. One way only: the portal calls in;
// the parts site has no way to call the portal or read the business store.
//
// Used for: publishing a machine's catalog, setting up customer companies, their machines and
// logins, and reading quote requests. Every call needs the publish key (Authorization: Bearer ...),
// whose SHA-256 is the ADMIN_KEY_HASH secret. With no secret set, all of /admin is switched off.
import { Hono } from "hono";
import { MACHINE_NUMBER, highestMachineFirst } from "../../shared/machine-number";
import { randomId, sameText, sha256Hex } from "../../shared/crypto";
import { cleanPartCode, SECTIONS } from "../../shared/catalog/model";
import type { PartsApp } from "../env";
import { audit, body, fail, mustStr, now, str } from "../lib/http";
import { createCustomerInvite, freeUsername, USERNAME, usernameTaken } from "./auth";

export const admin = new Hono<PartsApp>();

admin.use("*", async (c, next) => {
  const want = c.env.ADMIN_KEY_HASH;
  const got = /^Bearer (.{32,200})$/.exec(c.req.header("authorization") ?? "")?.[1];
  if (!want || !got || !sameText(await sha256Hex(got), want.toLowerCase())) {
    await audit(c.env.PARTS_DB, { action: "admin.refused", ip: c.get("ip") });
    fail(404, "Not found.");
  }
  await next();
});

const SERIAL = MACHINE_NUMBER;
const ID = /^[A-Za-z0-9_-]{8,40}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
const num = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : null);

// ---------- Companies, machines, logins ----------

admin.get("/companies", async (c) => {
  const { results: companies } = await c.env.PARTS_DB.prepare("SELECT id, name, status, created_at, show_alarms, show_training FROM companies ORDER BY name").all<{ id: string }>();
  const { results: users } = await c.env.PARTS_DB.prepare(
    `SELECT u.id, u.company_id, u.name, u.email, u.username, u.role, u.status, u.password_hash IS NOT NULL AS has_password, u.locked_until,
            MAX(COALESCE(u.last_sign_in_at, ''), COALESCE((SELECT MAX(last_used_at) FROM passkeys p WHERE p.user_id = u.id), '')) AS last_sign_in
       FROM users u ORDER BY u.name`,
  ).all<{ company_id: string }>();
  const { results: machines } = await c.env.PARTS_DB.prepare(
    `SELECT cm.company_id, cm.serial, cm.label, m.published_at FROM company_machines cm LEFT JOIN machines m ON m.serial = cm.serial ORDER BY ${highestMachineFirst("cm.serial")}`,
  ).all<{ company_id: string }>();
  const { results: invites } = await c.env.PARTS_DB.prepare(
    "SELECT id, company_id, name, email, username, role, expires_at FROM invites WHERE used_at IS NULL AND user_id IS NULL AND expires_at > ? ORDER BY created_at DESC",
  ).bind(now()).all<{ company_id: string }>();
  return c.json({
    companies: companies.map((co: any) => ({
      id: co.id, name: co.name, status: co.status, created_at: co.created_at,
      modules: { alarms: !!co.show_alarms, training: !!co.show_training },
      users: users.filter((u) => u.company_id === co.id).map((u: any) => ({ ...u, last_sign_in: u.last_sign_in || null, has_password: !!u.has_password })),
      machines: machines.filter((m) => m.company_id === co.id),
      invites: invites.filter((i) => i.company_id === co.id),
    })),
  });
});

admin.post("/companies", async (c) => {
  const b = await body(c);
  const id = randomId();
  const t = now();
  await c.env.PARTS_DB.prepare("INSERT INTO companies (id, name, status, created_at, updated_at) VALUES (?,?, 'active', ?,?)").bind(id, mustStr(b.name, 200, "Company name"), t, t).run();
  await audit(c.env.PARTS_DB, { companyId: id, action: "company.create", detail: { by: str(b.by, 100) } });
  return c.json({ id });
});

admin.patch("/companies/:id", async (c) => {
  const id = c.req.param("id");
  const b = await body(c);
  const co = await c.env.PARTS_DB.prepare("SELECT id, name, status, show_alarms, show_training FROM companies WHERE id = ?").bind(id).first<{ id: string; name: string; status: string; show_alarms: number; show_training: number }>();
  if (!co) fail(404, "Not found.");
  const status = b.status === "disabled" || b.status === "active" ? b.status : co.status;
  const mod = (b.modules && typeof b.modules === "object" ? b.modules : {}) as Record<string, unknown>;
  const flag = (v: unknown, old: number) => (typeof v === "boolean" ? (v ? 1 : 0) : old);
  const stmts = [c.env.PARTS_DB.prepare("UPDATE companies SET name = ?, status = ?, show_alarms = ?, show_training = ?, updated_at = ? WHERE id = ?")
    .bind(str(b.name, 200) ?? co.name, status, flag(mod.alarms, co.show_alarms), flag(mod.training, co.show_training), now(), id)];
  if (status === "disabled") stmts.push(c.env.PARTS_DB.prepare("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE company_id = ?)").bind(id));
  await c.env.PARTS_DB.batch(stmts);
  await audit(c.env.PARTS_DB, { companyId: id, action: "company.update", detail: { status, modules: { alarms: !!flag(mod.alarms, co.show_alarms), training: !!flag(mod.training, co.show_training) }, by: str(b.by, 100) } });
  return c.json({ ok: true });
});

/** Set exactly which machines a company owns. */
admin.put("/companies/:id/machines", async (c) => {
  const id = c.req.param("id");
  if (!(await c.env.PARTS_DB.prepare("SELECT 1 FROM companies WHERE id = ?").bind(id).first())) fail(404, "Not found.");
  const b = await body(c);
  if (!Array.isArray(b.machines) || b.machines.length > 500) fail(400, "Send the list of machines.");
  const list = (b.machines as unknown[]).map((m) => {
    const o = (m && typeof m === "object" ? m : {}) as Record<string, unknown>;
    const serial = String(o.serial ?? "").trim().toUpperCase();
    if (!SERIAL.test(serial)) fail(400, `"${serial}" isn't a machine number like 3651MB or RA1018.`);
    return { serial, label: str(o.label, 100) };
  });
  const t = now();
  await c.env.PARTS_DB.batch([
    c.env.PARTS_DB.prepare("DELETE FROM company_machines WHERE company_id = ?").bind(id),
    ...list.map((m) => c.env.PARTS_DB.prepare("INSERT OR IGNORE INTO company_machines (company_id, serial, label, added_at) VALUES (?,?,?,?)").bind(id, m.serial, m.label, t)),
  ]);
  await audit(c.env.PARTS_DB, { companyId: id, action: "company.machines", detail: { serials: list.map((m) => m.serial), by: str(b.by, 100) } });
  return c.json({ ok: true });
});

admin.post("/companies/:id/invites", async (c) => {
  const id = c.req.param("id");
  const co = await c.env.PARTS_DB.prepare("SELECT id FROM companies WHERE id = ? AND status = 'active'").bind(id).first();
  if (!co) fail(404, "Not found.");
  const b = await body(c);
  const email = mustStr(b.email, 254, "Email").toLowerCase();
  if (!EMAIL.test(email)) fail(400, "That email address doesn't look right.");
  const role = b.role === "buyer" ? "buyer" : "standard";
  const existing = await c.env.PARTS_DB.prepare("SELECT id, company_id, username FROM users WHERE email = ?").bind(email).first<{ id: string; company_id: string; username: string | null }>();
  if (existing && existing.company_id !== id) fail(409, "That email already has a login with another company.");
  const name = mustStr(b.name, 100, "Name");
  // The username: the one the person already has, the one staff typed, or one made from their name.
  let username = existing?.username ?? str(b.username, 40);
  if (username && !existing?.username) {
    if (!USERNAME.test(username)) fail(400, "A username is 3 to 40 letters or numbers. Dots, dashes and underscores are fine, spaces are not.");
    if (await usernameTaken(c.env.PARTS_DB, username, existing?.id)) fail(409, "That username is taken. Try another.");
  }
  username ??= await freeUsername(c.env.PARTS_DB, name, existing?.id);
  const link = await createCustomerInvite(c.env, { companyId: id, email, name, role, userId: existing?.id, username });
  await audit(c.env.PARTS_DB, { companyId: id, action: "invite.create", detail: { email, role, by: str(b.by, 100) } });
  return c.json({ link, username });
});

admin.patch("/users/:id", async (c) => {
  const id = c.req.param("id");
  const b = await body(c);
  const u = await c.env.PARTS_DB.prepare("SELECT id, company_id, role, status FROM users WHERE id = ?").bind(id).first<{ id: string; company_id: string; role: string; status: string }>();
  if (!u) fail(404, "Not found.");
  const role = b.role === "buyer" || b.role === "standard" ? b.role : u.role;
  const status = b.status === "disabled" || b.status === "active" ? b.status : u.status;
  const stmts = [c.env.PARTS_DB.prepare("UPDATE users SET role = ?, status = ?, updated_at = ? WHERE id = ?").bind(role, status, now(), id)];
  if (status === "disabled") stmts.push(c.env.PARTS_DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id));
  await c.env.PARTS_DB.batch(stmts);
  await audit(c.env.PARTS_DB, { userId: id, companyId: u.company_id, action: "user.update", detail: { role, status, by: str(b.by, 100) } });
  return c.json({ ok: true });
});

admin.delete("/invites/:id", async (c) => {
  await c.env.PARTS_DB.prepare("UPDATE invites SET expires_at = ? WHERE id = ? AND used_at IS NULL").bind(now(), c.req.param("id")).run();
  return c.json({ ok: true });
});

// ---------- Publishing a machine's catalog ----------

/**
 * Replace a machine's published catalog. The portal sends only catalog data: machine number,
 * model, drawings' titles and part tables, part names. Fields that aren't listed here are dropped.
 */
admin.post("/publish", async (c) => {
  const b = await body(c);
  const m = (b.machine ?? {}) as Record<string, unknown>;
  const serial = String(m.serial ?? "").toUpperCase();
  if (!SERIAL.test(serial)) fail(400, "Machine number missing.");
  if (!Array.isArray(b.sheets) || b.sheets.length > 2000) fail(400, "Sheets missing.");
  if (!Array.isArray(b.parts) || b.parts.length > 50000) fail(400, "Parts missing.");
  const t = now();
  const db = c.env.PARTS_DB;

  const sheets = (b.sheets as Record<string, unknown>[]).map((s, i) => {
    const id = String(s.id ?? "");
    if (!ID.test(id)) fail(400, "Bad sheet id.");
    const section = SECTIONS.includes(s.section as never) ? (s.section as string) : "machine";
    const rows = Array.isArray(s.rows) ? (s.rows as Record<string, unknown>[]) : [];
    if (rows.length > 2000) fail(400, "Too many rows on one sheet.");
    return {
      id, section, sort: i,
      parentId: typeof s.parentId === "string" && ID.test(s.parentId) ? s.parentId : null,
      grp: str(s.grp, 200), code: cleanPartCode(s.code), rev: str(s.rev, 4),
      title: str(s.title, 300) ?? "", titleIt: str(s.titleIt, 300) ?? "",
      imageW: num(s.imageW, 20000), imageH: num(s.imageH, 20000), modelSize: num(s.modelSize, 200_000_000),
      meshMap: s.meshMap && typeof s.meshMap === "object" ? JSON.stringify(s.meshMap).slice(0, 500_000) : null,
      rows: rows.map((r, j) => {
        const code = cleanPartCode(r.code);
        if (!code) fail(400, `Bad part code on sheet ${id}.`);
        const hs = Array.isArray(r.hotspots) ? (r.hotspots as Record<string, unknown>[]).slice(0, 50).map((h) => ({ x: num(h.x, 1) ?? 0, y: num(h.y, 1) ?? 0, w: num(h.w, 1) ?? 0, h: num(h.h, 1) ?? 0 })) : [];
        return { id: typeof r.id === "string" && ID.test(r.id) ? r.id : randomId(), pos: str(r.pos, 10) ?? "", code, qty: num(r.qty, 100000), unit: r.unit === "m" ? "m" : null, hotspots: JSON.stringify(hs), sort: j };
      }),
    };
  });
  const parts = (b.parts as Record<string, unknown>[]).map((p) => {
    const code = cleanPartCode(p.code);
    if (!code) fail(400, "Bad part code.");
    return { code, rev: str(p.rev, 4), nameEn: str(p.nameEn, 300) ?? "", nameIt: str(p.nameIt, 300) ?? "", maker: str(p.maker, 100), makerPn: str(p.makerPn, 100), wear: p.wear ? 1 : 0 };
  });

  // Drawings and models of sheets that are gone get deleted from storage too.
  const old = await db.prepare("SELECT id FROM sheets WHERE serial = ?").bind(serial).all<{ id: string }>();
  const keep = new Set(sheets.map((s) => s.id));
  const gone = old.results.map((r) => r.id).filter((id) => !keep.has(id));

  const stmts: D1PreparedStatement[] = [
    db.prepare("INSERT INTO machines (serial, model, published_at) VALUES (?,?,?) ON CONFLICT (serial) DO UPDATE SET model = excluded.model, published_at = excluded.published_at").bind(serial, str(m.model, 100), t),
    db.prepare("DELETE FROM sheet_rows WHERE sheet_id IN (SELECT id FROM sheets WHERE serial = ?)").bind(serial),
    db.prepare("DELETE FROM sheets WHERE serial = ?").bind(serial),
  ];
  for (const p of parts) {
    stmts.push(db.prepare(
      `INSERT INTO parts (code, rev, name_en, name_it, maker, maker_pn, wear) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT (code) DO UPDATE SET rev = excluded.rev, name_en = excluded.name_en, name_it = excluded.name_it, maker = excluded.maker, maker_pn = excluded.maker_pn, wear = excluded.wear`,
    ).bind(p.code, p.rev, p.nameEn, p.nameIt, p.maker, p.makerPn, p.wear));
  }
  for (const s of sheets) {
    stmts.push(db.prepare(
      "INSERT INTO sheets (id, serial, parent_id, section, grp, code, rev, title, title_it, sort, image_w, image_h, model_size, mesh_map) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ).bind(s.id, serial, s.parentId, s.section, s.grp, s.code, s.rev, s.title, s.titleIt, s.sort, s.imageW, s.imageH, s.modelSize, s.meshMap));
    for (const r of s.rows) {
      stmts.push(db.prepare("INSERT INTO sheet_rows (id, sheet_id, pos, code, qty, unit, hotspots, sort) VALUES (?,?,?,?,?,?,?,?)").bind(r.id, s.id, r.pos, r.code, r.qty, r.unit, r.hotspots, r.sort));
    }
  }
  // D1 runs a batch as one transaction: customers see the old catalog or the new one, never half.
  for (let i = 0; i < stmts.length; i += 5000) await db.batch(stmts.slice(i, i + 5000));
  if (gone.length) await c.env.PARTS_FILES.delete(gone.flatMap((id) => [`sheets/${id}/drawing`, `sheets/${id}/model.glb`]));
  await audit(db, { action: "catalog.publish", target: serial, detail: { sheets: sheets.length, parts: parts.length, by: str(b.by, 100) } });
  return c.json({ ok: true, sheets: sheets.length, parts: parts.length });
});

/** Upload one published drawing (WebP or PNG) or 3D model (GLB). */
admin.put("/files/sheets/:id/:file{drawing|model}", async (c) => {
  const id = c.req.param("id");
  if (!ID.test(id)) fail(400, "Bad sheet id.");
  const file = c.req.param("file");
  const type = (c.req.header("content-type") ?? "").split(";")[0]!.trim();
  const allowed = file === "model" ? ["model/gltf-binary"] : ["image/webp", "image/png"];
  if (!allowed.includes(type)) fail(400, "Wrong file type.");
  const bytes = await c.req.arrayBuffer();
  if (bytes.byteLength > (file === "model" ? 95 : 20) * 1024 * 1024) fail(413, "File too big.");
  await c.env.PARTS_FILES.put(`sheets/${id}/${file === "model" ? "model.glb" : "drawing"}`, bytes, { httpMetadata: { contentType: type } });
  return c.json({ ok: true });
});

/** Take a machine's catalog off the parts site (owners keep the machine on their list, with nothing in it). */
admin.delete("/machines/:serial", async (c) => {
  const serial = c.req.param("serial").toUpperCase();
  if (!SERIAL.test(serial)) fail(400, "Bad machine number.");
  const old = await c.env.PARTS_DB.prepare("SELECT id FROM sheets WHERE serial = ?").bind(serial).all<{ id: string }>();
  await c.env.PARTS_DB.batch([
    c.env.PARTS_DB.prepare("DELETE FROM sheet_rows WHERE sheet_id IN (SELECT id FROM sheets WHERE serial = ?)").bind(serial),
    c.env.PARTS_DB.prepare("DELETE FROM sheets WHERE serial = ?").bind(serial),
    c.env.PARTS_DB.prepare("DELETE FROM machines WHERE serial = ?").bind(serial),
  ]);
  if (old.results.length) await c.env.PARTS_FILES.delete(old.results.flatMap((r) => [`sheets/${r.id}/drawing`, `sheets/${r.id}/model.glb`]));
  await audit(c.env.PARTS_DB, { action: "catalog.unpublish", target: serial });
  return c.json({ ok: true });
});

// ---------- Alarm help and training ----------

const NOTE_ID = /^[a-f0-9]{16,64}$/;
const AREAS = ["Safety", "Use", "Format change", "Cleaning", "Maintenance", "Installation", "Decommissioning"];
const pageKey = (serial: string, page: number) => `howto/${serial}/p${String(page).padStart(4, "0")}.jpg`;

/** What is published for each machine. */
admin.get("/content", async (c) => {
  const { results } = await c.env.PARTS_DB.prepare("SELECT serial, alarms, howtos, lang, published_at FROM machine_content ORDER BY serial").all();
  return c.json({ machines: results });
});

/**
 * Replace a machine's published alarm help and how-tos. The portal sends only what a customer may
 * see; fields that aren't listed here are dropped. Page pictures arrive after, one call each.
 */
admin.post("/content/publish", async (c) => {
  const b = await body(c);
  const serial = String(b.serial ?? "").toUpperCase();
  if (!SERIAL.test(serial)) fail(400, "Machine number missing.");
  const db = c.env.PARTS_DB;
  const notes = Array.isArray(b.notes) ? (b.notes as Record<string, unknown>[]) : [];
  const alarms = Array.isArray(b.alarms) ? (b.alarms as unknown[]) : [];
  const howtos = Array.isArray(b.howtos) ? (b.howtos as Record<string, unknown>[]) : [];
  if (notes.length > 3000 || alarms.length > 3000 || howtos.length > 500) fail(400, "Too much for one machine.");
  const cut = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  const stmts: D1PreparedStatement[] = [
    db.prepare("DELETE FROM machine_alarms WHERE serial = ?").bind(serial),
    db.prepare("DELETE FROM machine_howtos WHERE serial = ?").bind(serial),
  ];
  const noteIds = new Set<string>();
  for (const n of notes) {
    if (typeof n?.id !== "string" || !NOTE_ID.test(n.id)) fail(400, "Bad note id.");
    noteIds.add(n.id);
    stmts.push(db.prepare(
      `INSERT INTO alarm_notes (id, title, description, consequence, causes, procedure) VALUES (?,?,?,?,?,?)
       ON CONFLICT (id) DO UPDATE SET title = excluded.title, description = excluded.description, consequence = excluded.consequence, causes = excluded.causes, procedure = excluded.procedure`,
    ).bind(n.id, cut(n.title, 200), cut(n.description, 4000), cut(n.consequence, 2000), cut(n.causes, 6000), cut(n.procedure, 8000)));
  }
  let alarmCount = 0;
  const seenCode = new Set<number>();
  for (const a of alarms) {
    const [code, msg, note] = Array.isArray(a) ? a : [];
    const t = cut(msg, 300);
    if (!Number.isInteger(code) || code < 0 || code > 99999 || !t || seenCode.has(code)) continue;
    seenCode.add(code);
    stmts.push(db.prepare("INSERT INTO machine_alarms (serial, code, text, note_id) VALUES (?,?,?,?)").bind(serial, code, t, typeof note === "string" && noteIds.has(note) ? note : null));
    alarmCount++;
  }
  const pages = new Set<number>();
  let howtoCount = 0;
  const seenId = new Set<string>();
  howtos.forEach((h, i) => {
    const id = typeof h?.id === "string" && NOTE_ID.test(h.id) ? h.id : null;
    const title = cut(h?.title, 160);
    const from = Number(h?.from), to = Number(h?.to);
    if (!id || seenId.has(id) || !title || !Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > 2000 || to - from > 20) return;
    seenId.add(id);
    for (let p = from; p <= to; p++) pages.add(p);
    stmts.push(db.prepare(
      `INSERT INTO machine_howtos (id, serial, title, area, skills, page_from, page_to, sort) VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT (id) DO UPDATE SET serial = excluded.serial, title = excluded.title, area = excluded.area, skills = excluded.skills, page_from = excluded.page_from, page_to = excluded.page_to, sort = excluded.sort`,
    ).bind(id, serial, title, AREAS.includes(String(h.area)) ? String(h.area) : "Use", cut(h.skills, 200), from, to, i));
    howtoCount++;
  });
  const t = now();
  stmts.push(
    db.prepare("INSERT INTO machine_content (serial, alarms, howtos, lang, published_at) VALUES (?,?,?,?,?) ON CONFLICT (serial) DO UPDATE SET alarms = excluded.alarms, howtos = excluded.howtos, lang = excluded.lang, published_at = excluded.published_at")
      .bind(serial, alarmCount, howtoCount, cut(b.lang, 5), t),
    // Help pages no machine points to any more are removed.
    db.prepare("DELETE FROM alarm_notes WHERE id NOT IN (SELECT note_id FROM machine_alarms WHERE note_id IS NOT NULL)"),
  );
  for (let i = 0; i < stmts.length; i += 5000) await db.batch(stmts.slice(i, i + 5000));
  // Page pictures of procedures that are no longer published are deleted from storage.
  await dropPages(c.env.PARTS_FILES, serial, pages);
  await audit(db, { action: "content.publish", target: serial, detail: { alarms: alarmCount, notes: noteIds.size, howtos: howtoCount, by: str(b.by, 100) } });
  return c.json({ ok: true, alarms: alarmCount, notes: noteIds.size, howtos: howtoCount, pages: [...pages].sort((x, y) => x - y) });
});

async function dropPages(files: R2Bucket, serial: string, keep: Set<number>) {
  let cursor: string | undefined;
  do {
    const list = await files.list({ prefix: `howto/${serial}/`, cursor });
    const gone = list.objects.map((o) => o.key).filter((k) => !keep.has(Number(/p(\d{4})\.jpg$/.exec(k)?.[1] ?? -1)));
    if (gone.length) await files.delete(gone);
    cursor = list.truncated ? list.cursor : undefined;
  } while (cursor);
}

/** Upload one page picture (JPEG) of a published how-to. */
admin.put("/files/howto/:serial/:page{[0-9]{1,4}}", async (c) => {
  const serial = c.req.param("serial").toUpperCase();
  const page = Number(c.req.param("page"));
  if (!SERIAL.test(serial)) fail(400, "Bad machine number.");
  if (!(await c.env.PARTS_DB.prepare("SELECT 1 FROM machine_howtos WHERE serial = ? AND page_from <= ? AND page_to >= ? LIMIT 1").bind(serial, page, page).first())) fail(404, "Not found.");
  const bytes = await c.req.arrayBuffer();
  const head = new Uint8Array(bytes.slice(0, 3));
  if ((c.req.header("content-type") ?? "").split(";")[0]!.trim() !== "image/jpeg" || head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) fail(400, "Wrong file type.");
  if (bytes.byteLength > 1_500_000) fail(413, "File too big.");
  await c.env.PARTS_FILES.put(pageKey(serial, page), bytes, { httpMetadata: { contentType: "image/jpeg" } });
  return c.json({ ok: true });
});

/** Take a machine's alarm help and training off the customer site. People's training records stay. */
admin.delete("/content/:serial", async (c) => {
  const serial = c.req.param("serial").toUpperCase();
  if (!SERIAL.test(serial)) fail(400, "Bad machine number.");
  await c.env.PARTS_DB.batch([
    c.env.PARTS_DB.prepare("DELETE FROM machine_alarms WHERE serial = ?").bind(serial),
    c.env.PARTS_DB.prepare("DELETE FROM machine_howtos WHERE serial = ?").bind(serial),
    c.env.PARTS_DB.prepare("DELETE FROM machine_content WHERE serial = ?").bind(serial),
    c.env.PARTS_DB.prepare("DELETE FROM alarm_notes WHERE id NOT IN (SELECT note_id FROM machine_alarms WHERE note_id IS NOT NULL)"),
  ]);
  await dropPages(c.env.PARTS_FILES, serial, new Set());
  await audit(c.env.PARTS_DB, { action: "content.unpublish", target: serial });
  return c.json({ ok: true });
});

// ---------- Quote requests ----------

admin.get("/quotes", async (c) => {
  const status = c.req.query("status");
  const { results } = await c.env.PARTS_DB.prepare(
    `SELECT q.id, q.number, q.status, q.email, q.created_at, q.updated_at, co.name AS company, u.name AS sent_by,
            (SELECT COUNT(*) FROM lines l WHERE l.quote_id = q.id) AS items
       FROM quotes q JOIN companies co ON co.id = q.company_id JOIN users u ON u.id = q.user_id
      WHERE (? IS NULL OR q.status = ?) ORDER BY q.created_at DESC LIMIT 500`,
  ).bind(status ?? null, status ?? null).all();
  return c.json({ quotes: results });
});

admin.get("/quotes/:id", async (c) => {
  const q = await c.env.PARTS_DB.prepare(
    `SELECT q.*, co.name AS company, u.name AS sent_by, u.email AS sent_by_email
       FROM quotes q JOIN companies co ON co.id = q.company_id JOIN users u ON u.id = q.user_id WHERE q.id = ?`,
  ).bind(c.req.param("id")).first();
  if (!q) fail(404, "Not found.");
  const { results } = await c.env.PARTS_DB.prepare(
    `SELECT l.code, l.description, l.qty, l.serial, l.note, p.name_en, p.name_it, p.maker, p.maker_pn
       FROM lines l LEFT JOIN parts p ON p.code = l.code WHERE l.quote_id = ? ORDER BY l.created_at`,
  ).bind(c.req.param("id")).all();
  return c.json({ quote: q, lines: results });
});

admin.patch("/quotes/:id", async (c) => {
  const b = await body(c);
  const status = ["sent", "received", "quoted", "closed"].includes(b.status as string) ? (b.status as string) : null;
  if (!status) fail(400, "Pick a status.");
  const r = await c.env.PARTS_DB.prepare("UPDATE quotes SET status = ?, updated_at = ? WHERE id = ?").bind(status, now(), c.req.param("id")).run();
  if (!r.meta.changes) fail(404, "Not found.");
  await audit(c.env.PARTS_DB, { action: "quote.status", target: c.req.param("id"), detail: { status, by: str(b.by, 100) } });
  return c.json({ ok: true });
});
