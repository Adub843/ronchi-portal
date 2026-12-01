// Training from the machine manuals (Aaron, 2026-11-29, approved 2026-11-30): for one machine, an
// operator course (the basics) and a technician course (the rest) made of that machine's how-tos, a check drawn from its
// alarm help, and a sign-off sheet to print. A tab in the Knowledge base.
import { useState } from "react";
import { api, can, type Me } from "../api";
import { t } from "../i18n";
import { Empty, ErrorNote, toast, useLoad } from "../components/ui";
import { HowToPages } from "./HowTos";
import logoUrl from "../assets/ronchi-logo.png";

type Track = "operator" | "maintenance";
interface Lesson { id: string; title: string; skills: string | null; pages: number; doneAt: string | null }
interface Course {
  machine: string; track: Track; lessons: number; done: number; complete: boolean; person?: string; model?: string | null;
  modules: { key: string; title: string; lessons: Lesson[] }[];
  check: { available: boolean; attempts: number; score: number | null; total: number | null; passedAt: string | null };
}
const TRACK_NAME: Record<Track, string> = { operator: "Operator course", maintenance: "Technician course" };
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : "");

function Bar({ k }: { k: Course }) {
  return (
    <div className="tr-bar">
      <progress max={Math.max(1, k.lessons)} value={k.done} aria-label={t("Lessons read")} />
      <span>{t("{a} of {b} lessons read", { a: k.done, b: k.lessons })}</span>
      {k.check.available && <span className={k.check.passedAt ? "tr-ok" : "muted"}>{k.check.passedAt ? t("Check passed {a} of {b}", { a: k.check.score ?? 0, b: k.check.total ?? 0 }) : t("Check not passed yet")}</span>}
      {k.complete && <span className="tr-ok">{t("Course complete")}</span>}
    </div>
  );
}

function Check({ machine, track, onDone }: { machine: string; track: Track; onDone: () => void }) {
  const [round, setRound] = useState(0);
  const { data, error } = useLoad(() => api(`/training/check?machine=${encodeURIComponent(machine)}&track=${track}`), [machine, track, round]);
  const [picked, setPicked] = useState<Record<number, number>>({});
  const [result, setResult] = useState<{ score: number; total: number; passed: boolean; results: { right: boolean; answer: string }[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const qs: { alarm: number; message: string; prompt: string; options: string[] }[] = data?.questions ?? [];
  async function send() {
    try {
      setErr(null);
      setResult(await api("/training/check", { method: "POST", body: { machine, track, answers: qs.map((_, i) => picked[i] ?? -1) } }));
      onDone();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }
  return (
    <div className="tr-check">
      <ErrorNote error={error ?? err} />
      {!!qs.length && <p className="muted">{t("{n} questions about this machine's alarms. {p} right answers pass.", { n: qs.length, p: data.pass })}</p>}
      {qs.map((q, i) => (
        <fieldset key={`${round}:${i}`} className="tr-q" disabled={!!result}>
          <legend>{i + 1}. {t("Alarm")} <span className="mono">{q.alarm}</span> {q.message}</legend>
          <p>{t(q.prompt)}</p>
          {q.options.map((o, k) => (
            <label key={k} className={result && o === result.results[i]!.answer ? "tr-right" : result && picked[i] === k ? "tr-wrong" : undefined}>
              <input type="radio" name={`q${round}-${i}`} checked={picked[i] === k} onChange={() => setPicked({ ...picked, [i]: k })} /> {o}
            </label>
          ))}
        </fieldset>
      ))}
      {!!qs.length && !result && <button type="button" className="btn primary" disabled={Object.keys(picked).length < qs.length} onClick={send}>{t("Hand in the check")}</button>}
      {result && (
        <p className={result.passed ? "tr-ok" : "tr-bad"} role="status">
          {result.passed ? t("Passed: {a} of {b} right.", { a: result.score, b: result.total }) : t("Not passed: {a} of {b} right. The right answers are marked in green.", { a: result.score, b: result.total })}{" "}
          {!result.passed && <button type="button" className="btn small" onClick={() => { setPicked({}); setResult(null); setRound(round + 1); }}>{t("Try again with new questions")}</button>}
        </p>
      )}
    </div>
  );
}

function Sheet({ machine, track, user, onClose }: { machine: string; track: Track; user?: string; onClose: () => void }) {
  const { data, error } = useLoad(() => api(`/training/sheet?machine=${encodeURIComponent(machine)}&track=${track}${user ? `&user=${encodeURIComponent(user)}` : ""}`), [machine, track, user]);
  const k: Course | null = data ?? null;
  return (
    <div className="printdoc">
      <div className="row noprint" style={{ marginBottom: 12 }}>
        <button className="btn primary" onClick={() => window.print()}>{t("Print or save as PDF")}</button>
        <button className="btn" onClick={onClose}>{t("Close")}</button>
      </div>
      <ErrorNote error={error} />
      {k && (
        <div className="paper">
          <div className="row" style={{ alignItems: "flex-start" }}>
            <img src={logoUrl} alt="Ronchi" style={{ height: 40 }} />
            <span className="spacer" />
            <div style={{ textAlign: "right" }}>
              <h1 style={{ margin: 0 }}>{t("Training record")}</h1>
              <div>{t(TRACK_NAME[k.track])}</div>
              <div>{t("Machine")} <span className="mono">{k.machine}</span>{k.model ? ` · ${k.model}` : ""}</div>
            </div>
          </div>
          <p><b>{t("Trainee")}:</b> {k.person}</p>
          {k.modules.map((m) => (
            <div key={m.key}>
              <h3>{t(m.title)}</h3>
              <table className="mini" style={{ width: "100%" }}>
                <thead><tr><th style={{ textAlign: "left" }}>{t("Lesson")}</th><th style={{ textAlign: "left", width: 120 }}>{t("Read on")}</th></tr></thead>
                <tbody>{m.lessons.map((l) => <tr key={l.id}><td>{l.title}</td><td>{day(l.doneAt) || "________"}</td></tr>)}</tbody>
              </table>
            </div>
          ))}
          {k.check.available && <p><b>{t("Check")}:</b> {k.check.passedAt ? t("Passed {a} of {b} on {d}", { a: k.check.score ?? 0, b: k.check.total ?? 0, d: day(k.check.passedAt) }) : t("Not passed yet")}</p>}
          <div className="row sign">
            <div style={{ flex: 1 }}>{t("Trainee signature")}</div>
            <div style={{ flex: 1 }}>{t("Trainer name and signature")}</div>
            <div style={{ flex: "0 0 140px" }}>{t("Date")}</div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Training checklist sheet (Aaron, 2026-12-01): a stand-alone document for training a customer's
 * people on site. It lists this machine's functions from its own manual with an empty box per
 * person. Nothing is ticked or kept in the portal: the field service engineer prints it or saves
 * it as a PDF, fills it in on site and attaches it to the service report.
 */
// One tick column per line: the numbered name boxes came out (Aaron, 2026-12-01: "take it out").
// Names and signatures of everyone trained go in the list at the bottom.
const SHEET_PEOPLE = 6;
// Lines every checklist has by area, whatever the manual says (Aaron, 2026-12-01: "grip open and close
// position ... add that", then "flowmeter programming, liquid filling basics, adjusting the P.I.D.
// parameters, product pressure, filling area, capping area"). Fillers get the filling area, cappers
// the capping area, a monoblock (MB) both.
const AREAS: { title: string; lines: string[]; applies: (machine: string, model: string | null) => boolean }[] = [
  {
    title: "Filling area",
    lines: ["Liquid filling basics", "Flowmeter programming", "Adjusting the P.I.D. parameters", "Product pressure"],
    applies: (machine, model) => /(RI|MB|RM)$/i.test(machine) || /filler|exacta|riempitrice|monoblock/i.test(model ?? ""),
  },
  {
    title: "Capping area",
    lines: ["Grippers open and close position", "Fingers open and close position"],
    applies: (machine, model) => /(TP|MB)$/i.test(machine) || /capper|sirio|tappatrice|monoblock/i.test(model ?? ""),
  },
];
function ChecklistSheet({ machine, onClose }: { machine: string; onClose: () => void }) {
  const op = useLoad(() => api(`/training/sheet?machine=${encodeURIComponent(machine)}&track=operator`), [machine]);
  const te = useLoad(() => api(`/training/sheet?machine=${encodeURIComponent(machine)}&track=maintenance`), [machine]);
  const [show, setShow] = useState<Record<Track, boolean>>({ operator: true, maintenance: true });
  const courses = ([op.data, te.data] as (Course | null)[]).filter((k): k is Course => !!k && show[k.track] && k.modules.length > 0);
  const model = (op.data as Course | null)?.model ?? (te.data as Course | null)?.model ?? null;
  return (
    <div className="printdoc">
      <div className="row noprint" style={{ marginBottom: 12, flexWrap: "wrap" }}>
        <button className="btn primary" onClick={() => window.print()}>{t("Print or save as PDF")}</button>
        <button className="btn" onClick={onClose}>{t("Close")}</button>
        <label><input type="checkbox" checked={show.operator} onChange={(e) => setShow({ ...show, operator: e.target.checked })} /> {t("Operator training")}</label>
        <label><input type="checkbox" checked={show.maintenance} onChange={(e) => setShow({ ...show, maintenance: e.target.checked })} /> {t("Technician training")}</label>
      </div>
      <p className="muted noprint">{t("This sheet is a document on its own. Nothing is ticked or saved in the portal. Print it or save it as a PDF, fill it in on site and attach it to the service report.")}</p>
      <ErrorNote error={op.error ?? te.error} />
      {(op.data || te.data) && (
        <div className="paper tr-sheet">
          <div className="row" style={{ alignItems: "flex-start" }}>
            <img src={logoUrl} alt="Ronchi" style={{ height: 40 }} />
            <span className="spacer" />
            <div style={{ textAlign: "right" }}>
              <h1 style={{ margin: 0 }}>{t("Training checklist")}</h1>
              <div>{t("Machine")} <span className="mono">{machine}</span>{model ? ` · ${model}` : ""}</div>
            </div>
          </div>
          <div className="tr-sheet-fields">
            <div>{t("Customer")}</div><div>{t("Job number")}</div><div>{t("Date")}</div><div>{t("Trained by (field service engineer)")}</div>
          </div>
          <p className="tr-sheet-how">{t("Tick the box when the line has been trained. Everyone trained writes their name and signs at the bottom.")}</p>
          {!courses.length && <p>{t("This machine's manual has no lessons for this course.")}</p>}
          {courses.map((k) => (
            <table key={k.track} className="tr-sheet-grid">
              <thead>
                <tr><th className="tr-sheet-line">{t(k.track === "operator" ? "Operator training" : "Technician training")}</th><th className="tr-sheet-done">{t("Trained")}</th></tr>
              </thead>
              <tbody>
                {k.modules.map((m) => [
                  <tr key={m.key} className="tr-sheet-group"><td colSpan={2}>{t(m.title)}</td></tr>,
                  ...m.lessons.map((l) => <tr key={l.id}><td>{l.title}</td><td className="tr-sheet-box"><i /></td></tr>),
                ])}
                {[1, 2, 3].map((n) => <tr key={`w${n}`}><td className="tr-sheet-write">{n === 1 ? t("Other (write in)") : " "}</td><td className="tr-sheet-box"><i /></td></tr>)}
              </tbody>
            </table>
          ))}
          {AREAS.some((a) => a.applies(machine, model)) && (
            <table className="tr-sheet-grid">
              <thead><tr><th className="tr-sheet-line">{t("Machine areas")}</th><th className="tr-sheet-done">{t("Trained")}</th></tr></thead>
              <tbody>
                {AREAS.filter((a) => a.applies(machine, model)).map((a) => [
                  <tr key={a.title} className="tr-sheet-group"><td colSpan={2}>{t(a.title)}</td></tr>,
                  ...a.lines.map((l) => <tr key={l}><td>{t(l)}</td><td className="tr-sheet-box"><i /></td></tr>),
                ])}
              </tbody>
            </table>
          )}
          <table className="tr-sheet-people">
            <thead><tr><th>{t("Name of each person trained")}</th><th>{t("Signature")}</th></tr></thead>
            <tbody>{Array.from({ length: SHEET_PEOPLE }, (_, n) => <tr key={n}><td /><td /></tr>)}</tbody>
          </table>
          <div className="row sign">
            <div style={{ flex: 1 }}>{t("Field service engineer signature")}</div>
            <div style={{ flex: 1 }}>{t("Customer supervisor name and signature")}</div>
            <div style={{ flex: "0 0 140px" }}>{t("Date")}</div>
          </div>
          <p className="tr-sheet-foot">{t("The lines come from this machine's own manual. More than {n} people: use a second copy.", { n: SHEET_PEOPLE })}</p>
        </div>
      )}
    </div>
  );
}

function CourseView({ me, machine, track, onBack }: { me: Me | null; machine: string; track: Track; onBack: () => void }) {
  const { data, error, reload } = useLoad(() => api(`/training/course?machine=${encodeURIComponent(machine)}&track=${track}`), [machine, track]);
  const trainer = can(me, "kb.publish");
  const people = useLoad(() => (trainer ? api(`/training/people?machine=${encodeURIComponent(machine)}&track=${track}`) : Promise.resolve(null)), [machine, track, trainer]);
  const [open, setOpen] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [sheet, setSheet] = useState<{ user?: string } | null>(null);
  const k: Course | null = data ?? null;
  // The tick shows at once; the saved state follows.
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  async function tick(l: Lesson, done: boolean) {
    setTicked((x) => ({ ...x, [l.id]: done }));
    try { await api("/training/lesson", { method: "POST", body: { id: l.id, done } }); reload(); people.reload(); }
    catch (e) { setTicked((x) => { const y = { ...x }; delete y[l.id]; return y; }); toast(e instanceof Error ? e.message : String(e)); }
  }
  if (sheet) return <Sheet machine={machine} track={track} user={sheet.user} onClose={() => setSheet(null)} />;
  return (
    <section className="tr">
      <div className="row">
        <button type="button" className="btn small" onClick={onBack}>{t("All courses")}</button>
        <h2 style={{ margin: 0 }}>{t(TRACK_NAME[track])} · <span className="mono">{machine}</span></h2>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={() => setSheet({})}>{t("Sign-off sheet")}</button>
      </div>
      <ErrorNote error={error} />
      {k && <Bar k={k} />}
      {k && !k.modules.length && <Empty>{t("This machine's manual has no lessons for this course.")}</Empty>}
      {k?.modules.map((m, mi) => (
        <div key={m.key} className="panel tr-module">
          <h3>{t("Module {n}", { n: mi + 1 })}: {t(m.title)} <span className="muted">{m.lessons.filter((l) => l.doneAt).length}/{m.lessons.length}</span></h3>
          <ul className="tr-lessons">
            {m.lessons.map((l) => (
              <li key={l.id}>
                <div className="tr-lesson">
                  <label><input type="checkbox" checked={ticked[l.id] ?? !!l.doneAt} onChange={(e) => tick(l, e.target.checked)} /> <span>{t("Read")}</span></label>
                  <span className="tr-title">{l.title}{l.skills && <span className="muted"> · {l.skills}</span>}</span>
                  <button type="button" className="btn small" aria-expanded={open === l.id} onClick={() => setOpen(open === l.id ? null : l.id)}>{open === l.id ? t("Close") : t("Open")}</button>
                </div>
                {open === l.id && <HowToPages id={l.id} fixed onOther={() => undefined} />}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {k?.check.available && (
        <div className="panel tr-module">
          <h3>{t("Check")}</h3>
          {k.check.passedAt && !checking && <p className="tr-ok">{t("Check passed {a} of {b}", { a: k.check.score ?? 0, b: k.check.total ?? 0 })}</p>}
          {!checking ? <button type="button" className="btn" onClick={() => setChecking(true)}>{k.check.attempts ? t("Take the check again") : t("Take the check")}</button>
            : <Check machine={machine} track={track} onDone={() => { reload(); people.reload(); }} />}
        </div>
      )}
      {trainer && !!people.data?.people?.length && (
        <div className="panel tbl tr-module">
          <h3>{t("People on this course")}</h3>
          <table>
            <thead><tr><th>{t("Name")}</th><th>{t("Lessons read")}</th><th>{t("Check")}</th><th /></tr></thead>
            <tbody>
              {people.data.people.map((p: any) => (
                <tr key={p.id}>
                  <td>{p.name}</td><td>{p.done}/{p.lessons}</td>
                  <td>{p.check.passedAt ? `${p.check.score}/${p.check.total}` : p.check.attempts ? t("Not passed yet") : ""}</td>
                  <td><button type="button" className="btn small" onClick={() => setSheet({ user: p.id })}>{t("Sign-off sheet")}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Card({ machine, track, onOpen }: { machine: string; track: Track; onOpen: () => void }) {
  const { data, error } = useLoad(() => api(`/training/course?machine=${encodeURIComponent(machine)}&track=${track}`), [machine, track]);
  const k: Course | null = data ?? null;
  return (
    <div className="panel tr-card">
      <h3>{t(TRACK_NAME[track])}</h3>
      <p className="muted">{track === "operator" ? t("The basics: operating the machine and changing the format.") : t("Everything else: safety devices, cleaning, maintenance and part replacement, installation, and a check on the alarms.")}</p>
      <ErrorNote error={error} />
      {k && <p>{t("{m} modules, {l} lessons", { m: k.modules.length, l: k.lessons })}</p>}
      {k && <Bar k={k} />}
      <button type="button" className="btn primary" disabled={!k?.lessons} onClick={onOpen}>{k?.done ? t("Continue") : t("Start")}</button>
    </div>
  );
}

export function TrainingTab({ me }: { me: Me | null }) {
  const [q, setQ] = useState("");
  const [asked, setAsked] = useState("");
  const [machine, setMachineState] = useState<string>(() => { try { return sessionStorage.getItem("tr.machine") ?? ""; } catch { return ""; } });
  const [track, setTrack] = useState<Track | null>(null);
  const [checklist, setChecklist] = useState(false);
  const list = useLoad(() => api(`/training/machines?q=${encodeURIComponent(asked)}`), [asked]);
  const machines: { serial: string; howtos: number; model: string | null; customer: string | null }[] = list.data?.machines ?? [];
  function setMachine(s: string) { setMachineState(s); setTrack(null); try { sessionStorage.setItem("tr.machine", s); } catch { /* private window */ } }
  if (machine && checklist) return <ChecklistSheet machine={machine} onClose={() => setChecklist(false)} />;
  if (machine && track) return <CourseView me={me} machine={machine} track={track} onBack={() => setTrack(null)} />;
  return (
    <section className="tr">
      {machine ? (
        <>
          <div className="row">
            <h2 style={{ margin: 0 }}>{t("Training for machine {serial}", { serial: machine })}</h2>
            <span className="spacer" />
            <button type="button" className="btn small" onClick={() => setMachine("")}>{t("Choose another machine")}</button>
          </div>
          <div className="tr-cards">
            <Card machine={machine} track="operator" onOpen={() => setTrack("operator")} />
            <Card machine={machine} track="maintenance" onOpen={() => setTrack("maintenance")} />
            <div className="panel tr-card">
              <h3>{t("Training checklist sheet")}</h3>
              <p className="muted">{t("For training the customer's people on site. A sheet of this machine's functions from its manual, with a box to tick for each person. Print it or save it as a PDF and attach it to the service report.")}</p>
              <button type="button" className="btn primary" onClick={() => setChecklist(true)}>{t("Open the sheet")}</button>
            </div>
          </div>
          <p className="muted">{t("Courses are built from this machine's own manual. Each lesson is the manual's pages for one procedure. Staff only for now; nothing here is shown to customers.")}</p>
        </>
      ) : (
        <>
          <form className="al-search" role="search" onSubmit={(e) => { e.preventDefault(); setAsked(q.trim()); }}>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Machine number, for example 4122MB")} aria-label={t("Machine number, for example 4122MB")} maxLength={20} />
            <button className="btn primary" type="submit">{t("Find machine")}</button>
          </form>
          <ErrorNote error={list.error} />
          {list.data && !machines.length && <Empty>{asked ? t("No training is ready for a machine starting with {q}.", { q: asked }) : t("No training is ready yet. It follows the how-tos loaded from the manuals.")}</Empty>}
          {!!machines.length && (
            <>
              <p className="muted al-count">{t("Training is ready for {n} machines. Choose one.", { n: machines.length })}</p>
              <div className="tr-machines">
                {machines.map((m) => (
                  <button key={m.serial} type="button" className="btn" onClick={() => setMachine(m.serial)}>
                    <span className="mono">{m.serial}</span>{m.model ? <span className="muted"> {m.model}</span> : null}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
