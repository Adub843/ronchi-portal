// Ronchi Connect (Aaron, 2026-11-30): a field service engineer connects to a customer's computer
// from the portal. The customer reads out the 9-digit code from their Ronchi program and presses
// Allow; then their screen shows here and, if they allowed it, the mouse and keyboard work on it.
import { useEffect, useRef, useState } from "react";
import { api, fmtTime, type Me } from "../api";
import { t } from "../i18n";
import { Empty, ErrorNote, PageHead, toast, useLoad } from "../components/ui";
import { Hub, KEY_COMBOS, Remote, type Hello, type Msg, type Transfer } from "../connect/link";

type Phase = "idle" | "asking" | "live";
interface Started { sessionId: string; host: { deviceName: string; os: string }; permissions: { control: boolean; files: boolean }; notes: string; chat: ChatLine[]; machine: string }
interface ChatLine { from: { role: string; name: string; id?: string }; text: string; at: string }
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const END_WORDS: Record<string, string> = {
  customer_ended: "The customer ended the session.", customer_disconnected: "The customer's program closed.",
  left: "You left the session.", disconnected: "The connection to Ronchi Connect was lost.", technician_left: "The session ended.", no_technician: "The session ended.",
};
const DENY_WORDS: Record<string, string> = {
  declined: "The customer pressed Don't allow.", timeout: "The customer did not answer in time.", cancelled: "Cancelled.", ended: "The session ended before the customer answered.",
};

export function Connect({ me }: { me: Me }) {
  const hubRef = useRef<Hub | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [code, setCode] = useState("");
  const [waitingFor, setWaitingFor] = useState("");
  const [started, setStarted] = useState<Started | null>(null);
  const [round, setRound] = useState(0);
  const [myCode, setMyCode] = useState("");

  useEffect(() => {
    const hub = new Hub();
    hubRef.current = hub;
    let gone = false;
    hub.open().then(() => { if (!gone) { setMyCode(hub.code); setReady(true); } }).catch((e) => { if (!gone) setError(e instanceof Error ? e.message : String(e)); });
    const offs = [
      hub.on("tech.code", (m) => setMyCode(m.code)),
      // The customer typed this person's code into their program: wait for their Allow like any request.
      hub.on("session.asked", (m) => { setWaitingFor(m.host?.deviceName ?? ""); setPhase("asking"); }),
      hub.on("session.started", (m) => { if (m.iceServers) hub.iceServers = m.iceServers; setStarted(m as Started); setPhase("live"); }),
      hub.on("session.denied", (m) => { setPhase("idle"); toast(t(DENY_WORDS[m.reason] ?? "The customer did not allow the connection.")); }),
      hub.on("close", () => { setReady(false); setPhase("idle"); setStarted(null); setError(t("The connection to Ronchi Connect was lost.") + " " + t("Reload the page to connect again.")); }),
    ];
    return () => { gone = true; offs.forEach((off) => off()); hub.close(); };
  }, []);

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = await hubRef.current!.request("session.connect", { code });
      setWaitingFor(r.host?.deviceName ?? "");
      setPhase("asking");
    } catch (err) { setError(err instanceof Error ? t(err.message) : String(err)); }
  }
  const digits = code.replace(/\D/g, "");
  const spaced = (c: string) => (c.length === 9 ? `${c.slice(0, 3)} ${c.slice(3, 6)} ${c.slice(6)}` : c);

  if (phase === "live" && started) {
    return <Session hub={hubRef.current!} me={me} started={started} onEnded={(reason) => { setStarted(null); setPhase("idle"); setCode(""); setRound(round + 1); toast(t(END_WORDS[reason] ?? "The session ended.")); }} />;
  }
  return (
    <section className="rc">
      <PageHead title={t("Ronchi Connect")} sub={t("See and control a customer's computer for remote support. Nothing is shared until the customer presses Allow.")} />
      <ErrorNote error={error} />
      {phase === "asking" ? (
        <div className="card rc-wait" role="status">
          <h2>{t("Waiting for the customer to press Allow")}</h2>
          <p className="muted">{waitingFor ? t("Asked {name}. They have one minute to answer.", { name: waitingFor }) : t("They have one minute to answer.")}</p>
          <button className="btn" onClick={() => { void hubRef.current!.request("session.cancel").catch(() => undefined); setPhase("idle"); }}>{t("Cancel")}</button>
        </div>
      ) : (
        <div className="rc-codes">
        <div className="card rc-code rc-mine">
          <label>{t("Your support code")}</label>
          <div className="rc-code-box rc-code-own mono" aria-live="polite">{myCode ? spaced(myCode) : "··· ··· ···"}</div>
          <div className="rc-code-row">
            <button type="button" className="btn" disabled={!myCode} onClick={() => { void navigator.clipboard.writeText(spaced(myCode)).then(() => toast(t("Code copied.")), () => toast(t("Your browser blocked the clipboard."))); }}>{t("Copy")}</button>
            <button type="button" className="btn" disabled={!ready} onClick={() => { void hubRef.current!.request("tech.newCode").catch((err) => setError(err instanceof Error ? t(err.message) : String(err))); }}>{t("New code")}</button>
          </div>
          <p className="muted">{t("Or read this code to the customer. They type it under Get remote help in their Ronchi program, then press Allow.")}</p>
        </div>
        <form className="card rc-code" onSubmit={ask}>
          <label htmlFor="rc-code">{t("Customer's support code")}</label>
          <input id="rc-code" className="rc-code-box mono" inputMode="numeric" autoComplete="off" placeholder="000 000 000" maxLength={11} value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ""))} />
          <button className="btn primary" disabled={!ready || digits.length !== 9}>{t("Connect")}</button>
          <p className="muted">{ready ? t("Ask the customer to open their Ronchi program, press Get remote help and read you the 9-digit code.") : error ? "" : t("Connecting to Ronchi Connect...")}</p>
        </form>
        </div>
      )}
      <History key={round} />
    </section>
  );
}

function History() {
  const { data, error } = useLoad(() => api<{ sessions: Msg[] }>("/connect/history"), []);
  const [open, setOpen] = useState<string | null>(null);
  const rows = data?.sessions ?? [];
  return (
    <div className="rc-history">
      <h2>{t("Past sessions")}</h2>
      <ErrorNote error={error} />
      {data && !rows.length && <Empty>{t("No sessions yet. Each session a customer allows is recorded here.")}</Empty>}
      {!!rows.length && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>{t("When")}</th><th>{t("Computer")}</th><th>{t("Machine")}</th><th>{t("Who")}</th><th>{t("Allowed")}</th><th /></tr></thead>
            <tbody>
              {rows.map((s) => (
                <>
                  <tr key={s.id}>
                    <td>{fmtTime(s.started_at)}<br /><small className="muted">{t("{n} min", { n: Math.max(1, Math.round((Date.parse(s.ended_at) - Date.parse(s.started_at)) / 60000)) })}</small></td>
                    <td>{s.device_name}<br /><small className="muted">{s.os}</small></td>
                    <td className="mono">{s.machine || ""}</td>
                    <td>{(s.people as { name: string }[]).map((p) => p.name).join(", ")}</td>
                    <td>{s.allowed.control ? t("Full control") : t("View only")}{s.allowed.files ? `, ${t("files")}` : ""}</td>
                    <td><button className="linkish" onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? t("Close") : t("Notes and chat")}</button></td>
                  </tr>
                  {open === s.id && (
                    <tr key={`${s.id}-more`}><td colSpan={6} className="rc-more">
                      <strong>{t("Notes")}</strong>
                      <p className="rc-pre">{s.notes || t("No notes.")}</p>
                      <strong>{t("Chat")}</strong>
                      {(s.chat as ChatLine[]).length ? (s.chat as ChatLine[]).map((c, i) => <p key={i}><span className="muted">{c.from.role === "customer" ? t("Customer") : c.from.name}:</span> {c.text}</p>) : <p>{t("No chat.")}</p>}
                    </td></tr>
                  )}
                </>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Session({ hub, me, started, onEnded }: { hub: Hub; me: Me; started: Started; onEnded: (reason: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const remoteRef = useRef<Remote | null>(null);
  const pressed = useRef(new Set<string>());
  const [perms, setPerms] = useState(started.permissions);
  const [hello, setHello] = useState<Hello | null>(null);
  const [state, setState] = useState<RTCPeerConnectionState>("new");
  const [link, setLink] = useState("");
  const [display, setDisplay] = useState("");
  const [chat, setChat] = useState<ChatLine[]>(started.chat ?? []);
  const [draft, setDraft] = useState("");
  const [notes, setNotes] = useState(started.notes ?? "");
  const [notesBy, setNotesBy] = useState("");
  const [machine, setMachine] = useState(started.machine ?? "");
  const [tab, setTab] = useState<"chat" | "notes" | "files">("chat");
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [peers, setPeers] = useState<string[]>([]);
  const canControl = perms.control && !!hello?.inputAvailable;
  const controlRef = useRef(canControl);
  controlRef.current = canControl;

  useEffect(() => {
    const remote = new Remote(hub, started.sessionId, {
      onStream: (s) => { if (videoRef.current) videoRef.current.srcObject = s; },
      onState: setState,
      onHello: (h) => { setHello(h); setDisplay(h.displayId); },
      onDisplay: setDisplay,
      onClipboard: (text) => { void navigator.clipboard.writeText(text).then(() => toast(t("The customer's clipboard text is now on your clipboard.")), () => toast(t("Your browser blocked the clipboard."))); },
      onTransfer: (p) => setTransfers((list) => [p, ...list.filter((x) => x.id !== p.id)]),
      onFile: (name, blob) => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); },
    });
    remoteRef.current = remote;
    const mine = (fn: (m: Msg) => void) => (m: Msg) => { if (m.sessionId === started.sessionId) fn(m); };
    const offs = [
      hub.on("session.permissions", mine((m) => setPerms(m.permissions))),
      hub.on("session.chat", mine((m) => setChat((c) => [...c, m.message]))),
      hub.on("session.notes", mine((m) => { setNotes(m.text); setNotesBy(m.by); })),
      hub.on("session.peerJoined", mine((m) => { setPeers((p) => [...p, m.peer.name]); toast(t("{name} joined the session.", { name: m.peer.name })); })),
      hub.on("session.peerLeft", mine((m) => { setPeers((p) => p.filter((n) => n !== m.name)); toast(t("{name} left the session.", { name: m.name })); })),
      hub.on("session.ended", mine((m) => onEnded(m.reason))),
    ];
    const timer = window.setInterval(async () => {
      const s = await remote.stats();
      if (s) setLink(`${s.relayed ? t("Relayed") : t("Direct")}${s.ms != null ? ` · ${s.ms} ms` : ""}`);
    }, 2000);
    return () => { clearInterval(timer); offs.forEach((off) => off()); remote.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- mouse and keyboard on the customer's screen
  const input = (e: Msg) => { if (controlRef.current) remoteRef.current?.send({ t: "input", e }); };
  useEffect(() => {
    const stage = stageRef.current!;
    const video = videoRef.current!;
    let move: { x: number; y: number } | null = null;
    // The picture is letterboxed, so work out where it really sits inside the box.
    const at = (ev: MouseEvent) => {
      if (!video.videoWidth) return null;
      const box = video.getBoundingClientRect();
      const scale = Math.min(box.width / video.videoWidth, box.height / video.videoHeight);
      const w = video.videoWidth * scale, h = video.videoHeight * scale;
      const x = (ev.clientX - box.left - (box.width - w) / 2) / w, y = (ev.clientY - box.top - (box.height - h) / 2) / h;
      return x < 0 || x > 1 || y < 0 || y > 1 ? null : { x, y };
    };
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (ev: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => { stage.addEventListener(type, fn, opts); return () => stage.removeEventListener(type, fn, opts); };
    const offs = [
      on("mousemove", (ev) => { const p = at(ev); if (!p) return; if (!move) requestAnimationFrame(() => { if (move) input({ k: "move", ...move }); move = null; }); move = p; }),
      on("mousedown", (ev) => { stage.focus(); const p = at(ev); if (!p) return; ev.preventDefault(); input({ k: "move", ...p }); input({ k: "down", button: ev.button }); }),
      on("mouseup", (ev) => { ev.preventDefault(); input({ k: "up", button: ev.button }); }),
      on("contextmenu", (ev) => ev.preventDefault()),
      on("wheel", (ev) => { ev.preventDefault(); input({ k: "wheel", dx: ev.deltaX, dy: ev.deltaY }); }, { passive: false }),
      on("keydown", (ev) => { ev.preventDefault(); pressed.current.add(ev.code); input({ k: "keydown", code: ev.code }); }),
      on("keyup", (ev) => { ev.preventDefault(); pressed.current.delete(ev.code); input({ k: "keyup", code: ev.code }); }),
      // If the page loses focus mid-keystroke, let every key go so nothing sticks on the customer's side.
      on("blur", () => { for (const c of pressed.current) input({ k: "keyup", code: c }); pressed.current.clear(); }),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  function combo(codes: string[]) {
    if (!canControl) return toast(t("Control is not allowed right now."));
    for (const c of codes) input({ k: "keydown", code: c });
    for (const c of [...codes].reverse()) input({ k: "keyup", code: c });
    stageRef.current?.focus();
  }
  async function clipboard(action: string) {
    if (!canControl) return toast(t("Clipboard sharing needs control permission."));
    if (action === "send") {
      try { remoteRef.current?.send({ t: "clipboard", text: await navigator.clipboard.readText() }); toast(t("Sent your clipboard text to the customer.")); }
      catch { toast(t("Your browser blocked the clipboard.")); }
    } else remoteRef.current?.send({ t: "clipboard-request" });
  }
  function screenshot() {
    const v = videoRef.current!;
    if (!v.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth; canvas.height = v.videoHeight;
    canvas.getContext("2d")!.drawImage(v, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${started.host.deviceName} ${new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19)}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }, "image/png");
  }
  const notesTimer = useRef(0);
  function typeNotes(text: string) {
    setNotes(text); setNotesBy("");
    clearTimeout(notesTimer.current);
    notesTimer.current = window.setTimeout(() => { void hub.request("session.notes", { text }).catch(() => undefined); }, 400);
  }
  async function leave() {
    await hub.request("session.leave").catch(() => undefined);
    onEnded("left");
  }
  const overlay = state === "connected" ? null : state === "disconnected" ? t("Connection interrupted. Reconnecting...") : state === "failed" ? t("The connection was lost. Leave the session and connect again.") : t("Connecting to the customer's computer...");
  const mode = perms.control ? (hello && !hello.inputAvailable ? t("View only (control unavailable)") : t("Full control")) : t("View only");

  return (
    <section className="rc rc-live">
      <div className="rc-bar">
        <strong>{started.host.deviceName}</strong> <span className="muted">{started.host.os}</span>
        <span className={`pill ${canControl ? "ok" : "warn"}`} title={perms.control ? "" : t("The customer has not allowed control, or has paused it.")}>{mode}</span>
        {link && <span className="pill" title={t("Direct means the two computers talk straight to each other. Relayed means the encrypted traffic passes through a relay.")}>{link}</span>}
        {!!peers.length && <span className="pill">{t("With {names}", { names: peers.join(", ") })}</span>}
        <span className="spacer" />
        <button className="btn danger" onClick={leave}>{t("Leave")}</button>
      </div>
      <div className="rc-bar rc-tools">
        {hello && hello.displays.length > 1 && (
          <select aria-label={t("Which screen to view")} value={display} onChange={(e) => { setDisplay(e.target.value); remoteRef.current?.send({ t: "display", id: e.target.value }); }}>
            {hello.displays.map((d) => <option key={d.id} value={d.id}>{d.label} · {d.width}×{d.height}</option>)}
          </select>
        )}
        <select aria-label={t("Picture quality")} defaultValue="balanced" onChange={(e) => remoteRef.current?.send({ t: "quality", level: e.target.value })}>
          <option value="low">{t("Low bandwidth")}</option><option value="balanced">{t("Balanced")}</option><option value="high">{t("Best quality")}</option>
        </select>
        <select aria-label={t("Send a key combination")} value="" onChange={(e) => { const c = KEY_COMBOS[Number(e.target.value)]; if (c) combo(c.codes); }}>
          <option value="">{t("Send keys...")}</option>
          {KEY_COMBOS.map((c, i) => <option key={c.label} value={i}>{c.label}</option>)}
        </select>
        <select aria-label={t("Clipboard")} value="" onChange={(e) => { if (e.target.value) void clipboard(e.target.value); }}>
          <option value="">{t("Clipboard...")}</option><option value="send">{t("Send my clipboard")}</option><option value="get">{t("Get their clipboard")}</option>
        </select>
        <span className="spacer" />
        <button className="btn" onClick={screenshot}>{t("Save a screenshot")}</button>
        <button className="btn" onClick={() => { void stageRef.current?.requestFullscreen?.(); stageRef.current?.focus(); }}>{t("Full screen")}</button>
      </div>
      <div className="rc-body">
        <div className="rc-stage" ref={stageRef} tabIndex={0} aria-label={t("The customer's screen")}>
          <video ref={videoRef} autoPlay muted playsInline />
          {overlay && <div className="rc-overlay" role="status">{overlay}</div>}
        </div>
        <aside className="rc-pane">
          <div className="tabs" role="tablist">
            {(["chat", "notes", "files"] as const).map((k) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{k === "chat" ? t("Chat") : k === "notes" ? t("Notes") : t("Files")}</button>)}
          </div>
          {tab === "chat" && (
            <div className="rc-tab">
              <p className="muted">{t("The customer sees this chat. It is saved with the session record.")}</p>
              <div className="rc-msgs">
                {chat.map((c, i) => <p key={i} className={c.from.id === me.id ? "mine" : ""}><small className="muted">{c.from.id === me.id ? t("You") : c.from.role === "customer" ? t("Customer") : c.from.name}</small><br />{c.text}</p>)}
              </div>
              <form className="row" onSubmit={(e) => { e.preventDefault(); const text = draft.trim(); if (!text) return; setDraft(""); hub.request("session.chat", { text }).catch((err) => toast(err.message)); }}>
                <input value={draft} maxLength={4000} placeholder={t("Message the customer...")} aria-label={t("Message the customer...")} onChange={(e) => setDraft(e.target.value)} />
                <button className="btn primary">{t("Send")}</button>
              </form>
            </div>
          )}
          {tab === "notes" && (
            <div className="rc-tab">
              <label htmlFor="rc-machine">{t("Machine number")}</label>
              <input id="rc-machine" className="mono" value={machine} maxLength={20} placeholder="4071MB"
                onChange={(e) => setMachine(e.target.value.toUpperCase())} onBlur={() => { void hub.request("session.machine", { serial: machine }).catch(() => undefined); }} />
              <p className="muted">{notesBy ? t("Updated by {name}", { name: notesBy }) : t("Only Ronchi sees these notes. They are saved with the session record.")}</p>
              <textarea value={notes} rows={12} maxLength={20000} placeholder={t("Fault found, what was changed, parts needed...")} aria-label={t("Notes")} onChange={(e) => typeNotes(e.target.value)} />
            </div>
          )}
          {tab === "files" && (
            <div className="rc-tab">
              {!perms.files ? <p className="muted">{t("The customer has not allowed file transfer.")}</p> : (
                <div className="row">
                  <label className="btn">{t("Send files")}<input type="file" multiple hidden onChange={(e) => { if (!remoteRef.current?.filesReady) return toast(t("Still connecting. Try again in a moment.")); for (const f of e.target.files ?? []) remoteRef.current.sendFile(f); e.target.value = ""; }} /></label>
                  <button className="btn" onClick={() => { remoteRef.current?.send({ t: "file-request" }); toast(t("Asked the customer to choose a file to send.")); }}>{t("Request a file")}</button>
                </div>
              )}
              <p className="muted">{t("Files the customer sends are saved to your Downloads folder.")}</p>
              {transfers.map((x) => (
                <div key={x.id} className={`rc-file${x.state === "failed" ? " failed" : ""}`}>
                  <span>{x.direction === "out" ? "↑" : "↓"} {x.name}</span>
                  <progress max={Math.max(1, x.size)} value={x.done} />
                  <small className="muted">{x.state === "failed" ? t("Failed") : x.state === "done" ? size(x.size) : `${size(x.done)} / ${size(x.size)}`}</small>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
