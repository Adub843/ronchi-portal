// Alarm help from the machine manuals (Aaron, 2026-11-29): look an alarm up by number, by words in
// the message or by machine number, and read the manual's description, consequence, possible causes
// and procedure. Shown as a tab in the Knowledge base and as a block on a machine's page.
import { useState } from "react";
import { api } from "../api";
import { t } from "../i18n";
import { Empty, ErrorNote, Link, useLoad } from "../components/ui";

interface Hit { code: number; text: string; hasHelp: boolean; machines: number }
interface Variant {
  text: string;
  note: { title: string | null; description: string | null; consequence: string | null; causes: string | null; procedure: string | null } | null;
  machines: { serial: string; id: string | null; customer: string | null; manual: string | null }[];
}

/** The loader sends causes and steps one per line; show them as a list, or as plain text when there is one. */
function Lines({ text, bullets }: { text: string; bullets?: boolean }) {
  const parts = text.split("\n").map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return <>{text}</>;
  return <ul className={bullets ? "al-causes" : "al-steps"}>{parts.map((s, k) => <li key={k}>{s}</li>)}</ul>;
}

function Detail({ code, machine }: { code: number; machine?: string }) {
  const { data, error } = useLoad(() => api(`/alarms/code/${code}${machine ? `?machine=${encodeURIComponent(machine)}` : ""}`), [code, machine]);
  // versions with a cause and fix page first
  const variants: Variant[] = [...(data?.variants ?? [])].sort((a: Variant, b: Variant) => Number(!!b.note) - Number(!!a.note));
  return (
    <div className="al-detail">
      <ErrorNote error={error} />
      {variants.map((v, i) => (
        <article key={i} className="al-variant">
          <h3><span className="mono">{code}</span> {v.text}</h3>
          {!v.note && <p className="muted">{t("The manual lists this alarm but has no cause and fix page for it.")}</p>}
          {v.note && (
            <dl className="al-dl">
              {v.note.description && <><dt>{t("What it means")}</dt><dd>{v.note.description}</dd></>}
              {v.note.consequence && <><dt>{t("What the machine does")}</dt><dd>{v.note.consequence}</dd></>}
              {v.note.causes && <><dt>{t("Possible causes")}</dt><dd><Lines text={v.note.causes} bullets /></dd></>}
              {v.note.procedure && <><dt>{t("What to do")}</dt><dd><Lines text={v.note.procedure} /></dd></>}
            </dl>
          )}
          {!machine && (
            <p className="al-on">
              <b>{v.machines.length === 1 ? t("On 1 machine") : t("On {n} machines", { n: v.machines.length })}:</b>{" "}
              {v.machines.slice(0, 80).map((m, k) => (
                <span key={m.serial}>{k ? ", " : ""}{m.id ? <Link to={`/machines/${m.id}`}>{m.serial}</Link> : m.serial}</span>
              ))}
              {v.machines.length > 80 && <span className="muted"> {t("and {n} more", { n: v.machines.length - 80 })}</span>}
            </p>
          )}
          <p className="muted al-src">{t("From the machine's instruction manual, chapter Alarms, warnings and events.")}</p>
        </article>
      ))}
    </div>
  );
}

/** `machine` fixes the search to one machine (the block on a machine's page). */
export function AlarmHelp({ machine }: { machine?: string }) {
  const [q, setQ] = useState("");
  const [m, setM] = useState("");
  const [asked, setAsked] = useState<{ q: string; machine: string }>({ q: "", machine: machine ?? "" });
  const [open, setOpen] = useState<number | null>(null);
  const stats = useLoad(() => api("/alarms/stats"), []);
  const params = new URLSearchParams();
  if (asked.q) params.set("q", asked.q);
  if (asked.machine) params.set("machine", asked.machine);
  const wanted = machine ? !!asked.q || asked.machine === machine : !!asked.q || !!asked.machine;
  const { data, error } = useLoad(() => (wanted ? api(`/alarms?${params.toString()}`) : Promise.resolve(null)), [asked.q, asked.machine]);
  const hits: Hit[] = data?.results ?? [];
  const on: string | undefined = data?.machine ?? undefined;
  const none = stats.data && !stats.data.alarms;

  return (
    <section className={machine ? "al al-inline" : "al"}>
      <form className="al-search" role="search" onSubmit={(e) => { e.preventDefault(); setOpen(null); setAsked({ q: q.trim(), machine: machine ?? m.trim() }); }}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Alarm number, or words from the message")} aria-label={t("Alarm number, or words from the message")} maxLength={80} />
        {!machine && <input type="search" className="al-machine" value={m} onChange={(e) => setM(e.target.value)} placeholder={t("Machine number (optional)")} aria-label={t("Machine number (optional)")} maxLength={20} />}
        <button className="btn primary" type="submit">{t("Find alarm")}</button>
      </form>
      {!machine && stats.data && !none && (
        <p className="muted al-count">{t("{a} alarms from the manuals of {m} machines, {n} with a cause and fix page.", { a: stats.data.alarms.toLocaleString(), m: stats.data.machines, n: stats.data.notes })}</p>
      )}
      {none && <Empty>{t("No alarm lists are loaded yet.")}</Empty>}
      <ErrorNote error={error} />
      {data && !on && data.machines?.length > 1 && (
        <p className="al-pick">{t("Which machine?")} {data.machines.map((s: string) => <button key={s} type="button" className="btn small" onClick={() => { setM(s); setAsked({ q: asked.q, machine: s }); }}>{s}</button>)}</p>
      )}
      {data && wanted && !hits.length && !(data.machines?.length > 1) && (
        <Empty>{asked.machine && !on ? t("No alarm list is loaded for machine {serial}.", { serial: asked.machine }) : t("No alarm matches.")}</Empty>
      )}
      {!!hits.length && (
        <div className="panel tbl al-list">
          {on && !machine && <h2>{t("Alarms of machine {serial}", { serial: on })}</h2>}
          <table>
            <thead><tr><th>{t("Alarm")}</th><th>{t("Message")}</th>{!on && <th>{t("Machines")}</th>}<th /></tr></thead>
            <tbody>
              {hits.map((h) => {
                const isOpen = open === h.code;
                return [
                  <tr key={`${h.code}:${h.text}`} className={isOpen ? "on" : undefined}>
                    <td className="mono">{h.code}</td>
                    <td>{h.text}</td>
                    {!on && <td>{h.machines}</td>}
                    <td><button type="button" className="btn small" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : h.code)}>{h.hasHelp ? t("Cause and fix") : t("Details")}</button></td>
                  </tr>,
                  isOpen && <tr key={`${h.code}:d`} className="al-open"><td colSpan={on ? 3 : 4}><Detail code={h.code} machine={on} /></td></tr>,
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The block on a machine's page. Nothing is shown for a machine whose manual has no alarm list loaded. */
export function MachineAlarms({ serial }: { serial: string }) {
  const { data } = useLoad(() => api(`/alarms?machine=${encodeURIComponent(serial.replace(/\s+/g, ""))}`).catch(() => null), [serial]);
  if (!data?.machine || !data.results?.length) return null;
  return (
    <div className="panel" style={{ gridColumn: "1 / -1" }}>
      <h2>{t("Alarm help")}</h2>
      <p className="muted">{t("{n} alarms from this machine's manual. Type the number on the screen to see the cause and the fix.", { n: data.results.length })}</p>
      <AlarmHelp machine={data.machine} />
    </div>
  );
}
