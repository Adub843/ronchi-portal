// Parts quotes from the catalog (Aaron, 2026-11-29): right-click a part and pick "Add to quote". The
// first part starts a draft; the next ones go to the same draft. Drafts stay under each login until
// deleted. Sending hands the quote to the people who handle quote requests (Meagan), who price it and
// contact the customer. Nothing here shows a dollar amount.
//
//   addToQuote()        puts a part on the current draft (used by the right-click menu and the button)
//   <QuoteTray />       the "Quote" button on catalog pages, with the current draft in a side panel
//   <MyQuotes />        /catalog/quotes        every draft and sent quote under this login
//   <QuotePage />       /catalog/quotes/<id>   one quote
//   <StaffQuoteInbox /> the sent quotes, on the Quote requests page
import { useEffect, useState, useSyncExternalStore } from "react";
import { api, can, fmtTime, type Me } from "../api";
import { t } from "../i18n";
import { Empty, ErrorNote, Link, PageHead, toast, useLoad } from "../components/ui";
import { navigate } from "../router";

export interface QuoteLine { id: string; code: string; name: string | null; qty: number; machine: string | null; sheetId: string | null; sheetTitle: string | null; note: string | null }
export interface Quote {
  id: string; number: string; title: string; customer: string | null; machine: string | null; notes: string | null; status: string;
  current: boolean; mine: boolean; from: string | null; sentAt: string | null; updatedAt: string; lines: QuoteLine[];
}
export const QUOTE_STATUS: Record<string, string> = { draft: "Draft", sent: "New", received: "Received", quoted: "Quoted", closed: "Closed" };

// The current draft, shared by the tray and every "Add to quote" on the page.
let current: Quote | null = null;
let loaded = false;
const listeners = new Set<() => void>();
function set(q: Quote | null) {
  current = q && q.status === "draft" && q.current ? q : null;
  loaded = true;
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => { listeners.add(f); return () => void listeners.delete(f); };
export const useCurrentQuote = () => useSyncExternalStore(subscribe, () => current);

async function loadCurrent() {
  try {
    const { quotes } = await api("/parts-quotes");
    const cur = quotes.find((q: any) => q.current && q.status === "draft");
    set(cur ? (await api(`/parts-quotes/${cur.id}`)).quote : null);
  } catch {
    current = null;   // not marked loaded, so the next catalog page tries again
    listeners.forEach((f) => f());
  }
}

/** On sign-out: the next person on this screen must not see the last person's draft. */
export function forgetQuote() {
  current = null;
  loaded = false;
  listeners.forEach((f) => f());
}

/** "Add to quote": starts a draft when there is none, otherwise adds to the current one. */
export async function addToQuote(part: { code: string; name?: string | null; qty?: number | null; machine?: string | null; sheetId?: string | null; sheetTitle?: string | null }) {
  try {
    const r = await api("/parts-quotes/add", { body: { ...part, qty: part.qty && part.qty > 0 ? part.qty : 1 } });
    set(r.quote);
    toast(r.started ? t("Quote started with {code}.", { code: part.code }) : t("{code} added to the quote.", { code: part.code }));
  } catch (e) {
    toast((e as Error).message);
  }
}

/** "New quote": a fresh draft that the next parts go to, opened so it can be named. */
export async function newQuote() {
  try {
    const r = await api("/parts-quotes", { body: {} });
    set(r.quote);
    navigate(`/catalog/quotes/${r.quote.id}`);
  } catch (e) {
    toast((e as Error).message);
  }
}

/** The small button beside a part, for touch screens where there is no right click. */
export function AddToQuote({ part }: { part: Parameters<typeof addToQuote>[0] }) {
  return <button type="button" className="btn small pq-add" title={t("Add to quote")} aria-label={t("Add {code} to the quote", { code: part.code })} onClick={() => void addToQuote(part)}>+ {t("Quote")}</button>;
}

// ---------- the quote itself, editable while it is a draft ----------

function QuoteBody({ q, onChange, compact }: { q: Quote; onChange: (q: Quote | null) => void; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ title: q.title, customer: q.customer ?? "", machine: q.machine ?? "", notes: q.notes ?? "" });
  useEffect(() => setF({ title: q.title, customer: q.customer ?? "", machine: q.machine ?? "", notes: q.notes ?? "" }), [q.id, q.title, q.customer, q.machine, q.notes]);
  const draft = q.status === "draft" && q.mine;

  async function run(fn: () => Promise<{ quote: Quote } | null>) {
    setBusy(true);
    try {
      const r = await fn();
      if (r) onChange(r.quote);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const save = (patch: Record<string, unknown>) => run(() => api(`/parts-quotes/${q.id}`, { method: "PATCH", body: patch }));
  const field = (key: "title" | "customer" | "machine" | "notes", label: string, area?: boolean) => (
    <label className="pq-field">
      <span>{t(label)}</span>
      {area
        ? <textarea rows={2} value={f[key]} disabled={!draft} onChange={(e) => setF({ ...f, [key]: e.target.value })} onBlur={() => f[key] !== (q[key] ?? "") && save({ [key]: f[key] })} />
        : <input value={f[key]} disabled={!draft} onChange={(e) => setF({ ...f, [key]: e.target.value })} onBlur={() => f[key] !== (q[key] ?? "") && (key !== "title" || f.title.trim()) && save({ [key]: f[key] })} />}
    </label>
  );

  async function send() {
    setBusy(true);
    try {
      const r = await api(`/parts-quotes/${q.id}/send`, { body: { notes: f.notes || undefined } });
      onChange(r.quote);
      toast(r.sentTo.length ? t("Sent to {names} for quoting.", { names: r.sentTo.join(", ") }) : t("Sent. It is on the Quote requests page."));
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!window.confirm(t("Delete this draft quote? This can't be undone."))) return;
    setBusy(true);
    try {
      await api(`/parts-quotes/${q.id}`, { method: "DELETE" });
      onChange(null);
      toast(t("Draft deleted."));
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pq-body">
      <div className={compact ? "pq-fields compact" : "pq-fields"}>
        {field("title", "Quote name")}
        {field("customer", "Customer")}
        {field("machine", "Machine number")}
      </div>
      {!q.lines.length && <Empty>{t("No parts yet. Right-click a part in a parts list and pick Add to quote.")}</Empty>}
      {!!q.lines.length && (
        <div className="tbl pq-lines">
          <table>
            <thead><tr><th>{t("Part number")}</th><th>{t("Description")}</th><th>{t("Qty")}</th><th>{t("From")}</th>{draft && <th />}</tr></thead>
            <tbody>
              {q.lines.map((l) => (
                <tr key={l.id}>
                  <td className="mono"><Link to={`/catalog/p/${encodeURIComponent(l.code)}`}>{l.code}</Link></td>
                  <td>{l.name || "–"}</td>
                  <td>
                    {draft
                      ? <input className="pq-qty" inputMode="decimal" defaultValue={String(l.qty)} key={`${l.id}:${l.qty}`} aria-label={t("How many of {code}", { code: l.code })}
                          onBlur={(e) => { const n = Number(e.target.value); if (n > 0 && n !== l.qty) void run(() => api(`/parts-quotes/${q.id}/lines/${l.id}`, { method: "PATCH", body: { qty: n } })); else e.target.value = String(l.qty); }} />
                      : l.qty}
                  </td>
                  <td>{l.sheetId ? <Link to={`/catalog/s/${l.sheetId}`}>{[l.machine, l.sheetTitle].filter(Boolean).join(" · ") || t("Parts list")}</Link> : (l.machine ?? "–")}</td>
                  {draft && <td><button type="button" className="btn small" disabled={busy} aria-label={t("Take {code} off the quote", { code: l.code })} onClick={() => void run(() => api(`/parts-quotes/${q.id}/lines/${l.id}`, { method: "DELETE" }))}>{t("Remove")}</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {field("notes", "Notes for the person quoting", true)}
      {draft && (
        <div className="row pq-actions">
          <button type="button" className="btn primary" disabled={busy || !q.lines.length} onClick={() => void send()}>{t("Send for quoting")}</button>
          {!q.current && <button type="button" className="btn" disabled={busy} onClick={() => void save({ current: true })}>{t("Add parts to this quote")}</button>}
          <button type="button" className="btn danger" disabled={busy} onClick={() => void remove()}>{t("Delete draft")}</button>
        </div>
      )}
      {draft && <p className="muted pq-hint">{t("Sending hands this list to the people who handle quote requests. They price it and contact the customer.")}</p>}
    </div>
  );
}

// ---------- the Quote button and side panel on catalog pages ----------

export function QuoteTray() {
  const q = useCurrentQuote();
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!loaded) void loadCurrent(); }, []);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open]);
  const n = q?.lines.length ?? 0;
  return (
    <>
      <button type="button" className={`pq-fab${n ? " has" : ""}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        {t("Quote")}{n ? <b>{n}</b> : null}
      </button>
      {open && (
        <aside className="pq-panel panel" role="dialog" aria-label={t("Current quote")}>
          <div className="pq-panel-head">
            <h2>{q ? q.number : t("Current quote")}</h2>
            <button type="button" className="btn small" onClick={() => setOpen(false)}>{t("Close")}</button>
          </div>
          {q
            ? <QuoteBody q={q} compact onChange={(next) => set(next)} />
            : <Empty>{t("No quote started. Right-click a part in a parts list and pick Add to quote.")}</Empty>}
          <div className="row pq-actions">
            <Link to="/catalog/quotes" className="btn small">{t("My quotes")}</Link>
            <button type="button" className="btn small" onClick={() => { setOpen(false); void newQuote(); }}>{t("New quote")}</button>
          </div>
        </aside>
      )}
    </>
  );
}

// ---------- every quote under this login ----------

export function MyQuotes({ id, me }: { id?: string; me: Me }) {
  const { data, error, reload } = useLoad(() => api("/parts-quotes"), []);
  if (id) return <QuotePage id={id} me={me} />;
  const quotes: any[] = data?.quotes ?? [];
  return (
    <>
      <PageHead title={t("My quotes")} sub={t("Parts quotes you started from the parts catalog. Drafts stay here until you delete them.")}>
        <Link to="/catalog" className="btn">{t("Parts catalog")}</Link>
        <button type="button" className="btn primary" onClick={() => void newQuote()}>{t("New quote")}</button>
      </PageHead>
      <ErrorNote error={error} />
      <div className="panel tbl">
        {data && !quotes.length && <Empty>{t("No quotes yet. Right-click a part in a parts list and pick Add to quote, or press New quote.")}</Empty>}
        {!!quotes.length && (
          <table>
            <thead><tr><th>{t("Quote")}</th><th>{t("Name")}</th><th>{t("Customer")}</th><th>{t("Machine")}</th><th>{t("Parts")}</th><th>{t("Status")}</th><th>{t("Changed")}</th><th /></tr></thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.id}>
                  <td className="mono"><Link to={`/catalog/quotes/${q.id}`}>{q.number}</Link></td>
                  <td>{q.title}{q.current && <small className="pill">{t("Adding to this one")}</small>}</td>
                  <td>{q.customer ?? "–"}</td>
                  <td className="mono">{q.machine ?? "–"}</td>
                  <td>{q.items}</td>
                  <td>{t(QUOTE_STATUS[q.status] ?? q.status)}</td>
                  <td>{fmtTime(q.updatedAt)}</td>
                  <td>{q.status === "draft" && !q.current && <button type="button" className="btn small" onClick={async () => { try { set((await api(`/parts-quotes/${q.id}`, { method: "PATCH", body: { current: true } })).quote); reload(); } catch (e) { toast((e as Error).message); } }}>{t("Add parts to this quote")}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

export function QuotePage({ id, me, back = "/catalog/quotes" }: { id: string; me?: Me; back?: string }) {
  const { data, error, reload } = useLoad(() => api(`/parts-quotes/${encodeURIComponent(id)}`), [id]);
  const q: Quote | undefined = data?.quote;
  return (
    <>
      <PageHead title={q ? `${q.number} · ${q.title}` : t("Quote")} sub={q ? [t(QUOTE_STATUS[q.status] ?? q.status), q.from && !q.mine ? t("From {name}", { name: q.from }) : null, q.sentAt ? t("Sent {when}", { when: fmtTime(q.sentAt) }) : null].filter(Boolean).join(" · ") : undefined}>
        <Link to={back} className="btn">{t("Back")}</Link>
        {q && q.status !== "draft" && can(me ?? null, "quotes.manage") && (
          <select value={q.status} aria-label={t("Status")} onChange={async (e) => { try { await api(`/parts-quotes/${q.id}/status`, { method: "PATCH", body: { status: e.target.value } }); reload(); } catch (err) { toast((err as Error).message); } }}>
            {q.status === "sent" && <option value="sent">{t("New")}</option>}
            <option value="received">{t("Received")}</option>
            <option value="quoted">{t("Quoted")}</option>
            <option value="closed">{t("Closed")}</option>
          </select>
        )}
      </PageHead>
      <ErrorNote error={error} />
      {q && (
        <div className="panel">
          <QuoteBody q={q} onChange={(next) => { if (!next) { set(null); navigate(back); return; } if (next.current || current?.id === next.id) set(next.current ? next : null); reload(); }} />
        </div>
      )}
    </>
  );
}

/** Sent quotes from Ronchi people, shown on the Quote requests page above the customers' requests. */
export function StaffQuoteInbox() {
  const { data, error } = useLoad(() => api("/parts-quotes?inbox=1"), []);
  const quotes: any[] = data?.quotes ?? [];
  return (
    <div className="panel tbl">
      <h2>{t("From Ronchi staff")}</h2>
      <ErrorNote error={error} />
      {data && !quotes.length && <Empty>{t("No quotes sent by staff yet.")}</Empty>}
      {!!quotes.length && (
        <table>
          <thead><tr><th>{t("Quote")}</th><th>{t("Name")}</th><th>{t("From")}</th><th>{t("Customer")}</th><th>{t("Machine")}</th><th>{t("Parts")}</th><th>{t("Sent")}</th><th>{t("Status")}</th></tr></thead>
          <tbody>
            {quotes.map((q) => (
              <tr key={q.id}>
                <td className="mono"><Link to={`/quotes/staff/${q.id}`}>{q.number}</Link></td>
                <td>{q.title}</td>
                <td>{q.from}</td>
                <td>{q.customer ?? "–"}</td>
                <td className="mono">{q.machine ?? "–"}</td>
                <td>{q.items}</td>
                <td>{q.sentAt ? fmtTime(q.sentAt) : "–"}</td>
                <td>{t(QUOTE_STATUS[q.status] ?? q.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
