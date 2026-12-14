// Ronchi Connect, the engineer's side in the browser. Two parts:
//   Hub     the small control connection to the portal (codes, consent, chat, the handshake)
//   Remote  the direct link to the customer's computer: their screen, our mouse and keyboard, files
// The messages are the ones Aaron's Ronchi Connect v0.1 uses (docs/PROTOCOL.md in that repository),
// so this talks to the customer program as it was built.
import { api } from "../api";

export type Msg = Record<string, any>;
type Listener = (m: Msg) => void;

export class Hub {
  private ws: WebSocket | null = null;
  private listeners = new Map<string, Set<Listener>>();
  private pending = new Map<number, { resolve: (m: Msg) => void; reject: (e: Error) => void; timer: number }>();
  private nextId = 1;
  private keepalive = 0;
  private closed = false;
  iceServers: RTCIceServer[] = [];
  peerId = "";
  /** This person's own 9-digit code, which a customer can type into their Ronchi program. */
  code = "";

  on(type: string, fn: Listener): () => void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
    return () => this.listeners.get(type)?.delete(fn);
  }
  private emit(type: string, m: Msg) { for (const fn of this.listeners.get(type) ?? []) fn(m); }

  /** Open the connection. Resolves once the portal has let this person in. */
  async open(): Promise<void> {
    const { ticket } = await api<{ ticket: string }>("/connect/ticket", { body: {} });
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/connect/tech?ticket=${ticket}`);
    this.ws = ws;
    ws.onmessage = (e) => this.onMessage(e.data);
    await new Promise<void>((resolve, reject) => {
      const off = this.on("hello", (m) => { off(); this.peerId = m.peerId; this.iceServers = m.iceServers ?? []; this.code = m.code ?? ""; resolve(); });
      ws.onerror = () => reject(new Error("Could not reach Ronchi Connect."));
      ws.onclose = () => { reject(new Error("Could not reach Ronchi Connect.")); this.lost(); };
    });
    this.keepalive = window.setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send("ping"); }, 25000);
  }
  private onMessage(data: unknown) {
    if (data === "pong" || typeof data !== "string") return;
    let m: Msg;
    try { m = JSON.parse(data); } catch { return; }
    if (m.type === "reply") {
      const w = this.pending.get(m.reqId);
      if (!w) return;
      this.pending.delete(m.reqId);
      clearTimeout(w.timer);
      if (m.ok) w.resolve(m);
      else w.reject(Object.assign(new Error(m.error?.message ?? "Something went wrong."), { code: m.error?.code }));
    } else this.emit(m.type, m);
  }
  private lost() {
    clearInterval(this.keepalive);
    for (const w of this.pending.values()) { clearTimeout(w.timer); w.reject(new Error("The connection to Ronchi Connect was lost.")); }
    this.pending.clear();
    if (!this.closed) this.emit("close", {});
  }
  get isOpen() { return this.ws?.readyState === WebSocket.OPEN; }

  request(type: string, payload: Msg = {}): Promise<Msg> {
    if (!this.isOpen) return Promise.reject(new Error("Not connected to Ronchi Connect."));
    const reqId = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => { this.pending.delete(reqId); reject(new Error("The server did not answer in time.")); }, 15000);
      this.pending.set(reqId, { resolve, reject, timer });
      this.ws!.send(JSON.stringify({ type, reqId, ...payload }));
    });
  }
  close() { this.closed = true; clearInterval(this.keepalive); this.ws?.close(); }
}

export interface Transfer { id: string; name: string; size: number; done: number; direction: "in" | "out"; state: "active" | "done" | "failed" }
export interface Hello { displays: { id: string; label: string; width: number; height: number }[]; displayId: string; inputAvailable: boolean; platform: string }
const CHUNK = 32 * 1024;
const HIGH_WATER = 1024 * 1024;

/** The direct link to the customer's computer. The customer's side opens it; we answer. */
export class Remote {
  pc: RTCPeerConnection;
  private control: RTCDataChannel | null = null;
  private files: RTCDataChannel | null = null;
  private incoming: { id: string; name: string; size: number; done: number; parts: ArrayBuffer[] } | null = null;
  private sendQueue: Promise<void> = Promise.resolve();
  private offs: (() => void)[] = [];
  hello: Hello | null = null;

  constructor(private hub: Hub, sessionId: string, private ui: {
    onStream(s: MediaStream): void; onState(s: RTCPeerConnectionState): void; onHello(h: Hello): void;
    onDisplay(id: string): void; onClipboard(text: string): void; onTransfer(t: Transfer): void; onFile(name: string, blob: Blob): void;
  }) {
    const pc = (this.pc = new RTCPeerConnection({ iceServers: hub.iceServers }));
    pc.ontrack = (e) => ui.onStream(e.streams[0] ?? new MediaStream([e.track]));
    pc.ondatachannel = (e) => {
      if (e.channel.label === "control") {
        this.control = e.channel;
        e.channel.onmessage = (ev) => this.onControl(ev.data);
      } else if (e.channel.label === "files") {
        this.files = e.channel;
        e.channel.binaryType = "arraybuffer";
        e.channel.bufferedAmountLowThreshold = HIGH_WATER / 4;
        e.channel.onmessage = (ev) => this.onFileData(ev.data);
      }
    };
    pc.onicecandidate = (e) => { if (e.candidate) hub.request("signal", { data: { candidate: e.candidate.toJSON() } }).catch(() => undefined); };
    pc.onconnectionstatechange = () => ui.onState(pc.connectionState);
    this.offs.push(hub.on("signal", (m) => { if (m.sessionId === sessionId) void this.onSignal(m.data); }));
  }

  private async onSignal(data: Msg) {
    try {
      if (data.description) {
        await this.pc.setRemoteDescription(data.description);
        if (data.description.type === "offer") {
          await this.pc.setLocalDescription(await this.pc.createAnswer());
          await this.hub.request("signal", { data: { description: this.pc.localDescription!.toJSON() } });
        }
      } else if (data.candidate) await this.pc.addIceCandidate(data.candidate);
    } catch (err) { console.warn("Signal could not be applied", err); }
  }

  send(message: Msg) { if (this.control?.readyState === "open") this.control.send(JSON.stringify(message)); }
  private onControl(raw: string) {
    let m: Msg;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.t === "hello") { this.hello = m as Hello; this.ui.onHello(this.hello); }
    else if (m.t === "display") this.ui.onDisplay(String(m.id));
    else if (m.t === "clipboard") this.ui.onClipboard(String(m.text ?? ""));
  }

  /** Whether traffic goes straight between the two computers or through a relay, and how fast. */
  async stats(): Promise<{ relayed: boolean; ms: number | null } | null> {
    if (this.pc.connectionState !== "connected") return null;
    const stats = await this.pc.getStats();
    let pair: any = null;
    stats.forEach((r: any) => { if (r.type === "transport" && r.selectedCandidatePairId) pair = stats.get(r.selectedCandidatePairId); });
    if (!pair) stats.forEach((r: any) => { if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded") pair = r; });
    if (!pair) return null;
    const relayed = [stats.get(pair.localCandidateId), stats.get(pair.remoteCandidateId)].some((c: any) => c?.candidateType === "relay");
    return { relayed, ms: pair.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) : null };
  }

  get filesReady() { return this.files?.readyState === "open"; }
  sendFile(file: File) {
    const id = crypto.randomUUID();
    const tell = (done: number, state: Transfer["state"]) => this.ui.onTransfer({ id, name: file.name, size: file.size, done, direction: "out", state });
    this.sendQueue = this.sendQueue.then(async () => {
      const ch = this.files!;
      ch.send(JSON.stringify({ t: "start", id, name: file.name, size: file.size }));
      tell(0, "active");
      for (let at = 0; at < file.size; at += CHUNK) {
        if (ch.readyState !== "open") throw new Error("closed");
        if (ch.bufferedAmount > HIGH_WATER) await new Promise((r) => ch.addEventListener("bufferedamountlow", r, { once: true }));
        const chunk = await file.slice(at, at + CHUNK).arrayBuffer();
        ch.send(chunk);
        tell(Math.min(file.size, at + chunk.byteLength), "active");
      }
      ch.send(JSON.stringify({ t: "end", id }));
      tell(file.size, "done");
    }).catch(() => tell(0, "failed"));
  }
  private onFileData(data: string | ArrayBuffer) {
    const f = this.incoming;
    if (typeof data !== "string") {
      if (!f) return;
      f.parts.push(data);
      f.done += data.byteLength;
      this.ui.onTransfer({ id: f.id, name: f.name, size: f.size, done: f.done, direction: "in", state: "active" });
      return;
    }
    let m: Msg;
    try { m = JSON.parse(data); } catch { return; }
    if (m.t === "start") {
      // Keep only the file's own name: no folders, no odd characters.
      const name = String(m.name ?? "file").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 150) || "file";
      this.incoming = { id: `in-${m.id}`, name, size: Number(m.size) || 0, done: 0, parts: [] };
      this.ui.onTransfer({ id: this.incoming.id, name, size: this.incoming.size, done: 0, direction: "in", state: "active" });
    } else if (m.t === "end" && f) {
      this.incoming = null;
      this.ui.onFile(f.name, new Blob(f.parts));
      this.ui.onTransfer({ id: f.id, name: f.name, size: f.size, done: f.size, direction: "in", state: "done" });
    } else if (m.t === "cancel" && f) {
      this.incoming = null;
      this.ui.onTransfer({ id: f.id, name: f.name, size: f.size, done: f.done, direction: "in", state: "failed" });
    }
  }

  close() { this.offs.forEach((off) => off()); this.pc.close(); }
}

/** Key combinations the engineer's own computer would swallow, offered as buttons. */
export const KEY_COMBOS: { label: string; codes: string[] }[] = [
  { label: "Windows key", codes: ["MetaLeft"] },
  { label: "Alt + Tab", codes: ["AltLeft", "Tab"] },
  { label: "Ctrl + Shift + Esc (Task Manager)", codes: ["ControlLeft", "ShiftLeft", "Escape"] },
  { label: "Alt + F4", codes: ["AltLeft", "F4"] },
  { label: "Win + R (Run)", codes: ["MetaLeft", "KeyR"] },
  { label: "Win + E (Explorer)", codes: ["MetaLeft", "KeyE"] },
  { label: "Win + D (Desktop)", codes: ["MetaLeft", "KeyD"] },
  { label: "Print Screen", codes: ["PrintScreen"] },
];
