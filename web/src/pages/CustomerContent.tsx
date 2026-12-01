// Alarm help and training for a customer company (Customers page, under each company):
// which of the two the company sees, and for each of its machines what is ready to publish, what
// is held as Ronchi only, and the Publish button. Entries about live electrical work, passwords or
// parameter changes are held until someone approves that entry.
import { useState } from "react";
import { api, can, fmtTime, type Me } from "../api";
import { t } from "../i18n";
import { ErrorNote, toast, useLoad } from "../components/ui";

const enc = encodeURIComponent;
const REASON: Record<string, string> = { installation: "Installation", decommissioning: "Decommissioning", electrician: "Work for an electrician", "kept by Ronchi": "Kept by a person at Ronchi" };

export function CompanyModules({ co, onChange }: { co: any; onChange: () => void }) {
  // The tick shows at once; it goes back if the save fails.
  const [shown, setShown] = useState<{ alarms: boolean; training: boolean }>({ alarms: !!co.modules?.alarms, training: !!co.modules?.training });
  const set = async (which: "alarms" | "training", on: boolean) => {
    setShown((x) => ({ ...x, [which]: on }));
    try {
      await api(`/customers/${enc(co.id)}`, { method: "PATCH", body: { modules: { [which]: on } } });
      toast(t("Saved"));
      onChange();
    } catch (x) {
      setShown((v) => ({ ...v, [which]: !on }));
      toast((x as Error).message);
    }
  };
  return (
    <>
      <h3>{t("What they see on the customer site")}</h3>
      <div className="row" style={{ gap: 18, flexWrap: "wrap" }}>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked disabled /> {t("Parts catalog")}</label>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={shown.alarms} onChange={(e) => set("alarms", e.target.checked)} /> {t("Alarm help")}</label>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={shown.training} onChange={(e) => set("training", e.target.checked)} /> {t("Training")}</label>
      </div>
      <p className="muted">{t("They only ever see their own machines. Alarm help and training show what has been published for each machine below.")}</p>
    </>
  );
}

export function CompanyContent({ co, me }: { co: any; me: Me }) {
  if (!co.machines.length) return null;
  return (
    <>
      <h3>{t("Alarm help and training for their machines")}</h3>
      <p className="muted">{t("Operator and maintenance material from the machine's manual goes to the customer. Anything about live electrical work, passwords or parameter changes, electrician work, installation and decommissioning stays Ronchi only until someone approves that entry.")}</p>
      {co.machines.map((m: any) => <MachineContent key={m.serial} serial={m.serial} me={me} />)}
    </>
  );
}

function MachineContent({ serial, me }: { serial: string; me: Me }) {
  const { data, error, reload } = useLoad(() => api(`/customers/content/${enc(serial)}`), [serial]);
  const [busy, setBusy] = useState<string | null>(null);
  const [review, setReview] = useState(false);
  const canPublish = can(me, "catalog.publish");
  const canApprove = can(me, "kb.publish");

  async function publish() {
    setBusy(t("Publishing…"));
    try {
      const r = await api(`/customers/content/${enc(serial)}/publish`, { body: {} });
      const pages: number[] = r.pages;
      let missing = 0;
      for (let i = 0; i < pages.length; i += 8) {
        setBusy(t("Copying page pictures: {done} of {total}", { done: i, total: pages.length }));
        const c = await api(`/customers/content/${enc(serial)}/pages`, { body: { pages: pages.slice(i, i + 8) } });
        missing += c.missing.length;
      }
      toast(missing ? t("Published. {n} page pictures were not found.", { n: missing }) : t("Published"));
      reload();
    } catch (x) {
      toast((x as Error).message);
    } finally {
      setBusy(null);
    }
  }
  async function takeDown() {
    if (!confirm(t("Take the alarm help and training of machine {serial} off the customer site?", { serial }))) return;
    try {
      await api(`/customers/content/${enc(serial)}`, { method: "DELETE" });
      toast(t("Taken down"));
      reload();
    } catch (x) {
      toast((x as Error).message);
    }
  }
  async function decide(h: any, ok: boolean) {
    try {
      await api("/customers/content/decide", { body: { kind: h.kind, key: h.key, ok } });
      reload();
    } catch (x) {
      toast((x as Error).message);
    }
  }

  if (error) return <div className="cc-machine"><b className="mono">{serial}</b> <ErrorNote error={error} /></div>;
  if (!data) return <div className="cc-machine muted"><b className="mono">{serial}</b> …</div>;
  const nothing = !data.loaded.alarms && !data.loaded.howtos;
  const waiting = data.held.filter((h: any) => h.state !== "approved");
  return (
    <div className="cc-machine stack">
      <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
        <b className="mono">{serial}</b>
        {nothing ? <span className="muted">{t("No alarm list or how-tos are loaded for this machine yet.")}</span> : (
          <span>{t("Ready for the customer: {a} alarms, {h} with help, {p} procedures", { a: data.ready.alarms, h: data.ready.help, p: data.ready.howtos })}</span>
        )}
        {!!waiting.length && <span className="cv-tag">{t("{n} held as Ronchi only", { n: waiting.length })}</span>}
        <span className="spacer" />
        {data.published
          ? <span className="muted">{t("Published {when}", { when: fmtTime(data.published.at) })}</span>
          : !nothing && <span className="muted">{t("Not published")}</span>}
      </div>
      {!nothing && (
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {canPublish && <button className="btn small primary" disabled={!!busy} onClick={publish}>{busy ?? (data.published ? t("Publish again") : t("Publish to the customer site"))}</button>}
          {canPublish && data.published && <button className="btn small danger" disabled={!!busy} onClick={takeDown}>{t("Take down")}</button>}
          {!!data.held.length && <button className="btn small" aria-expanded={review} onClick={() => setReview(!review)}>{review ? t("Close the held entries") : t("Review the held entries")}</button>}
        </div>
      )}
      {review && (
        <div className="tbl">
          <table>
            <thead><tr><th>{t("Entry")}</th><th>{t("Kind")}</th><th>{t("Held because")}</th><th /></tr></thead>
            <tbody>
              {data.held.map((h: any) => (
                <tr key={`${h.kind}|${h.key}`}>
                  <td>{h.title}{!(h.kind === "note" && /^Alarms? \d/.test(h.title)) && <small className="cv-maker">{h.kind === "note" ? t("Alarms {list}", { list: h.detail }) : h.detail}</small>}</td>
                  <td>{h.kind === "note" ? t("Alarm help") : t("Procedure")}</td>
                  <td>{h.reason.startsWith("names ") ? t("It names another customer, site or machine: {what}", { what: h.reason.slice(6) }) : REASON[h.reason] ? t(REASON[h.reason]!) : h.reason ? t("It mentions: {what}", { what: h.reason }) : "–"}</td>
                  <td className="row" style={{ gap: 6 }}>
                    {h.state === "approved" && <span className="cv-tag">{t("Approved for customers")}</span>}
                    {h.state === "kept" && !h.reason.startsWith("names ") && <span className="cv-tag">{t("Kept Ronchi only")}</span>}
                    {canApprove && !h.reason.startsWith("names ") && (h.state === "approved"
                      ? <button className="btn small" onClick={() => decide(h, false)}>{t("Take the approval back")}</button>
                      : <button className="btn small" onClick={() => decide(h, true)}>{t("Approve for customers")}</button>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">{t("An approval covers the same page on every machine. Press Publish again to send approved entries to the customer site.")}</p>
        </div>
      )}
    </div>
  );
}
