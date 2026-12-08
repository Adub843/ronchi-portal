import { MachinePartsOrders } from "./PartsOrders";
import { useState } from "react";
import { api, can, fmtDate, fmtTime, type Me } from "../api";
import { t } from "../i18n";
import { Empty, ErrorNote, Link, PageHead, toast, useLoad, Tip } from "../components/ui";
import { navigate } from "../router";
import { StatusPill } from "./ChangeParts";
import { LinkedShipments } from "./Shipping";
import { JobStatusPill } from "./Jobs";
import { SoftwarePicker } from "./Software";
import { MachineAlarms } from "./Alarms";
import { MachineHowTos } from "./HowTos";

export function Machines({ me }: { me: Me }) {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const { data, error } = useLoad(() => api(`/machines?q=${encodeURIComponent(query)}`), [query], { live: true });
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [form, setForm] = useState({ serial: "", model: "", customer: "", site: "" });
  const [err, setErr] = useState<string | null>(null);
  // Fix-up lists: machines with no model or no customer, filled in right in the row.
  const [gap, setGap] = useState<"" | "model" | "customer">("");
  const [fixed, setFixed] = useState<Record<string, { model?: string; customer?: string; updated_at?: string }>>({});
  const mayFix = can(me, "machines.edit");
  const rows: any[] = (data?.machines ?? []).map((m: any) => ({ ...m, ...(fixed[m.id] ?? {}) }));
  const missing = (k: "model" | "customer") => (data?.machines ?? []).filter((m: any) => !m[k]).length;
  const shown = gap ? rows.filter((m) => !(data?.machines ?? []).find((x: any) => x.id === m.id)?.[gap]) : rows;

  async function fix(m: any, k: "model" | "customer", value: string) {
    const v = value.trim();
    if (!v || v === (m[k] ?? "")) return;
    try {
      await api(`/machines/${encodeURIComponent(m.id)}`, { method: "PATCH", body: { [k]: v } });
      setFixed((f) => ({ ...f, [m.id]: { ...(f[m.id] ?? {}), [k]: v } }));
      toast(t("Saved"));
    } catch (x) {
      toast((x as Error).message);
    }
  }
  const cell = (m: any, k: "model" | "customer") =>
    gap && mayFix && (k === gap || !m[k])
      ? <input className="panel" style={{ padding: "6px 8px", font: "inherit", width: "100%", minWidth: 120 }} defaultValue={m[k] ?? ""} placeholder={k === "model" ? t("Model") : t("Customer")} aria-label={`${m.serial} ${k === "model" ? t("Model") : t("Customer")}`} onBlur={(e) => fix(m, k, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
      : (m[k] ?? "–");

  async function add(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api("/machines", { body: form });
      navigate(`/machines/${r.id}`);
    } catch (x) {
      setErr((x as Error).message);
    }
  }

  return (
    <>
      <PageHead title={t("Machines")} sub={t("Every Ronchi machine in the field, by machine number.")} tip="machines.head">
        {can(me, "machines.add") && can(me, "machines.edit") && <button className="btn" onClick={() => setImporting(!importing)}>{importing ? t("Cancel") : t("Import CSV")}</button>}
        {can(me, "machines.add") && <button className="btn primary" onClick={() => setAdding(!adding)}>{adding ? t("Cancel") : t("Add machine")}</button>}
      </PageHead>
      {importing && <ImportMachines onDone={() => { setImporting(false); setQuery(" "); setTimeout(() => setQuery(""), 0); }} />}
      {adding && (
        <form className="panel grid g2" onSubmit={add}>
          {(["serial", "model", "customer", "site"] as const).map((k) => (
            <div className="field" key={k}>
              <label htmlFor={`m-${k}`}>{{ serial: t("Machine number"), model: t("Model"), customer: t("Customer"), site: t("Site") }[k]}</label>
              <input id={`m-${k}`} value={form[k]} required={k === "serial"} placeholder={k === "serial" ? "3069MB, RA1018" : ""} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
            </div>
          ))}
          <ErrorNote error={err} />
          <div><button className="btn primary" type="submit">{t("Save machine")}</button></div>
        </form>
      )}
      <form className="row" onSubmit={(e) => { e.preventDefault(); setQuery(q); }}>
        <input className="panel" style={{ flex: 1, padding: "10px 12px", font: "inherit" }} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Search by machine number, model, customer or site")} aria-label={t("Search machines")} />
        <button className="btn" type="submit">{t("Search")}</button>
      </form>
      {!!data?.machines.length && (missing("model") > 0 || missing("customer") > 0 || gap) && (
        <div className="row">
          <div className="seg" role="radiogroup" aria-label={t("Show")}>
            {([["", t("All")], ["model", t("No model ({n})", { n: missing("model") })], ["customer", t("No customer ({n})", { n: missing("customer") })]] as const).map(([v, l]) => (
              <button key={v} type="button" role="radio" aria-checked={gap === v} className={gap === v ? "on" : ""} onClick={() => setGap(v)}>{l}</button>
            ))}
          </div>
          {gap && mayFix && <span className="muted">{t("Type in the row and press Enter. Each one saves by itself.")}</span>}
        </div>
      )}
      <ErrorNote error={error} />
      <div className="panel tbl">
        {data && !!data.machines.length && !shown.length && <Empty>{t("None left. Every machine here has one.")}</Empty>}
        {data && !data.machines.length && <Empty>{query ? t("No machines match.") : t("No machines yet. They'll be loaded from the MACHINE_MANUALS folders.")}</Empty>}
        {!!shown.length && (
          <table>
            <thead><tr><th>{t("Machine")}</th><th>{t("Model")}</th><th>{t("Customer")}</th><th>{t("Site")}</th></tr></thead>
            <tbody>
              {shown.slice(0, gap ? 300 : undefined).map((m: any) => (
                <tr key={m.id}>
                  <td className="mono"><Link to={`/machines/${m.id}`}>{m.serial}</Link></td>
                  <td>{cell(m, "model")}</td><td>{cell(m, "customer")}</td><td>{m.site ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

export function MachinePage({ id, me }: { id: string; me: Me }) {
  const { data, error, reload } = useLoad(() => api(`/machines/${encodeURIComponent(id)}`), [id], { live: true });
  const [edit, setEdit] = useState<any>(null);
  const [software, setSoftware] = useState<any>(null);
  if (error) return <ErrorNote error={error} />;
  if (!data) return null;
  const m = data.machine;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api(`/machines/${encodeURIComponent(id)}`, { method: "PATCH", body: edit }); // edit keeps the updated_at it started from
      setEdit(null);
      reload();
      toast(t("Saved"));
    } catch (x) {
      toast((x as Error).message);
    }
  }

  return (
    <>
      <PageHead title={m.serial} sub={[m.model, m.customer, m.site].filter(Boolean).join(" · ") || undefined}>
        <Link to="/machines" className="btn">{t("All machines")}</Link>
        {can(me, "machines.edit") && !edit && (
          <button className="btn" onClick={() => setEdit({ model: m.model ?? "", customer: m.customer ?? "", site: m.site ?? "", notes: m.notes ?? "", sharepointUrl: m.sharepoint_url ?? "", updated_at: m.updated_at })}>{t("Edit")}</button>
        )}
      </PageHead>
      {edit ? (
        <form className="panel grid g2" onSubmit={save}>
          {(["model", "customer", "site", "sharepointUrl"] as const).map((k) => (
            <div className="field" key={k}>
              <label htmlFor={`e-${k}`}>{{ model: t("Model"), customer: t("Customer"), site: t("Site"), sharepointUrl: t("SharePoint folder link") }[k]}</label>
              <input id={`e-${k}`} value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} />
            </div>
          ))}
          <div className="field" style={{ gridColumn: "1 / -1" }}>
            <label htmlFor="e-notes">{t("Notes")}</label>
            <textarea id="e-notes" value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
          </div>
          <div className="row"><button className="btn primary" type="submit">{t("Save")}</button><button className="btn" type="button" onClick={() => setEdit(null)}>{t("Cancel")}</button></div>
        </form>
      ) : (
        <div className="grid g2">
          <div className="panel">
            <h2>{t("Details")}</h2>
            <p style={{ whiteSpace: "pre-wrap" }}>{m.notes || <span className="muted">{t("No notes yet.")}</span>}</p>
            {m.sharepoint_url && <p><a href={m.sharepoint_url} target="_blank" rel="noopener noreferrer">{t("Open the SharePoint folder")}</a></p>}
            <p className="muted">{t("Updated {when}", { when: fmtTime(m.updated_at) })}</p>
          </div>
          <div className="panel">
            <h2>{t("Boards")}</h2>
            {data.boards.length ? data.boards.map((b: any) => <p key={b.id}><Link to={`/boards/${b.id}`}>{b.name}</Link></p>) : <Empty>{t("No boards for this machine yet.")}</Empty>}
            <Tip id="machines.later">{t("Manuals, service reports, history and remote sessions attach here in later steps.")}</Tip>
          </div>
          {data.jobs && (
            <div className="panel">
              <h2>{t("Jobs")}</h2>
              {data.jobs.length ? (
                <div className="tbl">
                  <table>
                    <tbody>
                      {data.jobs.map((j: any) => (
                        <tr key={j.id}><td><Link to={`/jobs/${j.id}`}>{j.job_number}</Link></td><td><JobStatusPill status={j.status} /></td><td className="muted">{j.first_day ? fmtDate(j.first_day) : ""}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <Empty>{t("No jobs for this machine yet.")}</Empty>}
            </div>
          )}
          {data.software && data.software.length > 0 && (
            <div className="panel" style={{ gridColumn: "1 / -1" }}>
              <h2>{t("Software backups")}</h2>
              <p className="muted">{t("This machine's own program and HMI backups. Open one, tick what you need and download.")}</p>
              {data.software.map((p: any) => (
                <p key={p.id}>
                  <button className="btn" type="button" onClick={() => setSoftware({ id: p.id, name: p.name, description: p.description ?? "", legacy: false, files: p.files, size: p.size })}>{p.name}</button>
                  {" "}<span className="muted">{t("{n} files", { n: p.files })}</span>
                </p>
              ))}
              {software && <SoftwarePicker pkg={software} onClose={() => setSoftware(null)} />}
            </div>
          )}
          {can(me, "kb.view") && <MachineAlarms serial={m.serial} />}
          {can(me, "kb.view") && <MachineHowTos serial={m.serial} />}
          {data.service && data.service.length > 0 && (
            <div className="panel" style={{ gridColumn: "1 / -1" }}>
              <h2>{t("Service history")}</h2>
              <p className="muted">{t("Past service projects for this machine. Each one opens its folder in SharePoint.")}</p>
              <div className="tbl">
                <table>
                  <tbody>
                    {data.service.map((s: any) => (
                      <tr key={s.id}>
                        <td className="muted">{s.year ?? ""}</td>
                        <td><a href={s.sharepoint_url} target="_blank" rel="noopener noreferrer">{s.project_no || s.title}</a></td>
                        <td>{s.project_no ? s.title : ""}</td>
                        <td className="muted">{s.customer}</td>
                        <td className="muted">{s.reports === 1 ? t("1 service report") : s.reports ? t("{n} service reports", { n: s.reports }) : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {data.serviceReports && data.serviceReports.length > 0 && (
            <div className="panel" style={{ gridColumn: "1 / -1" }}>
              <h2>{t("Service reports")}</h2>
              <p className="muted">{t("What was asked, what was done and what was left to do on past service visits, from the service reports in SharePoint.")}</p>
              {data.serviceReports.map((r: any) => (
                <details key={r.id} style={{ marginBottom: 6 }}>
                  <summary>
                    <span className="muted">{r.year ?? ""}</span> {r.project_no || t("Service report")}
                    {r.requested ? <span className="muted"> · {(String(r.requested).split("\n")[0] ?? "").slice(0, 110)}</span> : null}
                  </summary>
                  {r.requested && (<><h3>{t("Service requested")}</h3><p style={{ whiteSpace: "pre-wrap" }}>{r.requested}</p></>)}
                  {r.performed && (<><h3>{t("Work performed")}</h3><p style={{ whiteSpace: "pre-wrap" }}>{r.performed}</p></>)}
                  {r.follow_up && (<><h3>{t("Follow-up items")}</h3><p style={{ whiteSpace: "pre-wrap" }}>{r.follow_up}</p></>)}
                  <p><a href={r.sharepoint_url} target="_blank" rel="noopener noreferrer">{t("Open the workbook in SharePoint")}</a></p>
                </details>
              ))}
            </div>
          )}
          {(data.notes || data.catalog) && (
            <div className="panel">
              {data.catalog && (
                <>
                  <h2>{t("Parts catalog")}</h2>
                  <p>
                    {data.catalog.sheets
                      ? <Link to={`/catalog/m/${encodeURIComponent(m.id)}/catalog`}>{t("Open this machine's parts catalog ({n} sheets)", { n: data.catalog.sheets })}</Link>
                      : <span className="muted">{t("No parts catalog for this machine yet.")}</span>}
                  </p>
                </>
              )}
              {data.notes && (
                <>
                  <h2>{t("Knowledge base")}</h2>
                  {data.notes.length
                    ? data.notes.map((n: any) => <p key={n.id}><Link to={`/kb/${n.id}`}>{n.code ? `${n.code} · ` : ""}{n.title}</Link></p>)
                    : <Empty>{t("No notes for this machine yet.")}</Empty>}
                </>
              )}
            </div>
          )}
          {data.orders && (
            <div className="panel" style={{ gridColumn: "1 / -1" }}>
              <h2>{t("Change parts")}</h2>
              {data.orders.length ? (
                <div className="tbl">
                  <table>
                    <tbody>
                      {data.orders.map((o: any) => (
                        <tr key={o.id}><td><Link to={`/change-parts/${o.id}`}>{o.part || t("Order")}</Link></td><td><StatusPill status={o.status} /></td><td className="muted">{o.ship_date ?? ""}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <Empty>{t("No change-part orders for this machine.")}</Empty>}
            </div>
          )}
          {data.partsOrders && <div style={{ gridColumn: "1 / -1" }}><MachinePartsOrders orders={data.partsOrders} /></div>}
          <LinkedShipments me={me} machine={m.serial} />
        </div>
      )}
    </>
  );
}

function ImportMachines({ onDone }: { onDone: () => void }) {
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function pick(file: File | undefined) {
    setPreview(null);
    setErr(null);
    if (!file) return;
    const text = await file.text();
    setCsv(text);
    try {
      setPreview(await api("/machines/import", { body: { csv: text } }));
    } catch (x) {
      setErr((x as Error).message);
    }
  }
  async function confirm() {
    setBusy(true);
    try {
      const r = await api("/machines/import", { body: { csv, confirm: true } });
      toast(t("Added {n} machines", { n: r.imported }));
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="panel stack">
      <h2>{t("Import machines from a spreadsheet")}</h2>
      <p className="muted">{t("A CSV file with a Machine column, and if you have them Model, Customer, Site, SharePoint and Notes. Machines already here keep what they have; only their empty fields are filled in.")}</p>
      <div className="field">
        <label htmlFor="mi-file">{t("CSV file")}</label>
        <input id="mi-file" type="file" accept=".csv,text/csv" onChange={(e) => pick(e.target.files?.[0])} />
      </div>
      <ErrorNote error={err} />
      {preview && (
        <>
          <p>{t("{found} machines found: {adding} new, {updating} already here.", { found: preview.found, adding: preview.adding, updating: preview.updating })}</p>
          {!!preview.notMachines.length && <p className="muted">{t("Not machine numbers, left out")}: {preview.notMachines.join(", ")}</p>}
          <div className="row"><button className="btn primary" onClick={confirm} disabled={busy || !preview.found}>{t("Import {n} machines", { n: preview.found })}</button></div>
        </>
      )}
    </div>
  );
}
