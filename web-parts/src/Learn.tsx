// Alarm help and training for the customer's own machines.
//
//   /alarms                       find an alarm by number or words, on one machine or all of mine
//   /alarms/<serial>/<code>       one alarm: what it means, what the machine does, causes, what to do
//   /training                     my machines that have training
//   /training/<serial>            the operator course and the technician course of one machine
//   /training/<serial>/<track>    one course: modules, lessons, the check and the record to print
//   /training/lesson/<id>         one lesson: the manual's own pages
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import logoUrl from "./logo.png";
import { api } from "./api";
import { fmtTime, getLang, t } from "./i18n";
import { HELP_GROUPS, helpFor } from "./guides";
import { Link, navigate } from "./router";

const enc = encodeURIComponent;

function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    load().then((d) => live && setData(d), (e: Error) => live && setError(e.message));
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, reload: () => setTick((n) => n + 1) };
}
const Err = ({ error }: { error: string | null }) => (error ? <p className="err" role="alert">{t(error)}</p> : null);
const Head = ({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) => (
  <div className="row pagehead no-print"><div><h1>{title}</h1>{sub && <p className="sub">{sub}</p>}</div><span className="spacer" />{children}</div>
);
const lines = (s: string | null | undefined) => (s ?? "").split("\n").map((x) => x.trim()).filter(Boolean);

// ---------- Alarm help ----------

export function AlarmHelp({ path }: { path: string }) {
  const params = new URLSearchParams(path.split("?")[1] ?? "");
  const machines = useLoad(() => api("/alarms/machines"));
  const list: any[] = machines.data?.machines ?? [];
  const [machine, setMachine] = useState(params.get("machine") ?? "");
  const [q, setQ] = useState(params.get("q") ?? "");
  const [asked, setAsked] = useState({ machine: params.get("machine") ?? "", q: params.get("q") ?? "" });
  // With one machine there is nothing to choose.
  useEffect(() => { if (list.length === 1 && !machine) { setMachine(list[0].serial); setAsked((a) => ({ ...a, machine: list[0].serial })); } }, [list.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const found = useLoad(() => (asked.q || asked.machine ? api(`/alarms?machine=${enc(asked.machine)}&q=${enc(asked.q)}`) : Promise.resolve({ results: [] })), [asked.machine, asked.q]);
  const results: any[] = found.data?.results ?? [];
  function search(e: FormEvent) {
    e.preventDefault();
    setAsked({ machine, q: q.trim() });
    history.replaceState(null, "", `/alarms?machine=${enc(machine)}&q=${enc(q.trim())}`);
  }
  return (
    <>
      <Head title={t("Alarm help")} sub={t("Type the alarm number from the machine's screen, or words from the message.")} />
      <form className="panel row lr-find" onSubmit={search}>
        <div className="field">
          <label htmlFor="al-m">{t("Machine")}</label>
          <select id="al-m" value={machine} onChange={(e) => { setMachine(e.target.value); setAsked({ machine: e.target.value, q: q.trim() }); }}>
            {list.length !== 1 && <option value="">{t("All my machines")}</option>}
            {list.map((m) => <option key={m.serial} value={m.serial}>{m.serial}{m.label || m.model ? ` · ${m.label ?? m.model}` : ""}</option>)}
          </select>
        </div>
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="al-q">{t("Alarm number or words")}</label>
          <input id="al-q" value={q} onChange={(e) => setQ(e.target.value)} inputMode="search" maxLength={80} placeholder="435" />
        </div>
        <button className="btn primary" type="submit">{t("Find")}</button>
      </form>
      <Err error={machines.error ?? found.error} />
      {machines.data && !list.length && <p className="panel muted">{t("No alarm help has been published for your machines yet. Ask Ronchi America.")}</p>}
      {!!list.length && !asked.q && !asked.machine && <p className="muted">{t("Choose a machine to see all of its alarms, or type a number.")}</p>}
      {found.data && (asked.q || asked.machine) && !results.length && <p className="panel muted">{t("No alarm matches. Check the number on the machine's screen.")}</p>}
      {!!results.length && (
        <div className="panel tbl">
          <table>
            <thead><tr><th>{t("Alarm")}</th><th>{t("Message")}</th>{!asked.machine && <th>{t("Machine")}</th>}<th /></tr></thead>
            <tbody>
              {results.slice(0, 400).map((r) => (
                <tr key={`${r.serial}|${r.code}`}>
                  <td className="mono"><Link to={`/alarms/${r.serial}/${r.code}`}>{r.code}</Link></td>
                  <td><Link to={`/alarms/${r.serial}/${r.code}`} className="lr-plain">{r.text}</Link></td>
                  {!asked.machine && <td className="mono">{r.serial}</td>}
                  <td className="muted">{r.hasHelp ? t("Causes and what to do") : t("Message only")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {results.length > 400 && <p className="muted">{t("Showing the first 400. Type a number or a word to narrow it.")}</p>}
        </div>
      )}
    </>
  );
}

export function AlarmPage({ serial, code }: { serial: string; code: string }) {
  const { data, error } = useLoad(() => api(`/alarms/${enc(serial)}/${enc(code)}`), [serial, code]);
  if (error) return <><Head title={t("Alarm help")} /><Err error={error} /></>;
  if (!data) return null;
  const h = data.help;
  return (
    <>
      <Head title={t("Alarm {code}", { code: data.code })} sub={`${data.text} · ${data.machine}${data.model ? ` · ${data.model}` : ""}`}>
        <Link to={`/alarms?machine=${enc(data.machine)}`} className="btn">{t("All alarms of this machine")}</Link>
      </Head>
      {!h && <p className="panel muted">{t("The manual lists this alarm message but gives no further help for it. Contact Ronchi America service if it does not clear.")}</p>}
      {h && (
        <div className="panel stack lr-help">
          {h.title && <h2>{h.title}</h2>}
          {h.description && <section><h3>{t("What it means")}</h3>{lines(h.description).map((l, i) => <p key={i}>{l}</p>)}</section>}
          {h.consequence && <section><h3>{t("What the machine does")}</h3>{lines(h.consequence).map((l, i) => <p key={i}>{l}</p>)}</section>}
          {h.causes && <section><h3>{t("Possible causes")}</h3><ul>{lines(h.causes).map((l, i) => <li key={i}>{l}</li>)}</ul></section>}
          {h.procedure && <section><h3>{t("What to do")}</h3><ol>{lines(h.procedure).map((l, i) => <li key={i}>{l.replace(/^\d{1,2}[.)]\s+/, "")}</li>)}</ol></section>}
          <p className="muted">{t("From the manual of machine {serial}. Follow the safety rules in the manual, and stop if a step asks for work you are not trained for.", { serial: data.machine })}</p>
        </div>
      )}
    </>
  );
}

// ---------- Training ----------

const TRACK: Record<string, { title: string; sub: string }> = {
  operator: { title: "Operator course", sub: "The basics: operating the machine and changing the format." },
  maintenance: { title: "Technician course", sub: "Everything else: safety devices, cleaning, maintenance and part replacement, and a check on the alarms." },
};

export function Training({ rest }: { rest: string[] }) {
  if (rest[0] === "lesson" && rest[1]) return <Lesson key={rest[1]} id={rest[1]} />;
  if (rest[0] && (rest[1] === "operator" || rest[1] === "maintenance")) return <Course key={`${rest[0]}|${rest[1]}`} serial={rest[0].toUpperCase()} track={rest[1]} />;
  if (rest[0]) return <MachineCourses key={rest[0]} serial={rest[0].toUpperCase()} />;
  return <TrainingHome />;
}

function TrainingHome() {
  const { data, error } = useLoad(() => api("/training/machines"));
  const list: any[] = data?.machines ?? [];
  useEffect(() => { if (list.length === 1) navigate(`/training/${list[0].serial}`); }, [list.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Head title={t("Training")} sub={t("Courses made from your machine's own manual.")} />
      <Err error={error} />
      {data && !list.length && <p className="panel muted">{t("No training has been published for your machines yet. Ask Ronchi America.")}</p>}
      <div className="tiles">
        {list.map((m) => (
          <Link key={m.serial} to={`/training/${m.serial}`} className="panel tile">
            <h2 className="mono">{m.serial}</h2>
            <span className="muted">{m.label ?? m.model ?? ""}</span>
            <span>{t("{n} procedures", { n: m.howtos })}</span>
          </Link>
        ))}
      </div>
    </>
  );
}

function Progress({ k }: { k: any }) {
  return (
    <div className="lr-bar">
      <progress max={Math.max(1, k.lessons)} value={k.done} />
      <span>{t("{done} of {total} lessons read", { done: k.done, total: k.lessons })}</span>
      {k.check.available && (k.check.passedAt
        ? <span className="lr-ok">{t("Check passed")}</span>
        : <span className="muted">{k.check.attempts ? t("Check not passed yet") : t("Check not taken")}</span>)}
      {k.complete && <span className="lr-ok">{t("Course complete")}</span>}
    </div>
  );
}

function MachineCourses({ serial }: { serial: string }) {
  const { data, error } = useLoad(() => Promise.all(["operator", "maintenance"].map((tr) => api(`/training/course?machine=${enc(serial)}&track=${tr}`))), [serial]);
  return (
    <>
      <Head title={t("Training for machine {serial}", { serial })} sub={data?.[0]?.model ?? undefined}>
        <Link to="/training" className="btn">{t("All my machines")}</Link>
      </Head>
      <Err error={error} />
      <div className="tiles lr-courses">
        {data?.filter((k: any) => k.lessons > 0).map((k: any) => (
          <div key={k.track} className="panel stack">
            <h2>{t(TRACK[k.track]!.title)}</h2>
            <p className="muted">{t(TRACK[k.track]!.sub)}</p>
            <Progress k={k} />
            <div><Link to={`/training/${serial}/${k.track}`} className="btn primary">{k.done ? t("Continue") : t("Start")}</Link></div>
          </div>
        ))}
      </div>
      {data && !data.some((k: any) => k.lessons > 0) && <p className="panel muted">{t("No training has been published for this machine yet.")}</p>}
    </>
  );
}

function Course({ serial, track }: { serial: string; track: string }) {
  const { data, error, reload } = useLoad(() => api(`/training/course?machine=${enc(serial)}&track=${track}`), [serial, track]);
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [view, setView] = useState<"course" | "check" | "sheet">("course");
  if (error) return <><Head title={t("Training")} /><Err error={error} /></>;
  if (!data) return null;
  const isDone = (l: any) => ticked[l.id] ?? !!l.doneAt;
  async function tick(l: any, done: boolean) {
    setTicked((x) => ({ ...x, [l.id]: done }));
    try {
      await api("/training/lesson", { body: { id: l.id, done } });
      reload();
    } catch {
      setTicked((x) => ({ ...x, [l.id]: !done }));
    }
  }
  if (view === "sheet") return <Sheet k={data} onBack={() => setView("course")} />;
  return (
    <>
      <Head title={`${t(TRACK[track]!.title)} · ${serial}`} sub={data.model ?? undefined}>
        <Link to={`/training/${serial}`} className="btn">{t("Both courses")}</Link>
        <button className="btn" onClick={() => setView("sheet")}>{t("Training record")}</button>
      </Head>
      <div className="panel"><Progress k={data} /></div>
      {view === "check" ? <Check serial={serial} track={track} onDone={() => { setView("course"); reload(); }} /> : (
        <>
          {data.modules.map((m: any) => (
            <div key={m.key} className="panel">
              <h2>{t(m.title)}</h2>
              <ul className="lr-lessons">
                {m.lessons.map((l: any) => (
                  <li key={l.id}>
                    <Link to={`/training/lesson/${l.id}`} className="lr-title">{l.title}<small className="muted"> · {l.pages === 1 ? t("1 page") : t("{n} pages", { n: l.pages })}{l.skills ? ` · ${l.skills}` : ""}</small></Link>
                    <label><input type="checkbox" checked={isDone(l)} onChange={(e) => tick(l, e.target.checked)} /> {t("Read")}</label>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {data.check.available && (
            <div className="panel stack">
              <h2>{t("Check")}</h2>
              <p className="muted">{t("A few questions about this machine's alarms. You pass when 8 in every 10 answers are right, and you can take it again.")}</p>
              {data.check.score !== null && <p>{t("Best result: {score} of {total}", { score: data.check.score, total: data.check.total })}</p>}
              <div><button className="btn primary" onClick={() => setView("check")}>{data.check.attempts ? t("Take the check again") : t("Take the check")}</button></div>
            </div>
          )}
        </>
      )}
    </>
  );
}

function Check({ serial, track, onDone }: { serial: string; track: string; onDone: () => void }) {
  const { data, error } = useLoad(() => api(`/training/check?machine=${enc(serial)}&track=${track}`), [serial, track]);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [result, setResult] = useState<any>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (error) return <Err error={error} />;
  if (!data) return null;
  const qs: any[] = data.questions;
  async function send(e: FormEvent) {
    e.preventDefault();
    if (qs.some((_, i) => answers[i] === undefined)) return setProblem("Answer every question.");
    setProblem(null);
    try {
      setResult(await api("/training/check", { body: { machine: serial, track, answers: qs.map((_, i) => answers[i]) } }));
      window.scrollTo(0, 0);
    } catch (x) {
      setProblem((x as Error).message);
    }
  }
  return (
    <form className="panel stack" onSubmit={send}>
      <h2>{t("Check")}</h2>
      {result && <p className={result.passed ? "lr-ok" : "lr-bad"} role="status">{result.passed ? t("Passed: {score} of {total} right.", { score: result.score, total: result.total }) : t("Not passed: {score} of {total} right. Read the alarms you missed and try again.", { score: result.score, total: result.total })}</p>}
      {qs.map((q, i) => (
        <fieldset key={i} className="lr-q" disabled={!!result}>
          <legend>{t("Alarm {code}", { code: q.alarm })}: {q.message}</legend>
          <p>{t(q.prompt)}</p>
          {q.options.map((o: string, j: number) => (
            <label key={j} className={result ? (o === result.results[i].answer ? "lr-right" : answers[i] === j ? "lr-wrong" : "") : ""}>
              <input type="radio" name={`q${i}`} checked={answers[i] === j} onChange={() => setAnswers({ ...answers, [i]: j })} /> {o}
            </label>
          ))}
        </fieldset>
      ))}
      <Err error={problem} />
      <div className="row">
        {!result && <button className="btn primary" type="submit">{t("Send my answers")}</button>}
        <button className="btn" type="button" onClick={onDone}>{t("Back to the course")}</button>
      </div>
    </form>
  );
}

function Sheet({ k, onBack }: { k: any; onBack: () => void }) {
  return (
    <>
      <div className="row no-print" style={{ marginBottom: 12 }}>
        <button className="btn" onClick={onBack}>{t("Back to the course")}</button>
        <span className="spacer" />
        <button className="btn primary" onClick={() => window.print()}>{t("Print or save as PDF")}</button>
      </div>
      <div className="panel stack lr-sheet">
        <img src={logoUrl} alt="Ronchi" />
        <h1>{t("Training record")}</h1>
        <p><b>{k.person}</b> · {k.company}</p>
        <p>{t(TRACK[k.track]!.title)} · {t("Machine {serial}", { serial: k.machine })}{k.model ? ` · ${k.model}` : ""}</p>
        {k.modules.map((m: any) => (
          <section key={m.key}>
            <h3>{t(m.title)}</h3>
            <table className="book-rows">
              <tbody>{m.lessons.map((l: any) => <tr key={l.id}><td>{l.title}</td><td style={{ width: 170 }}>{l.doneAt ? t("Read {when}", { when: fmtTime(l.doneAt) }) : t("Not read")}</td></tr>)}</tbody>
            </table>
          </section>
        ))}
        {k.check.available && <p>{t("Check")}: {k.check.passedAt ? t("Passed {when}, best result {score} of {total}", { when: fmtTime(k.check.passedAt), score: k.check.score, total: k.check.total }) : t("Not passed yet")}</p>}
        <p><b>{k.complete ? t("Course complete") : t("Course not complete")}</b></p>
        <div className="lr-sign"><span>{t("Trainee signature")}</span><span>{t("Trainer signature")}</span><span>{t("Date")}</span></div>
      </div>
    </>
  );
}

function Lesson({ id }: { id: string }) {
  const { data, error, reload } = useLoad(() => api(`/training/lesson/${enc(id)}`), [id]);
  if (error) return <><Head title={t("Training")} /><Err error={error} /></>;
  if (!data) return null;
  const done = !!data.doneAt;
  return (
    <>
      <Head title={data.title} sub={`${data.serial} · ${t(data.area)}${data.skills ? ` · ${data.skills}` : ""}`}>
        <button className="btn" onClick={() => history.back()}>{t("Back")}</button>
      </Head>
      <div className="lr-pages">
        {data.pages.map((p: number) => <img key={p} src={`/api/training/page/${enc(data.serial)}/${p}`} alt={t("Manual page {n}", { n: p })} loading="lazy" />)}
      </div>
      <div className="panel row no-print" style={{ marginTop: 14 }}>
        <span>{done ? t("You marked this lesson as read.") : t("When you have read it, mark the lesson as read.")}</span>
        <span className="spacer" />
        <button className={done ? "btn" : "btn primary"} onClick={async () => { await api("/training/lesson", { body: { id, done: !done } }); reload(); }}>{done ? t("Mark as not read") : t("Mark as read")}</button>
      </div>
    </>
  );
}

// ---------- How to use this site ----------

/** Portal training for customers: one short guide per job, only the ones this person can do. */
export function SiteHelp({ who }: { who: { buyer: boolean; alarms: boolean; training: boolean } }) {
  const lang = getLang();
  const guides = helpFor(who);
  return (
    <>
      <Head title={t("How to use this site")} sub={t("Short guides for each thing you can do here. Press a guide to open its steps.")}>
        <button className="btn no-print" onClick={() => window.print()}>{t("Print")}</button>
      </Head>
      {HELP_GROUPS.map((g) => {
        const mine = guides.filter((x) => x.group === g.id);
        if (!mine.length) return null;
        return (
          <section key={g.id} className="panel stack sh-group">
            <h2>{g.title[lang]}</h2>
            {mine.map((x) => (
              <details key={x.id} className="sh-guide">
                <summary><b>{x.title[lang]}</b><span className="muted">{x.summary[lang]}</span></summary>
                <ol>{x.steps.map((s, i) => <li key={i}>{s[lang]}</li>)}</ol>
                {x.tip && <p className="sh-tip">{x.tip[lang]}</p>}
                {x.open && <p className="no-print"><Link to={x.open} className="btn small">{t("Open the page")}</Link></p>}
              </details>
            ))}
          </section>
        );
      })}
      <p className="muted">{t("Something missing or not working? Contact Ronchi America.")}</p>
    </>
  );
}
