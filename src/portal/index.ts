// Ronchi Portal Worker (staff side). Start here when reading the code.
//
// Every request passes through this file:
//   1. security headers are added to every response (pages and API alike)
//   2. API calls that change something must come from the portal's own pages (Origin check + X-Ronchi header)
//   3. the admin controls (lib/settings-store.ts) are loaded, then the session cookie is read, so routes know who is signed in
//   4. each /api/... path goes to its file in routes/; anything else is the staff app from web/dist
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { PORTAL_CSP, securityHeaders, WORKBOOK_CSP, withHeaders } from "../shared/security-headers";
import type { AppEnv, Env } from "./env";
import { fail } from "./lib/http";
import { loadSession } from "./lib/session";
import { loadSettings } from "./lib/settings-store";
import { auth } from "./routes/auth";
import { boards } from "./routes/boards";
import { catalog } from "./routes/catalog";
import { catalogLoader } from "./routes/catalog-loader";
import { customers, quotes } from "./routes/customers";
import { partsQuotes } from "./routes/parts-quotes";
import { alarms } from "./routes/alarms";
import { howtos } from "./routes/howtos";
import { customerContent } from "./routes/customer-content";
import { connect, connectSocket } from "./routes/connect";
import { training } from "./routes/training";
import { changeParts } from "./routes/change-parts";
import { machineSales } from "./routes/machine-sales";
import { partsOrders } from "./routes/parts-orders";
import { files } from "./routes/files";
import { inventory } from "./routes/inventory";
import { home } from "./routes/home";
import { search } from "./routes/search";
import { notices } from "./routes/notices";
import { jobs } from "./routes/jobs";
import { switches } from "./routes/switches";
import { kb } from "./routes/kb";
import { links } from "./routes/links";
import { machines } from "./routes/machines";
import { prefs } from "./routes/prefs";
import { settings } from "./routes/settings";
import { shipping } from "./routes/shipping";
import { software } from "./routes/software";
import { workbook } from "./routes/workbook";
import { users } from "./routes/users";

const HEADERS = securityHeaders({ csp: PORTAL_CSP });
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const app = new Hono<AppEnv>();

app.use("*", async (c, next) => {
  c.set("ip", c.req.header("cf-connecting-ip") ?? "unknown");
  c.set("user", null);
  await next();
  // A file from a chat or a catalog drawing keeps its own, stricter Content-Security-Policy.
  const fileRoute = c.req.path.startsWith("/api/files/") || c.req.path.startsWith("/api/software/files/") || c.req.path.startsWith("/api/jobs/files/") || c.req.path.startsWith("/api/shipping/files/") || /^\/api\/catalog\/sheets\/[^/]+\/(drawing|model)$/.test(c.req.path);
  const own = fileRoute ? c.res.headers.get("Content-Security-Policy") : null;
  c.res = withHeaders(c.res, HEADERS);
  if (own) c.res.headers.set("Content-Security-Policy", own);
  if (isWorkbookPage(c.req.path)) {
    c.res.headers.set("Content-Security-Policy", WORKBOOK_CSP);
    c.res.headers.set("X-Frame-Options", "SAMEORIGIN");
  }
});

app.use("/api/*", async (c, next) => {
  // The PC catalog loader has no browser or cookie; it proves itself with its key instead (routes/catalog-loader.ts).
  if (!SAFE_METHODS.has(c.req.method) && !c.req.path.startsWith("/api/catalog-loader/")) {
    // Cross-site request protection, on top of the SameSite=Strict cookie.
    if (c.req.header("origin") !== c.env.ORIGIN || c.req.header("x-ronchi") !== "1") fail(403, "Request blocked.");
  }
  // The admin controls (who can do what, sign-in lengths, limits) apply to every API call.
  await loadSettings(c.env.DB);
  c.set("user", await loadSession(c));
  const user = c.get("user");
  if (c.env.API_LIMIT) {
    const { success } = await c.env.API_LIMIT.limit({ key: user ? `u:${user.id}` : `ip:${c.get("ip")}` });
    if (!success) fail(429, "Too many requests. Wait a minute and try again.");
  }
  await next();
  // API answers are never cached, except files (routes/files.ts), which set their own private rule.
  if (!c.res.headers.get("Cache-Control")) c.header("Cache-Control", "no-store");
});

app.route("/api/auth", auth);
app.route("/api/users", users);
app.route("/api/machines", machines);
app.route("/api/boards", boards);
app.route("/api/prefs", prefs);
app.route("/api/settings", settings);
app.route("/api/files", files);
app.route("/api/catalog", catalog);
app.route("/api/catalog-loader", catalogLoader);
app.route("/api/customers/content", customerContent);
app.route("/api/customers", customers);
app.route("/api/quotes", quotes);
app.route("/api/parts-quotes", partsQuotes);
app.route("/api/alarms", alarms);
app.route("/api/howtos", howtos);
app.route("/api/training", training);
app.route("/api/connect", connect);
app.route("/api/change-parts", changeParts);
app.route("/api/parts-orders", partsOrders);
app.route("/api/machine-sales", machineSales);
app.route("/api/kb", kb);
app.route("/api/jobs", jobs);
app.route("/api/switches", switches);
app.route("/api/links", links);
app.route("/api/software", software);
app.route("/api/shipping", shipping);
app.route("/api/inventory", inventory);
app.route("/api/home", home);
app.route("/api/search", search);
app.route("/api/notices", notices);
app.route("/api/workbook", workbook);

app.all("/api/*", () => fail(404, "Not found."));

// Aaron's original Field Service Workbook, unchanged (web/public/field-service-workbook.html).
// Signed-in staff only, like the rest of the portal; the Work order tab shows it in a frame.
function isWorkbookPage(path: string) {
  return path === "/field-service-workbook" || path === "/field-service-workbook.html";
}
app.get("/field-service-workbook*", async (c, next) => {
  if (!isWorkbookPage(c.req.path)) return next();
  await loadSettings(c.env.DB);
  if (!(await loadSession(c))) return c.redirect("/", 302);
  const res = await c.env.ASSETS.fetch(new Request(new URL("/field-service-workbook", c.req.url), c.req.raw));
  const out = new Response(res.body, res);
  out.headers.set("Cache-Control", "no-store");
  return out;
});

// Everything else is the staff app (the single-page app in web/dist).
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

app.onError((err, c) => {
  const res = err instanceof HTTPException ? err.getResponse() : null;
  if (!res) console.error("Unexpected error", err); // shows in Cloudflare's Workers logs
  return withHeaders(res ?? Response.json({ error: "Something went wrong. It has been logged." }, { status: 500 }), { ...HEADERS, "Cache-Control": "no-store" });
});

// Ronchi Connect's live connections (WebSockets) go to the hub before anything else looks at them.
const portalFetch = app.fetch;
app.fetch = (req, env, ctx) => connectSocket(req, env as Env) ?? portalFetch(req, env, ctx);

export { ConnectHub } from "./connect/hub";
export default app;
