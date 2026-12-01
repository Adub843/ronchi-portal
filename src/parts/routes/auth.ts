// Customer sign-in: a username and a password, the same way staff sign in (Aaron, 2026-11-30).
// Ronchi America staff make a one-time link in the portal -> the customer opens it and chooses
// their own password -> signed in. Nobody at Ronchi ever sees or sets a customer's password.
// Forgot it: staff send a new link, and the person chooses a new one.
// Passkeys made before this still work ("Sign in with a passkey instead").
import { Hono, type Context } from "hono";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { fromBase64Url, randomId, randomToken, sha256Hex, toBase64Url } from "../../shared/crypto";
import { checkPassword, hashPassword, passwordProblem } from "../../shared/password";
import type { PartsApp, PartsEnv } from "../env";
import { addSeconds, audit, body, fail, now, requireCustomer } from "../lib/http";
import { endSession, startSession } from "../lib/session";

const CHALLENGE_SECONDS = 300;

export const USERNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/;
const WRONG = "That username or password isn't right.";
const MAX_FAILS = 8;
const LOCK_SECONDS = 15 * 60;

/** A free username made from the person's name: "Dana Ruiz" -> druiz, druiz2, ... */
export async function freeUsername(db: D1Database, name: string, exceptUserId?: string | null): Promise<string> {
  const words = name.normalize("NFD").replace(/[^A-Za-z0-9 ]+/g, "").toLowerCase().split(/\s+/).filter(Boolean);
  let base = words.length > 1 ? words[0]![0]! + words[words.length - 1]! : (words[0] ?? "");
  base = base.slice(0, 30);
  if (base.length < 3) base = `${base}user`.slice(0, 30);
  for (let i = 1; i < 500; i++) {
    const tryName = i === 1 ? base : `${base}${i}`;
    if (!(await usernameTaken(db, tryName, exceptUserId))) return tryName;
  }
  return `${base}${randomId().slice(0, 6).toLowerCase().replace(/[^a-z0-9]/g, "x")}`;
}

/** Taken by another person, or held by a link that is still open for someone else. */
export async function usernameTaken(db: D1Database, username: string, exceptUserId?: string | null): Promise<boolean> {
  const u = await db.prepare("SELECT id FROM users WHERE username = ?").bind(username).first<{ id: string }>();
  if (u && u.id !== exceptUserId) return true;
  const i = await db.prepare("SELECT user_id FROM invites WHERE username = ? AND used_at IS NULL AND expires_at > ? AND (user_id IS NULL OR user_id <> ?)")
    .bind(username, now(), exceptUserId ?? "").first();
  return !!i;
}

interface InviteRow {
  id: string; company_id: string; email: string; name: string; role: string; username: string | null;
  expires_at: string; used_at: string | null; user_id: string | null; company_status: string;
}

/** Make a one-time sign-up link. The token sits after "#" so it never reaches server logs. */
export async function createCustomerInvite(
  env: PartsEnv,
  o: { companyId: string; email: string; name: string; role: string; userId?: string; hours?: number; username?: string | null },
): Promise<string> {
  const token = randomToken();
  const t = now();
  await env.PARTS_DB.prepare("INSERT INTO invites (id, company_id, email, name, role, token_hash, created_at, expires_at, user_id, username) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .bind(randomId(), o.companyId, o.email, o.name, o.role, await sha256Hex(token), t, addSeconds(t, (o.hours ?? 7 * 24) * 3600), o.userId ?? null, o.username ?? null)
    .run();
  return `${env.ORIGIN}/welcome#${token}`;
}

async function findInvite(db: D1Database, token: unknown): Promise<InviteRow> {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) fail(400, "This sign-up link isn't valid.");
  const row = await db.prepare(
    `SELECT i.id, i.company_id, i.email, i.name, i.role, i.username, i.expires_at, i.used_at, i.user_id, c.status AS company_status
       FROM invites i JOIN companies c ON c.id = i.company_id WHERE i.token_hash = ?`,
  ).bind(await sha256Hex(token)).first<InviteRow>();
  if (!row || row.company_status !== "active") fail(404, "This sign-up link isn't valid.");
  if (row.used_at) fail(410, "This sign-up link has already been used. Ask Ronchi America for a new one.");
  if (row.expires_at < now()) fail(410, "This sign-up link has expired. Ask Ronchi America for a new one.");
  return row;
}

async function takeChallenge(db: D1Database, id: unknown, purpose: "register" | "login") {
  if (typeof id !== "string" || id.length > 40) fail(400, "Sign-in expired. Please try again.");
  const row = await db.prepare("DELETE FROM auth_challenges WHERE id = ? AND purpose = ? RETURNING challenge, invite_id, expires_at")
    .bind(id, purpose).first<{ challenge: string; invite_id: string | null; expires_at: string }>();
  if (!row || row.expires_at < now()) fail(400, "Sign-in expired. Please try again.");
  return row;
}

async function rateLimit(c: Context<PartsApp>) {
  if (!c.env.AUTH_LIMIT) return;
  const { success } = await c.env.AUTH_LIMIT.limit({ key: c.get("ip") });
  if (!success) fail(429, "Too many tries. Wait a minute and try again.");
}

export const auth = new Hono<PartsApp>();

auth.get("/me", (c) => {
  const u = c.get("user");
  return c.json({ user: u ? { id: u.id, name: u.name, email: u.email, username: u.username, hasPassword: u.hasPassword, modules: u.modules, role: u.role, company: u.companyName } : null });
});

auth.post("/invite/check", async (c) => {
  await rateLimit(c);
  const inv = await findInvite(c.env.PARTS_DB, (await body(c)).token);
  const mine = inv.user_id ? await c.env.PARTS_DB.prepare("SELECT username FROM users WHERE id = ?").bind(inv.user_id).first<{ username: string | null }>() : null;
  return c.json({ name: inv.name, email: inv.email, username: mine?.username ?? inv.username, addingDevice: !!inv.user_id });
});

/**
 * Finish a one-time link by choosing a password. A new person gets their login; someone who already
 * has one (a "new sign-in link") gets a new password and is signed out everywhere else.
 */
auth.post("/password/setup", async (c) => {
  await rateLimit(c);
  const b = await body(c);
  const db = c.env.PARTS_DB;
  const inv = await findInvite(db, b.token);
  const t = now();
  let userId = inv.user_id;
  const existing = userId ? await db.prepare("SELECT username FROM users WHERE id = ?").bind(userId).first<{ username: string | null }>() : null;
  if (!userId && (await db.prepare("SELECT 1 FROM users WHERE email = ?").bind(inv.email).first())) fail(409, "Someone with this email already has a login.");
  let username = existing?.username ?? inv.username;
  if (!username || (await db.prepare("SELECT 1 FROM users WHERE username = ? AND id <> ?").bind(username, userId ?? "").first())) username = await freeUsername(db, inv.name, userId);
  const problem = passwordProblem(b.password, username);
  if (problem) fail(400, problem);
  const hash = await hashPassword(b.password as string);
  // The link is used up first, so two people racing on one link can't both finish.
  const used = await db.prepare("UPDATE invites SET used_at = ? WHERE id = ? AND used_at IS NULL").bind(t, inv.id).run();
  if (!used.meta.changes) fail(410, "This sign-up link has already been used. Ask Ronchi America for a new one.");
  const newUser = !userId;
  if (!userId) {
    userId = randomId();
    await db.prepare("INSERT INTO users (id, company_id, email, name, role, status, created_at, updated_at, username, password_hash, password_set_at) VALUES (?,?,?,?,?, 'active', ?,?,?,?,?)")
      .bind(userId, inv.company_id, inv.email, inv.name, inv.role, t, t, username, hash, t).run();
  } else {
    await db.batch([
      db.prepare("UPDATE users SET username = ?, password_hash = ?, password_set_at = ?, failed_logins = 0, locked_until = NULL, updated_at = ? WHERE id = ?").bind(username, hash, t, t, userId),
      db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
    ]);
  }
  await db.prepare("UPDATE invites SET user_id = ? WHERE id = ?").bind(userId, inv.id).run();
  await audit(db, { userId, companyId: inv.company_id, action: newUser ? "user.signup" : "password.set", ip: c.get("ip") });
  await startSession(c, userId);
  return c.json({ ok: true, username });
});

/** Sign in with a username (or the login's email) and a password. */
auth.post("/password/login", async (c) => {
  await rateLimit(c);
  const b = await body(c);
  const db = c.env.PARTS_DB;
  const login = typeof b.username === "string" ? b.username.trim().slice(0, 254) : "";
  const password = typeof b.password === "string" ? b.password.slice(0, 200) : "";
  const u = login
    ? await db.prepare(
        `SELECT u.id, u.company_id, u.status, u.password_hash, u.failed_logins, u.locked_until, co.status AS company_status
           FROM users u JOIN companies co ON co.id = u.company_id WHERE u.username = ? OR u.email = ? ORDER BY (u.username = ?) DESC LIMIT 1`,
      ).bind(login, login, login).first<{ id: string; company_id: string; status: string; password_hash: string | null; failed_logins: number; locked_until: string | null; company_status: string }>()
    : null;
  if (!u || u.status !== "active" || u.company_status !== "active" || !u.password_hash) {
    await checkPassword(password, null);
    await audit(db, { userId: u?.id ?? null, companyId: u?.company_id ?? null, action: "login.failed", detail: { reason: u ? (u.password_hash ? "disabled" : "no_password") : "unknown_login" }, ip: c.get("ip") });
    fail(401, WRONG);
  }
  if (u.locked_until && u.locked_until > now()) fail(429, "Too many wrong passwords. Wait 15 minutes, or ask Ronchi America for a new sign-in link.");
  if (!(await checkPassword(password, u.password_hash))) {
    const fails = u.failed_logins + 1;
    await db.prepare("UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?")
      .bind(fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? addSeconds(now(), LOCK_SECONDS) : null, u.id).run();
    await audit(db, { userId: u.id, companyId: u.company_id, action: "login.failed", detail: { reason: "bad_password", locked: fails >= MAX_FAILS }, ip: c.get("ip") });
    fail(401, WRONG);
  }
  await db.prepare("UPDATE users SET failed_logins = 0, locked_until = NULL, last_sign_in_at = ? WHERE id = ?").bind(now(), u.id).run();
  await audit(db, { userId: u.id, companyId: u.company_id, action: "login", ip: c.get("ip") });
  await startSession(c, u.id);
  return c.json({ ok: true });
});

/** Change your own password. Your other devices are signed out. */
auth.post("/password/change", async (c) => {
  const me = requireCustomer(c);
  await rateLimit(c);
  const b = await body(c);
  const db = c.env.PARTS_DB;
  const row = await db.prepare("SELECT username, password_hash FROM users WHERE id = ?").bind(me.id).first<{ username: string | null; password_hash: string | null }>();
  if (row?.password_hash && !(await checkPassword(typeof b.current === "string" ? b.current.slice(0, 200) : "", row.password_hash))) fail(400, "Your current password isn't right.");
  const username = row?.username ?? (await freeUsername(db, me.name, me.id));
  const problem = passwordProblem(b.password, username);
  if (problem) fail(400, problem);
  const t = now();
  await db.batch([
    db.prepare("UPDATE users SET username = ?, password_hash = ?, password_set_at = ?, failed_logins = 0, locked_until = NULL, updated_at = ? WHERE id = ?").bind(username, await hashPassword(b.password as string), t, t, me.id),
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND id_hash <> ?").bind(me.id, me.sessionHash),
  ]);
  await audit(db, { userId: me.id, companyId: me.companyId, action: "password.change", ip: c.get("ip") });
  return c.json({ ok: true, username });
});

auth.post("/register/options", async (c) => {
  await rateLimit(c);
  const inv = await findInvite(c.env.PARTS_DB, (await body(c)).token);
  let userId = inv.user_id;
  const existing = userId
    ? (await c.env.PARTS_DB.prepare("SELECT id, transports FROM passkeys WHERE user_id = ?").bind(userId).all<{ id: string; transports: string | null }>()).results
    : [];
  if (!userId) {
    if (await c.env.PARTS_DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(inv.email).first()) fail(409, "Someone with this email already has a login.");
    userId = randomId();
  }
  const options = await generateRegistrationOptions({
    rpName: c.env.RP_NAME,
    rpID: c.env.RP_ID,
    userName: inv.email,
    userDisplayName: inv.name,
    userID: fromBase64Url(toBase64Url(new TextEncoder().encode(userId))),
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports ? JSON.parse(p.transports) : undefined })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  const challengeId = randomId();
  await c.env.PARTS_DB.prepare("INSERT INTO auth_challenges (id, challenge, purpose, invite_id, expires_at) VALUES (?,?,?,?,?)")
    .bind(challengeId, options.challenge, "register", inv.id, addSeconds(now(), CHALLENGE_SECONDS)).run();
  return c.json({ challengeId, userId, options });
});

auth.post("/register/verify", async (c) => {
  await rateLimit(c);
  const b = await body(c);
  const ch = await takeChallenge(c.env.PARTS_DB, b.challengeId, "register");
  const inv = await findInvite(c.env.PARTS_DB, b.token);
  if (inv.id !== ch.invite_id) fail(400, "Sign-in expired. Please try again.");
  let result;
  try {
    result = await verifyRegistrationResponse({
      response: b.response as RegistrationResponseJSON,
      expectedChallenge: ch.challenge,
      expectedOrigin: c.env.ORIGIN,
      expectedRPID: c.env.RP_ID,
      requireUserVerification: true,
    });
  } catch {
    fail(400, "That passkey couldn't be checked. Please try again.");
  }
  if (!result.verified) fail(400, "That passkey couldn't be checked. Please try again.");
  const cred = result.registrationInfo.credential;
  const t = now();
  const newUser = !inv.user_id;
  const userId = inv.user_id ?? (typeof b.userId === "string" && /^[A-Za-z0-9_-]{8,40}$/.test(b.userId) ? b.userId : randomId());
  const stmts: D1PreparedStatement[] = [];
  if (newUser) {
    stmts.push(c.env.PARTS_DB.prepare("INSERT INTO users (id, company_id, email, name, role, status, created_at, updated_at, username) VALUES (?,?,?,?,?, 'active', ?,?,?)")
      .bind(userId, inv.company_id, inv.email, inv.name, inv.role, t, t, inv.username && !(await usernameTaken(c.env.PARTS_DB, inv.username, userId)) ? inv.username : null));
  }
  stmts.push(
    c.env.PARTS_DB.prepare("INSERT INTO passkeys (id, user_id, public_key, counter, transports, created_at) VALUES (?,?,?,?,?,?)")
      .bind(cred.id, userId, toBase64Url(cred.publicKey), cred.counter, JSON.stringify(cred.transports ?? []), t),
    c.env.PARTS_DB.prepare("UPDATE invites SET used_at = ?, user_id = ? WHERE id = ? AND used_at IS NULL").bind(t, userId, inv.id),
  );
  await c.env.PARTS_DB.batch(stmts);
  await audit(c.env.PARTS_DB, { userId, companyId: inv.company_id, action: newUser ? "user.signup" : "passkey.add", ip: c.get("ip") });
  await startSession(c, userId);
  return c.json({ ok: true });
});

auth.post("/login/options", async (c) => {
  await rateLimit(c);
  const options = await generateAuthenticationOptions({ rpID: c.env.RP_ID, userVerification: "required" });
  const challengeId = randomId();
  await c.env.PARTS_DB.batch([
    c.env.PARTS_DB.prepare("INSERT INTO auth_challenges (id, challenge, purpose, expires_at) VALUES (?,?,?,?)").bind(challengeId, options.challenge, "login", addSeconds(now(), CHALLENGE_SECONDS)),
    c.env.PARTS_DB.prepare("DELETE FROM auth_challenges WHERE expires_at < ?").bind(now()),
  ]);
  return c.json({ challengeId, options });
});

auth.post("/login/verify", async (c) => {
  await rateLimit(c);
  const b = await body(c);
  const ch = await takeChallenge(c.env.PARTS_DB, b.challengeId, "login");
  const response = b.response as AuthenticationResponseJSON | undefined;
  if (!response || typeof response.id !== "string") fail(400, "That passkey couldn't be checked.");
  const pk = await c.env.PARTS_DB.prepare(
    `SELECT p.id, p.user_id, p.public_key, p.counter, p.transports, u.status, u.company_id, co.status AS company_status
       FROM passkeys p JOIN users u ON u.id = p.user_id JOIN companies co ON co.id = u.company_id WHERE p.id = ?`,
  ).bind(response.id).first<{ id: string; user_id: string; public_key: string; counter: number; transports: string | null; status: string; company_id: string; company_status: string }>();
  if (!pk || pk.status !== "active" || pk.company_status !== "active") {
    await audit(c.env.PARTS_DB, { userId: pk?.user_id ?? null, companyId: pk?.company_id ?? null, action: "login.failed", detail: { reason: pk ? "disabled" : "unknown_passkey" }, ip: c.get("ip") });
    fail(401, "This passkey isn't linked to an active Ronchi parts login.");
  }
  let result;
  try {
    result = await verifyAuthenticationResponse({
      response,
      expectedChallenge: ch.challenge,
      expectedOrigin: c.env.ORIGIN,
      expectedRPID: c.env.RP_ID,
      requireUserVerification: true,
      credential: { id: pk.id, publicKey: fromBase64Url(pk.public_key), counter: pk.counter, transports: pk.transports ? JSON.parse(pk.transports) : undefined },
    });
  } catch {
    result = null;
  }
  if (!result?.verified) {
    await audit(c.env.PARTS_DB, { userId: pk.user_id, companyId: pk.company_id, action: "login.failed", detail: { reason: "bad_signature" }, ip: c.get("ip") });
    fail(401, "That passkey couldn't be checked.");
  }
  await c.env.PARTS_DB.batch([
    c.env.PARTS_DB.prepare("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?").bind(result.authenticationInfo.newCounter, now(), pk.id),
    c.env.PARTS_DB.prepare("UPDATE users SET last_sign_in_at = ? WHERE id = ?").bind(now(), pk.user_id),
  ]);
  await audit(c.env.PARTS_DB, { userId: pk.user_id, companyId: pk.company_id, action: "login", ip: c.get("ip") });
  await startSession(c, pk.user_id);
  return c.json({ ok: true });
});

auth.post("/logout", async (c) => {
  const u = c.get("user");
  await endSession(c);
  if (u) await audit(c.env.PARTS_DB, { userId: u.id, companyId: u.companyId, action: "logout", ip: c.get("ip") });
  return c.json({ ok: true });
});

auth.post("/add-device", async (c) => {
  const u = requireCustomer(c);
  const link = await createCustomerInvite(c.env, { companyId: u.companyId, email: u.email, name: u.name, role: u.role, userId: u.id, hours: 1 });
  await audit(c.env.PARTS_DB, { userId: u.id, companyId: u.companyId, action: "passkey.add_link", ip: c.get("ip") });
  return c.json({ link });
});
