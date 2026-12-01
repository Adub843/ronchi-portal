// How-tos from the machine manuals (Aaron, 2026-11-29, approved 2026-11-30): find a procedure by
// words or machine number and read it as the manual's own pages, pictures included. Shown as a tab
// in the Knowledge base and as a block on a machine's page.
import { useState } from "react";
import { api } from "../api";
import { t } from "../i18n";
import { Empty, ErrorNote, Link, useLoad } from "../components/ui";

interface Hit { id: string; title: string; area: string; skills: string | null; pages: number | null; machines: number; serial: string }
interface One { id: string; serial: string; machineId: string | null; title: string; area: string; skills: string | null; pages: number[]; lang: string | null; also: { id: string; serial: string }[] }

export function HowToPages({ id, onOther, fixed }: { id: string; onOther: (id: string) => void; fixed: boolean }) {
  const { data, error } = useLoad(() => api(`/howtos/${id}`), [id]);
  const h: One | null = data ?? null;
  return (
    <div className="ht-detail">
      <ErrorNote error={error} />
      {h && (
        <>
          <p className="ht-meta">
            <b>{t("Machine")}:</b> {h.machineId ? <Link to={`/machines/${h.machineId}`}>{h.serial}</Link> : h.serial}
            {h.skills && <> · <b>{t("Who does it")}:</b> {h.skills}</>}
            {" · "}{h.pages.length === 1 ? t("Manual page {a}", { a: h.pages[0]! }) : t("Manual pages {a} to {b}", { a: h.pages[0]!, b: h.pages[h.pages.length - 1]! })}
          </p>
          {!fixed && !!h.also.length && (
            <p className="ht-also">
              <b>{t("Same procedure in the manual of")}:</b>{" "}
              {h.also.slice(0, 60).map((o) => <button key={o.id} type="button" className="btn small" onClick={() => onOther(o.id)}>{o.serial}</button>)}
              {h.also.length > 60 && <span className="muted"> {t("and {n} more", { n: h.also.length - 60 })}</span>}
            </p>
          )}
          <div className="ht-pages">
            {h.pages.map((p) => (
              <img key={p} src={`/api/howtos/page/${encodeURIComponent(h.serial)}/${p}`} alt={t("Manual page {a}", { a: p })} loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} />
            ))}
          </div>
          <p className="muted al-src">{t("Pages from the machine's instruction manual. The procedure can start or end part way down a page.")}</p>
        </>
      )}
    </div>
  );
}

/** `machine` fixes the list to one machine (the block on a machine's page). */
export function HowToFinder({ machine }: { machine?: string }) {
  const [q, setQ] = useState("");
  const [m, setM] = useState("");
  const [asked, setAsked] = useState<{ q: string; machine: string }>({ q: "", machine: machine ?? "" });
  const [open, setOpen] = useState<string | null>(null);
  const [swap, setSwap] = useState<Record<string, string>>({});
  const stats = useLoad(() => api("/howtos/stats"), []);
  const params = new URLSearchParams();
  if (asked.q) params.set("q", asked.q);
  if (asked.machine) params.set("machine", asked.machine);
  const wanted = !!asked.q || !!asked.machine;
  const { data, error } = useLoad(() => (wanted ? api(`/howtos?${params.toString()}`) : Promise.resolve(null)), [asked.q, asked.machine]);
  const hits: Hit[] = data?.results ?? [];
  const on: string | undefined = data?.machine ?? undefined;
  const none = stats.data && !stats.data.howtos;

  return (
    <section className={machine ? "al al-inline" : "al"}>
      <form className="al-search" role="search" onSubmit={(e) => { e.preventDefault(); setOpen(null); setAsked({ q: q.trim(), machine: machine ?? m.trim() }); }}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("What you want to do, for example replace nozzle")} aria-label={t("What you want to do, for example replace nozzle")} maxLength={80} />
        {!machine && <input type="search" className="al-machine" value={m} onChange={(e) => setM(e.target.value)} placeholder={t("Machine number (optional)")} aria-label={t("Machine number (optional)")} maxLength={20} />}
        <button className="btn primary" type="submit">{t("Find how-to")}</button>
      </form>
      {!machine && stats.data && !none && (
        <p className="muted al-count">{t("{a} how-tos from the manuals of {m} machines.", { a: stats.data.howtos.toLocaleString(), m: stats.data.machines })}</p>
      )}
      {none && <Empty>{t("No how-tos from the manuals are loaded yet.")}</Empty>}
      <ErrorNote error={error} />
      {data && !on && data.machines?.length > 1 && (
        <p className="al-pick">{t("Which machine?")} {data.machines.map((s: string) => <button key={s} type="button" className="btn small" onClick={() => { setM(s); setAsked({ q: asked.q, machine: s }); }}>{s}</button>)}</p>
      )}
      {data && wanted && !hits.length && !(data.machines?.length > 1) && (
        <Empty>{asked.machine && !on ? t("No how-tos are loaded for machine {serial}.", { serial: asked.machine }) : t("No how-to matches.")}</Empty>
      )}
      {!!hits.length && (
        <div className="panel tbl al-list">
          {on && !machine && <h2>{t("How-tos of machine {serial}", { serial: on })}</h2>}
          <table>
            <thead><tr><th>{t("How-to")}</th><th>{t("Area")}</th><th>{t("Who does it")}</th>{!on && <th>{t("Machines")}</th>}<th /></tr></thead>
            <tbody>
              {hits.map((h) => {
                const isOpen = open === h.id;
                return [
                  <tr key={h.id} className={isOpen ? "on" : undefined}>
                    <td>{h.title}</td>
                    <td>{t(h.area)}</td>
                    <td>{h.skills ?? ""}</td>
                    {!on && <td>{h.machines}</td>}
                    <td><button type="button" className="btn small" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : h.id)}>{isOpen ? t("Close") : t("Open")}</button></td>
                  </tr>,
                  isOpen && <tr key={`${h.id}:d`} className="al-open"><td colSpan={on ? 4 : 5}><HowToPages id={swap[h.id] ?? h.id} fixed={!!on} onOther={(other) => setSwap({ ...swap, [h.id]: other })} /></td></tr>,
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The block on a machine's page. Nothing is shown for a machine with no how-tos loaded. */
export function MachineHowTos({ serial }: { serial: string }) {
  const { data } = useLoad(() => api(`/howtos?machine=${encodeURIComponent(serial.replace(/\s+/g, ""))}`).catch(() => null), [serial]);
  if (!data?.machine || !data.results?.length) return null;
  return (
    <details className="panel ht-block" style={{ gridColumn: "1 / -1" }}>
      <summary><h2>{t("How-tos from the manual")}</h2> <span className="muted">{t("{n} procedures from this machine's manual, with the manual's pictures.", { n: data.results.length })}</span></summary>
      <HowToFinder machine={data.machine} />
    </details>
  );
}
