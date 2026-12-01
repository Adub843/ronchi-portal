// New-message alerts.
//  - On a computer: a small box pops up at the bottom left when a message arrives while you're
//    on another screen. Click it to open the chat. It goes away by itself after 8 seconds.
//  - Everywhere: unread counts on the Chats and Boards tabs, and in the browser tab's title.
// Muted chats never pop up. Turn pop-ups off in the account menu or Settings.
import { useEffect, useRef, useState } from "react";
import { STATUS_LABELS as PO_STATUS } from "../../../src/shared/parts-orders";
import { api, type Me } from "../api";
import { t } from "../i18n";
import { navigate } from "../router";
import { NEW_POSTS_EVENT, pollDelay } from "../poll";
import { Clip, Close } from "./icons";

export interface Unread { boards: number; chats: number }
interface Update { id: string; board_id: string; body: string; author: string; board_name: string; kind: "board" | "chat"; files: number }
export interface Notice { id: string; at: string; kind: string; detail: Record<string, any>; link: string; read: boolean }
/** Tell Home that the notices changed (a new one came in, or they were read). */
export const NOTICES_EVENT = "ronchi:notices";

/** The line a notice shows, in the reader's language. */
export function noticeText(n: Notice): string {
  if (n.kind === "job_assigned") return t("You were put on job {job} for {customer}.", { job: n.detail.job ?? "", customer: n.detail.customer ?? "" });
  if (n.kind === "order_status") return t("Parts order {number} for {customer} is now: {status}.", { number: n.detail.number ?? "", customer: n.detail.customer ?? "", status: t(PO_STATUS[n.detail.status as keyof typeof PO_STATUS] ?? String(n.detail.status ?? "")) });
  if (n.kind === "quote_request") return t("{from} sent quote request {number} ({parts} parts).", { from: n.detail.from ?? "", number: n.detail.number ?? "", parts: n.detail.parts ?? 0 });
  return t("Something of yours changed.");
}

const SOUND_KEY = "ronchi.sound";
export function soundOn(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) === "1";
  } catch {
    return false;
  }
}
export function setSound(on: boolean) {
  try {
    localStorage.setItem(SOUND_KEY, on ? "1" : "0");
  } catch {
    /* fine */
  }
}

let audio: AudioContext | null = null;
/** A short, soft two-note chime made in the browser (no sound file to download). */
function chime() {
  try {
    audio ??= new AudioContext();
    const at = audio.currentTime;
    [880, 1320].forEach((f, i) => {
      const o = audio!.createOscillator();
      const g = audio!.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, at + i * 0.12);
      g.gain.exponentialRampToValueAtTime(0.08, at + i * 0.12 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + i * 0.12 + 0.25);
      o.connect(g).connect(audio!.destination);
      o.start(at + i * 0.12);
      o.stop(at + i * 0.12 + 0.3);
    });
  } catch {
    /* no sound available */
  }
}

export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? words[0]?.[1] ?? "")).toUpperCase();
}

const BASE_TITLE = "Ronchi Portal";
const READ_EVENT = "ronchi:read";
/** Tell the alerts that something was read, so the unread counts update straight away. */
export const countsChanged = () => window.dispatchEvent(new Event(READ_EVENT));

// The last mouse, key or touch on the page, so checks slow down when the portal is left open untouched.
let lastActivity = Date.now();
const markActive = () => (lastActivity = Date.now());
for (const e of ["pointerdown", "keydown", "wheel", "touchstart"]) window.addEventListener(e, markActive, { passive: true });
const nextDelay = () => pollDelay({ visible: document.visibilityState === "visible", idleMs: Date.now() - lastActivity });

export function Alerts({ me, path, popups, onUnread }: { me: Me; path: string; popups: boolean; onUnread: (u: Unread) => void }) {
  const [shown, setShown] = useState<Update[]>([]);
  const [notes, setNotes] = useState<Notice[]>([]);
  const noteSince = useRef<string | null>(null);
  const noteTick = useRef(0);
  const since = useRef<string | null>(null);
  const pathRef = useRef(path);
  pathRef.current = path;
  const popRef = useRef(popups);
  popRef.current = popups;

  useEffect(() => {
    let stop = false;
    let timer: number | undefined;
    async function tick() {
      try {
        const q = since.current ? `?since=${encodeURIComponent(since.current)}` : "";
        const r = await api<{ now: string; posts: Update[]; unread: Unread }>(`/boards/updates${q}`);
        if (stop) return;
        since.current = r.now;
        onUnread(r.unread);
        // Let an open chat list or chat reload once, instead of each one checking on its own.
        if (r.posts.length) window.dispatchEvent(new CustomEvent(NEW_POSTS_EVENT, { detail: r.posts.map((p) => p.board_id) }));
        const total = r.unread.boards + r.unread.chats;
        document.title = total ? `(${total}) ${BASE_TITLE}` : BASE_TITLE;
        const here = pathRef.current;
        // Not while you're on the chat lists or in that chat: you can already see it there.
        const fresh = r.posts.filter((p) => !(here === "/chats" || here === "/boards" || here.endsWith(`/${p.board_id}`)));
        if (fresh.length && popRef.current && document.visibilityState === "visible" && window.matchMedia("(min-width: 641px)").matches) {
          setShown((s) => [...fresh.reverse(), ...s.filter((x) => !fresh.some((f) => f.id === x.id))].slice(0, 3));
          if (soundOn()) chime();
        }
      } catch {
        /* offline or signed out: try again next time */
      }
      // Notices (put on a job, an order moved): checked once for every four message checks,
      // about once a minute while in use, to keep the number of requests down.
      if (noteTick.current++ % 4 === 0) try {
        const q = noteSince.current ? `?since=${encodeURIComponent(noteSince.current)}` : "";
        const r = await api<{ now: string; notices: Notice[]; unread: number }>(`/notices/new${q}`);
        if (stop) return;
        const first = noteSince.current === null;
        noteSince.current = r.now;
        if (r.notices.length && !first) {
          window.dispatchEvent(new Event(NOTICES_EVENT));
          if (popRef.current && document.visibilityState === "visible") {
            setNotes((s) => [...r.notices, ...s.filter((x) => !r.notices.some((f) => f.id === x.id))].slice(0, 3));
            if (soundOn()) chime();
          }
        }
      } catch {
        /* as above */
      }
      // Every 15 seconds while in use, slower when left open untouched or in the background (see poll.ts).
      if (!stop) timer = window.setTimeout(tick, nextDelay());
    }
    tick();
    // Coming back to the tab: check straight away rather than waiting out the background delay.
    const onShow = () => document.visibilityState === "visible" && now();
    // A chat was just read (or everything marked read): update the counts now, not in 8 seconds.
    const now = () => {
      window.clearTimeout(timer);
      tick();
    };
    window.addEventListener(READ_EVENT, now);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      stop = true;
      window.clearTimeout(timer);
      window.removeEventListener(READ_EVENT, now);
      document.removeEventListener("visibilitychange", onShow);
      document.title = BASE_TITLE;
    };
  }, [me.id]);

  if (!shown.length && !notes.length) return null;
  return (
    <div className="alerts" aria-live="polite" aria-label={t("New messages")}>
      {notes.map((n) => <NoticeBox key={n.id} n={n} onClose={() => setNotes((s) => s.filter((x) => x.id !== n.id))} />)}
      {shown.map((p) => (
        <AlertBox key={p.id} p={p} onClose={() => setShown((s) => s.filter((x) => x.id !== p.id))} />
      ))}
    </div>
  );
}

function AlertBox({ p, onClose }: { p: Update; onClose: () => void }) {
  const timer = useRef<number | undefined>(undefined);
  const start = () => (timer.current = window.setTimeout(onClose, 8000));
  useEffect(() => {
    start();
    return () => window.clearTimeout(timer.current);
  }, []);
  const direct = p.kind === "chat" && !p.board_name;
  const title = direct ? p.author : p.board_name;
  const to = `/${p.kind === "chat" ? "chats" : "boards"}/${p.board_id}`;
  return (
    <div className="alert" onMouseEnter={() => window.clearTimeout(timer.current)} onMouseLeave={start}>
      <button type="button" className="alert-open" onClick={() => { onClose(); navigate(to); }}>
        <span className="avatar" aria-hidden="true">{initials(title)}</span>
        <span className="alert-text">
          <b>{title}</b>
          <span>
            {!direct && <>{p.author}: </>}
            {p.files > 0 && <span className="alert-clip"><Clip size={13} /></span>}
            {p.body || t("Sent a photo or file")}
          </span>
          <small>{p.kind === "chat" ? t("Chat") : t("Board")} · {t("Click to open")}</small>
        </span>
      </button>
      <button type="button" className="alert-close" onClick={onClose} aria-label={t("Dismiss")}><Close size={16} /></button>
    </div>
  );
}

function NoticeBox({ n, onClose }: { n: Notice; onClose: () => void }) {
  const timer = useRef<number | undefined>(undefined);
  const start = () => (timer.current = window.setTimeout(onClose, 10000));
  useEffect(() => {
    start();
    return () => window.clearTimeout(timer.current);
  }, []);
  const open = () => {
    onClose();
    api("/notices/read", { body: { id: n.id } }).catch(() => {}).finally(() => window.dispatchEvent(new Event(NOTICES_EVENT)));
    navigate(n.link);
  };
  return (
    <div className="alert" onMouseEnter={() => window.clearTimeout(timer.current)} onMouseLeave={start}>
      <button type="button" className="alert-open" onClick={open}>
        <span className="alert-text">
          <b>{t("For you")}</b>
          <span>{noticeText(n)}</span>
          <small>{t("Click to open")}</small>
        </span>
      </button>
      <button type="button" className="alert-close" onClick={onClose} aria-label={t("Dismiss")}><Close size={16} /></button>
    </div>
  );
}
