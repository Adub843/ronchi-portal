// Software downloads (Aaron, 2026-11-25), in the knowledge base (the technical reference side).
//  - SoftwareShelf: the packages ("New laptop setup", "Allen-Bradley (legacy)") as tiles on the knowledge base page.
//  - SoftwarePicker: the pop-up. It loads the package's list, one line per folder (and per loose file),
//    people tick what they want and press Download: everything comes down in one go. A folder opens to
//    show its own folders and files, as deep as they go, so one file can be taken out of a big backup
//    without downloading all of it (Aaron, 2026-12-02).
//  - SoftwareManage (/kb/software): where people allowed to manage software make packages and upload
//    single installers or whole program folders. Big files go up in pieces (src/shared/software.ts).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, ApiError, can, type Me } from "../api";
import { t } from "../i18n";
import { Empty, ErrorNote, toast, useLoad } from "../components/ui";
import { navigate } from "../router";
import { cleanFolder, filesUnder, fmtBytes, folderTree, groupByFolder, type InnerFile, type SoftwareFile, type TreeNode } from "../../../src/shared/software";

interface Pkg { id: string; name: string; description: string; legacy: boolean; files: number; size: number }
// inside: a SharePoint folder kept as one line whose contents have been read (how many files it holds).
// root + rel: a file found inside such a folder (the folder line's id, and the file's path below it).
type FileRow = SoftwareFile & { url?: string; link?: boolean; opens?: boolean; inside?: number; root?: string; rel?: string };
/** A whole folder with more files than this opens in SharePoint (one zip) instead of coming down file by file. */
const FOLDER_AS_ONE = 20;
/** A file's size, or "SharePoint" for a file that is only a link (its size isn't known). */
const sizeOf = (f: { size: number; link?: boolean; opens?: boolean }) => (f.opens ? `${f.size ? `${fmtBytes(f.size)} · ` : ""}${t("opens in SharePoint")}` : f.link && !f.size ? t("on SharePoint") : fmtBytes(f.size));

const nFiles = (n: number) => (n === 1 ? t("1 file") : t("{n} files", { n }));
const fileHref = (f: FileRow) => f.url ?? `/api/software/files/${encodeURIComponent(f.id)}`;

// ---------- Tiles on the knowledge base page ----------

// The SharePoint loader wrote the same "Kept on Ronchi SharePoint ..." sentence on every package. It says
// nothing about the package (the tile already ends "on SharePoint"), so it isn't shown (Aaron, 2026-11-28).
const about = (d: string) => (/^Kept on Ronchi SharePoint/i.test(d.trim()) ? "" : d);

export function SoftwareShelf({ me }: { me: Me }) {
  // No request without the permission: it would only be refused (and counts toward Cloudflare's daily allowance).
  const { data, error, reload } = useLoad<{ packages: Pkg[] }>(() => (can(me, "software.view") ? api("/software") : Promise.resolve({ packages: [] })), []);
  const [open, setOpen] = useState<Pkg | null>(null);
  const [uploading, setUploading] = useState(false);
  const [find, setFind] = useState("");
  if (!can(me, "software.view")) return null;
  const all = data?.packages ?? [];
  // Every word typed must be in the name or the description.
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const list = words.length ? all.filter((p) => words.every((w) => `${p.name} ${p.description ?? ""}`.toLowerCase().includes(w))) : all;
  if (data && !all.length && !can(me, "software.manage")) return null;
  return (
    <section className="panel sw-shelf" aria-labelledby="sw-h">
      <div className="row sw-shelf-head">
        <div>
          <h2 id="sw-h">{t("Software and setup files")}</h2>
          <p className="muted small-note">{t("Installers and program folders for laptops and machines. Open one, tick what you need and download it all at once.")}</p>
        </div>
        {can(me, "software.manage") && (
          <div className="row sw-shelf-btns">
            <button className="btn small primary" onClick={() => setUploading(true)}>{t("Upload")}</button>
            <button className="btn small" onClick={() => navigate("/kb/software")}>{t("Manage software")}</button>
          </div>
        )}
      </div>
      <ErrorNote error={error} />
      {all.length > 8 && <input className="panel sw-find" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={t("Search software by name")} aria-label={t("Search software by name")} />}
      {data && !all.length && <Empty>{t("No software yet. Press Manage software to make the first package.")}</Empty>}
      {!!all.length && !list.length && <Empty>{t("No software matches.")}</Empty>}
      <div className="sw-tiles">
        {list.map((p) => (
          <button key={p.id} className="sw-tile" onClick={() => setOpen(p)}>
            <span className="sw-tile-ic" aria-hidden="true">⬇</span>
            <span className="sw-tile-name">{p.name}{p.legacy && <span className="pill p-warn">{t("Legacy")}</span>}</span>
            {about(p.description) && <span className="muted sw-tile-desc">{about(p.description)}</span>}
            <span className="muted mono sw-tile-meta">{nFiles(p.files)} · {p.size ? fmtBytes(p.size) : t("on SharePoint")}</span>
          </button>
        ))}
      </div>
      {open && <SoftwarePicker pkg={open} onClose={() => setOpen(null)} />}
      {uploading && <UploadDialog onClose={() => setUploading(false)} onUploaded={reload} />}
    </section>
  );
}

// ---------- The pop-up ----------

type Node = TreeNode<FileRow>;
/** One thing to fetch: a file, or a whole folder that opens in SharePoint. */
type Job = { label: string; bytes: number; file?: FileRow; open?: string };

interface Progress { done: number; total: number; bytes: number; totalBytes: number; current: string; failed: string[]; finished: boolean; where: "folder" | "downloads" }

/** Chrome and Edge on a computer can save into a folder the person picks, keeping the package's folders. */
const canPickFolder = () => typeof (window as any).showDirectoryPicker === "function";

export function SoftwarePicker({ pkg, onClose }: { pkg: Pkg; onClose: () => void }) {
  const { data, error } = useLoad<{ package: Pkg; files: FileRow[]; sharepoint?: boolean }>(() => api(`/software/${encodeURIComponent(pkg.id)}`), [pkg.id]);
  // With the Microsoft connection set, SharePoint files come through the portal like stored ones.
  const viaPortal = (f: FileRow) => !f.opens && (!f.link || !!data?.sharepoint);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [openLines, setOpenLines] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<Progress | null>(null);
  const stop = useRef(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    box.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy()) onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  });
  const busy = () => !!progress && !progress.finished;

  // What has been read from inside folder lines, by the line's id. Once read, the line gives way to its files.
  const [inner, setInner] = useState<Map<string, FileRow[]>>(new Map());
  const [reading, setReading] = useState<Set<string>>(new Set());
  const base = data?.files ?? [];
  const files = base.flatMap((f) => inner.get(f.id) ?? [f]);
  const tree = folderTree(files);
  const chosen = files.filter((f) => picked.has(f.id));
  const chosenBytes = chosen.reduce((n, f) => n + f.size, 0);
  const pathOf = (f: FileRow) => [f.folder, f.name].filter(Boolean).join("/");
  const state = (list: FileRow[]) => {
    const n = list.filter((f) => picked.has(f.id)).length;
    return n === 0 ? "none" : n === list.length ? "all" : "some";
  };
  const toggle = (ids: string[], on: boolean) => setPicked((p) => {
    const next = new Set(p);
    for (const id of ids) on ? next.add(id) : next.delete(id);
    return next;
  });
  const flip = (key: string) => setOpenLines((o) => { const n = new Set(o); n.has(key) ? n.delete(key) : n.add(key); return n; });

  /** Open a folder line: fetch what is inside it and show it as a folder of the list. */
  async function openFolderLine(f: FileRow) {
    if (reading.has(f.id)) return;
    setReading((r) => new Set(r).add(f.id));
    try {
      const got = (await api(`/software/files/${encodeURIComponent(f.id)}/tree`)) as { files: InnerFile[] };
      const here = pathOf(f);
      const rows: FileRow[] = got.files.map(([rel, size]) => {
        const parts = rel.split("/");
        const name = parts.pop()!;
        return { id: `${f.id}/${rel}`, folder: [here, ...parts].join("/"), name, size, link: true, root: f.id, rel, url: `/api/software/files/${encodeURIComponent(f.id)}/inner?path=${encodeURIComponent(rel)}` };
      });
      if (!rows.length) return toast(t("That folder is empty."));
      setInner((m) => new Map(m).set(f.id, rows));
      // A ticked folder stays ticked: now as every file inside it.
      setPicked((p) => { if (!p.has(f.id)) return p; const n = new Set(p); n.delete(f.id); for (const r of rows) n.add(r.id); return n; });
      setOpenLines((o) => new Set(o).add(`d:${here}`));
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setReading((r) => { const n = new Set(r); n.delete(f.id); return n; });
    }
  }

  /**
   * What Download fetches. Files come one by one, except, while downloads go through SharePoint itself,
   * a whole folder read from SharePoint with many files: that opens in SharePoint, where it saves as one zip.
   */
  function jobsFor(): Job[] {
    const jobs: Job[] = [];
    const one = (f: FileRow) => jobs.push({ label: pathOf(f), bytes: f.size, file: f });
    const walk = (node: Node) => {
      const under = filesUnder(node);
      const root = under[0]?.root;
      const line = root ? base.find((b) => b.id === root) : undefined;
      if (line && !data?.sharepoint && under.length > FOLDER_AS_ONE && under.every((f) => f.root === root && picked.has(f.id)) && node.path.startsWith(pathOf(line))) {
        const rel = node.path.slice(pathOf(line).length + 1);
        const at = `/api/software/files/${encodeURIComponent(root!)}`;
        jobs.push({ label: node.path, bytes: node.size, open: rel ? `${at}/inner?folder=1&path=${encodeURIComponent(rel)}` : at });
        return;
      }
      node.folders.forEach(walk);
      node.files.filter((f) => picked.has(f.id)).forEach(one);
    };
    walk(tree);
    return jobs;
  }
  const jobs = jobsFor();

  async function download() {
    if (!jobs.length) return;
    stop.current = false;
    let dir: any = null;
    if (canPickFolder() && chosen.some(viaPortal)) {
      try {
        dir = await (window as any).showDirectoryPicker({ id: "ronchi-software", mode: "readwrite", startIn: "downloads" });
      } catch (e) {
        if ((e as Error).name === "AbortError") return; // they closed the folder picker
        dir = null; // not allowed here (for example inside a preview): fall back to plain downloads
      }
    }
    const p: Progress = { done: 0, total: jobs.length, bytes: 0, totalBytes: chosenBytes, current: "", failed: [], finished: false, where: dir ? "folder" : "downloads" };
    setProgress({ ...p });
    const root = dir ? await dir.getDirectoryHandle(winName(pkg.name), { create: true }) : null;
    for (const job of jobs) {
      if (stop.current) break;
      const f = job.file;
      p.current = job.label;
      setProgress({ ...p });
      try {
        // Without the Microsoft connection, SharePoint files go through the browser and the person's own sign-in.
        if (!f || f.opens) { window.open(job.open ?? fileHref(f!), "_blank", "noopener"); p.bytes += job.bytes; await new Promise((r) => setTimeout(r, 600)); }
        else if (root && viaPortal(f)) await saveInto(root, f, (n) => { p.bytes += n; setProgress({ ...p }); });
        else { await clickDownload(f); p.bytes += f.size; }
      } catch {
        p.failed.push(p.current);
      }
      p.done++;
      setProgress({ ...p });
    }
    p.finished = true;
    p.current = "";
    setProgress({ ...p });
  }

  const sizeText = (n: Node) => <>{`${nFiles(n.count)} · `}{n.size || !filesUnder(n).some((f) => f.link) ? fmtBytes(n.size) : t("on SharePoint")}</>;

  /** A folder: its tick box covers everything below it, and Show files opens it one level. */
  function folderLine(n: Node, top: boolean) {
    const under = filesUnder(n);
    const s = state(under);
    const key = `d:${n.path}`;
    const expanded = openLines.has(key);
    return (
      <>
        <div className={top ? "sw-line" : "sw-subline"}>
          <label className="sw-check">
            <input type="checkbox" checked={s === "all"} ref={(el) => { if (el) el.indeterminate = s === "some"; }} onChange={(e) => toggle(under.map((f) => f.id), e.target.checked)} />
            <span className="sw-ic" aria-hidden="true">📁</span>
            <span className={top ? "sw-name" : "mono sw-path"}>{n.name}</span>
          </label>
          <span className="muted mono sw-size">{sizeText(n)}</span>
          <button className="linkish small" aria-expanded={expanded} onClick={() => flip(key)}>{expanded ? t("Hide files") : t("Show files")}</button>
        </div>
        {expanded && (
          <ul className="sw-sub">
            {n.folders.map((c) => <li key={`d:${c.path}`} className="sw-dir">{folderLine(c, false)}</li>)}
            {n.files.map((f) => <li key={f.id} className={f.inside ? "sw-dir" : ""}>{fileLine(f, false)}</li>)}
          </ul>
        )}
      </>
    );
  }

  /** A file, or a SharePoint folder kept as one line. When what is inside the folder has been read, Show files opens it. */
  function fileLine(f: FileRow, top: boolean) {
    const canOpen = !!f.inside;
    const row = (
      <>
        <label className="sw-check">
          <input type="checkbox" checked={picked.has(f.id)} onChange={(e) => toggle([f.id], e.target.checked)} />
          {(top || canOpen) && <span className="sw-ic" aria-hidden="true">{f.opens ? "📁" : "📄"}</span>}
          <span className={top ? "sw-name" : "mono sw-path"}>{f.name}</span>
        </label>
        <span className="muted mono sw-size">{canOpen ? `${nFiles(f.inside!)}${f.size ? ` · ${fmtBytes(f.size)}` : ""}` : sizeOf(f)}</span>
        {canOpen && <button className="linkish small" aria-expanded={false} disabled={reading.has(f.id)} onClick={() => openFolderLine(f)}>{reading.has(f.id) ? t("Loading the file list…") : t("Show files")}</button>}
      </>
    );
    return top ? <div className="sw-line">{row}</div> : canOpen ? <div className="sw-subline">{row}</div> : row;
  }

  const pct = progress ? Math.round((progress.totalBytes ? progress.bytes / progress.totalBytes : progress.done / progress.total) * 100) : 0;

  // Drawn on the page body: a panel's blur would otherwise squeeze the pop-up inside that panel.
  return createPortal(
    <div className="sw-overlay" onClick={() => !busy() && onClose()}>
      <div className="sw-dialog panel" role="dialog" aria-modal="true" aria-labelledby="sw-title" tabIndex={-1} ref={box} onClick={(e) => e.stopPropagation()}>
        <div className="sw-dialog-head">
          <div>
            <h2 id="sw-title">{pkg.name}{pkg.legacy && <span className="pill p-warn">{t("Legacy")}</span>}</h2>
            {about(pkg.description) && <p className="muted small-note">{about(pkg.description)}</p>}
          </div>
          <button className="iconbtn" aria-label={t("Close")} disabled={busy()} onClick={onClose}>✕</button>
        </div>

        <ErrorNote error={error} />
        {!data && !error && <div className="sw-loading" role="status"><span className="sw-spin" aria-hidden="true" />{t("Loading the file list…")}</div>}

        {data && !progress && (
          <>
            {!files.length ? <Empty>{t("Nothing has been uploaded to this package yet.")}</Empty> : (
              <>
                <div className="row sw-allrow">
                  <label className="sw-check"><input type="checkbox" checked={chosen.length === files.length && files.length > 0} ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < files.length; }} onChange={(e) => toggle(files.map((f) => f.id), e.target.checked)} /> <strong>{t("Select all")}</strong></label>
                  <span className="muted small-note">{t("{n} folders and files", { n: tree.folders.length + tree.files.length })}{data.package.size ? ` · ${fmtBytes(data.package.size)}` : ""}</span>
                </div>
                <ul className="sw-list">
                  {tree.folders.map((n) => <li key={`d:${n.path}`} className={state(filesUnder(n)) !== "none" ? "on" : ""}>{folderLine(n, true)}</li>)}
                  {tree.files.map((f) => <li key={f.id} className={picked.has(f.id) ? "on" : ""}>{fileLine(f, true)}</li>)}
                </ul>
                <p className="muted small-note sw-how">
                  {jobs.some((j) => j.open && !j.file)
                    ? t("A whole folder with more than {n} files opens in SharePoint, where Download saves it as one zip. Open the folder here to take single files.", { n: FOLDER_AS_ONE })
                    : chosen.length > 0 && !chosen.some(viaPortal)
                    ? t("These come straight from SharePoint with your own Microsoft sign-in, into your Downloads folder.")
                    : canPickFolder()
                    ? t("You choose a folder on your computer and everything is saved there, folders and all.")
                    : t("Each file goes to your Downloads folder. If the browser asks, allow it to download several files.")}
                </p>
              </>
            )}
            <div className="row sw-foot">
              <span className="sw-count">{chosen.length ? chosenBytes ? t("{n} files selected · {size}", { n: chosen.length, size: fmtBytes(chosenBytes) }) : nFiles(chosen.length) : t("Tick the folders or files you want")}</span>
              <button className="btn" onClick={onClose}>{t("Cancel")}</button>
              <button className="btn primary" disabled={!chosen.length} onClick={download}>{t("Download")}</button>
            </div>
          </>
        )}

        {progress && (
          <div className="sw-progress" role="status" aria-live="polite">
            <progress max={100} value={pct} />
            <p className="small-note">
              {progress.finished
                ? progress.failed.length
                  ? t("{n} of {total} files downloaded. These didn't come down:", { n: progress.total - progress.failed.length, total: progress.total })
                  : progress.where === "folder"
                    ? t("All {total} files are saved in the folder you chose, inside {name}.", { total: progress.total, name: winName(pkg.name) })
                    : t("All {total} files were sent to your Downloads folder.", { total: progress.total })
                : t("Downloading {n} of {total}: {file}", { n: Math.min(progress.done + 1, progress.total), total: progress.total, file: progress.current })}
            </p>
            {progress.finished && progress.failed.length > 0 && <ul className="mono small-note">{progress.failed.map((f) => <li key={f}>{f}</li>)}</ul>}
            <p className="muted small-note mono">{progress.totalBytes ? `${fmtBytes(progress.bytes)} / ${fmtBytes(progress.totalBytes)}` : ""}</p>
            <div className="row sw-foot">
              {progress.finished
                ? <><button className="btn" onClick={() => setProgress(null)}>{t("Pick more")}</button><button className="btn primary" onClick={onClose}>{t("Done")}</button></>
                : <button className="btn" onClick={() => { stop.current = true; }}>{t("Stop after this file")}</button>}
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** A folder name Windows will accept. */
function winName(s: string) {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f"<>|:*?\\/]/g, "-").trim() || "Software";
}

/** Fetch one file, waiting and trying again if the portal says "too many requests". */
async function fetchFile(f: FileRow): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(fileHref(f), { credentials: "same-origin" });
    if (res.ok) return res;
    if (res.status === 429 && attempt < 4) { await new Promise((r) => setTimeout(r, 15000)); continue; }
    throw new ApiError(res.status, "Download failed.");
  }
}

/** Save one file into the chosen folder, making its folders on the way. Streams, so big installers never sit in memory. */
async function saveInto(root: any, f: FileRow, onBytes: (n: number) => void) {
  let dir = root;
  for (const part of f.folder.split("/").filter(Boolean)) dir = await dir.getDirectoryHandle(winName(part), { create: true });
  const handle = await dir.getFileHandle(winName(f.name), { create: true });
  const res = await fetchFile(f);
  const out = await handle.createWritable();
  const count = new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, ctl) { onBytes(chunk.byteLength); ctl.enqueue(chunk); } });
  await res.body!.pipeThrough(count).pipeTo(out);
}

/** Without a folder picker: hand each file to the browser as a normal download, a moment apart. */
async function clickDownload(f: FileRow) {
  const a = document.createElement("a");
  a.href = fileHref(f);
  a.download = f.name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  await new Promise((r) => setTimeout(r, 900));
}

// ---------- Managing packages and uploads (/kb/software) ----------

interface Upload { key: string; name: string; folder: string; size: number; sent: number; state: "waiting" | "sending" | "done" | "failed"; error?: string }

export function SoftwareManage({ me }: { me: Me }) {
  const { data, error, reload } = useLoad<{ packages: Pkg[]; sharepoint?: boolean }>(() => api("/software"), []);
  const [sel, setSel] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", description: "", legacy: false });
  if (!can(me, "software.manage")) return <ErrorNote error={t("Your role doesn't allow this.")} />;
  const list = data?.packages ?? [];
  const current = list.find((p) => p.id === sel) ?? null;

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api("/software", { body: form });
      setForm({ name: "", description: "", legacy: false });
      setSel(r.id);
      reload();
    } catch (err) {
      toast((err as Error).message);
    }
  }

  return (
    <>
      <div className="pagehead row">
        <div>
          <h1>{t("Manage software")}</h1>
          <p className="muted">{t("Make packages like New laptop setup and upload installers or whole program folders. Everyone with Download software sees them in the knowledge base.")}</p>
        </div>
        <button className="btn" onClick={() => navigate("/kb")}>{t("Back to the knowledge base")}</button>
      </div>
      <ErrorNote error={error} />
      {data && (
        <p className={`small-note sw-connection${data.sharepoint ? " on" : ""}`}>
          {data.sharepoint
            ? t("SharePoint connection: on. Downloads come through the portal, so staff don't need SharePoint access, and whole folders can be linked at once.")
            : t("SharePoint connection: not set up yet. Downloads open SharePoint with each person's own Microsoft sign-in. An admin can turn it on later.")}
        </p>
      )}
      <div className="sw-manage">
        <aside className="panel sw-pkgs">
          <h2>{t("Packages")}</h2>
          {data && !list.length && <p className="muted small-note">{t("No packages yet.")}</p>}
          <ul>
            {list.map((p) => (
              <li key={p.id}>
                <button className={`sw-pkg${p.id === sel ? " on" : ""}`} onClick={() => setSel(p.id)}>
                  <span>{p.name}{p.legacy && <span className="pill p-warn">{t("Legacy")}</span>}</span>
                  <span className="muted mono">{nFiles(p.files)} · {p.size ? fmtBytes(p.size) : t("on SharePoint")}</span>
                </button>
              </li>
            ))}
          </ul>
          <form className="sw-new" onSubmit={create}>
            <h3>{t("New package")}</h3>
            <label>{t("Name")}<input value={form.name} maxLength={120} required onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t("For example: New laptop setup")} /></label>
            <label>{t("What it's for")}<input value={form.description} maxLength={500} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
            <label className="sw-check"><input type="checkbox" checked={form.legacy} onChange={(e) => setForm({ ...form, legacy: e.target.checked })} /> {t("Legacy software (older machines)")}</label>
            <button className="btn primary" type="submit">{t("Make package")}</button>
          </form>
        </aside>
        <div className="panel sw-pkg-body">
          {current ? <PackageEditor key={current.id} pkg={current} onChanged={reload} onRemoved={() => { setSel(null); reload(); }} /> : <Empty>{t("Pick a package on the left, or make a new one.")}</Empty>}
        </div>
      </div>
    </>
  );
}

function PackageEditor({ pkg, onChanged, onRemoved }: { pkg: Pkg; onChanged: () => void; onRemoved: () => void }) {
  const { data, error, reload } = useLoad<{ package: Pkg; files: FileRow[] }>(() => api(`/software/${encodeURIComponent(pkg.id)}`), [pkg.id]);
  const [sure, setSure] = useState(false);
  const [edit, setEdit] = useState({ name: pkg.name, description: pkg.description, legacy: pkg.legacy });
  const [uploading, setUploading] = useState(false);

  async function save() {
    try {
      await api(`/software/${pkg.id}`, { method: "PATCH", body: edit });
      toast(t("Saved."));
      onChanged();
    } catch (e) {
      toast((e as Error).message);
    }
  }
  async function removeFile(f: FileRow) {
    try {
      await api(`/software/files/${f.id}`, { method: "DELETE" });
      reload();
      onChanged();
    } catch (e) {
      toast((e as Error).message);
    }
  }
  async function removePkg() {
    if (!sure) return setSure(true);
    try {
      await api(`/software/${pkg.id}`, { method: "DELETE" });
      toast(t("Removed"));
      onRemoved();
    } catch (e) {
      toast((e as Error).message);
    }
  }

  const g = groupByFolder(data?.files ?? []);
  return (
    <>
      <div className="sw-edit">
        <label>{t("Name")}<input value={edit.name} maxLength={120} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
        <label>{t("What it's for")}<input value={edit.description} maxLength={500} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></label>
        <label className="sw-check"><input type="checkbox" checked={edit.legacy} onChange={(e) => setEdit({ ...edit, legacy: e.target.checked })} /> {t("Legacy software (older machines)")}</label>
        <div className="row">
          <button className="btn" onClick={save}>{t("Save")}</button>
          <button className="btn danger" onClick={removePkg}>{sure ? t("Yes, remove the package and its files") : t("Remove package")}</button>
        </div>
      </div>

      <div className="row sw-addrow">
        <button className="btn primary" onClick={() => setUploading(true)}>{t("Upload files or a folder")}</button>
      </div>
      {uploading && <UploadDialog startPkg={pkg.id} onClose={() => setUploading(false)} onUploaded={() => { reload(); onChanged(); }} />}

      <h3>{t("In this package")}</h3>
      <ErrorNote error={error} />
      {data && !data.files.length && <Empty>{t("Nothing has been uploaded to this package yet.")}</Empty>}
      {g.folders.map((d) => (
        <details key={d.name} className="sw-folder">
          <summary><span aria-hidden="true">📁</span> <strong>{d.name}</strong> <span className="muted mono">{nFiles(d.files.length)} · {fmtBytes(d.size)}</span></summary>
          <ul>{d.files.map((f) => <FileLine key={f.id} f={f} onRemove={() => removeFile(f)} />)}</ul>
        </details>
      ))}
      {g.loose.length > 0 && <ul className="sw-loose">{g.loose.map((f) => <FileLine key={f.id} f={f} onRemove={() => removeFile(f)} />)}</ul>}
    </>
  );
}

// ---------- The upload pop-up: choose where the files go, then send them ----------
// (Aaron, 2026-11-25: "when uploading a file you should be able to choose where the file is uploaded to
// like software and setup files".) Software and setup files is the only place that takes files today;
// the list is ready for more places later.

const NEW = "__new__";
const PLACES = [{ id: "software", label: "Software and setup files" }];

export function UploadDialog({ startPkg, onClose, onUploaded }: { startPkg?: string; onClose: () => void; onUploaded: () => void }) {
  const pkgs = useLoad<{ packages: Pkg[]; sharepoint?: boolean }>(() => api("/software"), []);
  const [place, setPlace] = useState(PLACES[0]!.id);
  const [pkgId, setPkgId] = useState(startPkg ?? "");
  const [newPkg, setNewPkg] = useState({ name: "", legacy: false });
  const [folder, setFolder] = useState("");
  const [newFolder, setNewFolder] = useState("");
  const [chosen, setChosen] = useState<File[]>([]);
  // Aaron, 2026-11-25: "we dont have to store the software ... tunnel that file from share point for now".
  // Linking to SharePoint is the default; copying into portal storage stays for later.
  const [source, setSource] = useState<"sharepoint" | "copy">("sharepoint");
  const [links, setLinks] = useState("");
  const [saving, setSaving] = useState(false);
  const [added, setAdded] = useState<number | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const filesIn = useRef<HTMLInputElement>(null);
  const folderIn = useRef<HTMLInputElement>(null);
  const list = pkgs.data?.packages ?? [];
  const pick = pkgId || (list[0]?.id ?? NEW);
  const contents = useLoad<{ files: FileRow[] } | null>(() => (pick && pick !== NEW ? api(`/software/${encodeURIComponent(pick)}`) : Promise.resolve(null)), [pick]);
  const folders = [...new Set((contents.data?.files ?? []).flatMap((f) => f.folder.split("/").map((_, i, a) => a.slice(0, i + 1).join("/"))).filter(Boolean))].sort();
  const running = uploads.some((u) => u.state === "waiting" || u.state === "sending");
  const finished = uploads.length > 0 && !running;
  const chosenBytes = chosen.reduce((n, f) => n + f.size, 0);

  function add(files: File[]) {
    if (files.length) setChosen((c) => [...c, ...files]);
    if (filesIn.current) filesIn.current.value = "";
    if (folderIn.current) folderIn.current.value = "";
  }

  async function resolveTarget(): Promise<{ target: string; base: string } | null> {
    const base = folder === NEW ? cleanFolder(newFolder) : folder;
    if (base === null || (folder === NEW && !base)) { toast(t("That folder name can't be used.")); return null; }
    let target = pick;
    if (target === NEW) {
      if (!newPkg.name.trim()) { toast(t("Give the new package a name.")); return null; }
      try {
        target = (await api<{ id: string }>("/software", { body: { name: newPkg.name, legacy: newPkg.legacy } })).id;
        setPkgId(target);
      } catch (e) {
        toast((e as Error).message);
        return null;
      }
    }
    return { target, base };
  }

  async function addLinks() {
    const lines = links.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    if (!lines.length) return;
    setSaving(true);
    const r = await resolveTarget();
    if (!r) return setSaving(false);
    try {
      const res = await api<{ added: number }>(`/software/${encodeURIComponent(r.target)}/links`, { body: { folder: r.base, links: lines } });
      setAdded(res.added);
      setLinks("");
      onUploaded();
    } catch (e) {
      toast((e as Error).message);
    }
    setSaving(false);
  }

  async function start() {
    const r = await resolveTarget();
    if (!r) return;
    const { target, base } = r;
    const jobs = chosen.map((f, i) => {
      // A folder upload keeps the folders it came in (webkitRelativePath is "Folder/Sub/file.exe").
      const rel = (f as any).webkitRelativePath as string | undefined;
      const sub = rel ? rel.split("/").slice(0, -1).join("/") : "";
      return { file: f, up: { key: `${Date.now()}-${i}`, name: f.name, folder: [base, sub].filter(Boolean).join("/"), size: f.size, sent: 0, state: "waiting" as const } };
    });
    setUploads(jobs.map((j) => j.up));
    setChosen([]);
    const set = (key: string, patch: Partial<Upload>) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, ...patch } : x)));
    for (const { file, up } of jobs) {
      set(up.key, { state: "sending" });
      try {
        await uploadOne(target, file, up.folder, (sent) => set(up.key, { sent }));
        set(up.key, { state: "done", sent: file.size });
      } catch (e) {
        set(up.key, { state: "failed", error: (e as Error).message });
      }
    }
    onUploaded();
  }

  const pkgName = pick === NEW ? newPkg.name : list.find((p) => p.id === pick)?.name ?? "";
  const where = [t(PLACES.find((x) => x.id === place)!.label), pkgName, folder === NEW ? newFolder : folder].filter(Boolean).join(" › ");

  return createPortal(
    <div className="sw-overlay" onClick={() => !running && onClose()}>
      <div className="sw-dialog panel" role="dialog" aria-modal="true" aria-labelledby="up-title" onClick={(e) => e.stopPropagation()}>
        <div className="sw-dialog-head">
          <h2 id="up-title">{t("Upload")}</h2>
          <button className="iconbtn" aria-label={t("Close")} disabled={running} onClick={onClose}>✕</button>
        </div>

        {!uploads.length && (
          <>
            <fieldset className="sw-where">
              <legend>{t("Where should the files go?")}</legend>
              <label>{t("Upload to")}
                <select id="up-place" value={place} onChange={(e) => setPlace(e.target.value)}>
                  {PLACES.map((x) => <option key={x.id} value={x.id}>{t(x.label)}</option>)}
                </select>
              </label>
              <label>{t("Package")}
                <select id="up-pkg" value={pick} onChange={(e) => { setPkgId(e.target.value); setFolder(""); }}>
                  {list.map((p) => <option key={p.id} value={p.id}>{p.name}{p.legacy && !/legacy/i.test(p.name) ? ` (${t("Legacy")})` : ""}</option>)}
                  <option value={NEW}>{t("New package…")}</option>
                </select>
              </label>
              {pick === NEW && (
                <div className="sw-newpkg">
                  <input id="up-newpkg" value={newPkg.name} maxLength={120} placeholder={t("For example: New laptop setup")} aria-label={t("New package name")} onChange={(e) => setNewPkg({ ...newPkg, name: e.target.value })} />
                  <label className="sw-check"><input type="checkbox" checked={newPkg.legacy} onChange={(e) => setNewPkg({ ...newPkg, legacy: e.target.checked })} /> {t("Legacy software (older machines)")}</label>
                </div>
              )}
              <label>{t("Folder")}
                <select id="up-folder" value={folder} onChange={(e) => setFolder(e.target.value)}>
                  <option value="">{t("No folder (top of the package)")}</option>
                  {folders.map((f) => <option key={f} value={f}>{f.split("/").join(" › ")}</option>)}
                  <option value={NEW}>{t("New folder…")}</option>
                </select>
              </label>
              {folder === NEW && <input id="up-newfolder" value={newFolder} maxLength={200} placeholder={t("For example: Studio 5000 v33")} aria-label={t("New folder name")} onChange={(e) => setNewFolder(e.target.value)} />}
            </fieldset>

            <fieldset className="sw-source">
              <legend>{t("How")}</legend>
              <label className="sw-check"><input type="radio" name="up-source" checked={source === "sharepoint"} onChange={() => setSource("sharepoint")} /> {t("Link to files on SharePoint (nothing is copied)")}</label>
              <label className="sw-check"><input type="radio" name="up-source" checked={source === "copy"} onChange={() => setSource("copy")} /> {t("Copy files into portal storage (uses Cloudflare space)")}</label>
            </fieldset>

            {source === "sharepoint" && (
              <div className="sw-links">
                <label htmlFor="up-links">{t("SharePoint links, one per line")}</label>
                <textarea id="up-links" rows={4} value={links} onChange={(e) => { setLinks(e.target.value); setAdded(null); }} placeholder="https://ronchiam.sharepoint.com/sites/HelpReferenceDocuments/…/Studio 5000 v32.iso" />
                <p className="muted small-note">{pkgs.data?.sharepoint
                  ? t("In SharePoint, copy the link to a file or a whole folder. A folder brings in every file inside it, subfolders and all. Downloads come through the portal.")
                  : t("In SharePoint, open the file's menu and copy its link, or copy the address while the file is open. Links to a whole folder can't be used; add the files inside it. People download with their own Microsoft sign-in.")}</p>
                {added !== null && <p className="small-note sw-goes">{t("{n} links added to {where}", { n: added, where })}</p>}
              </div>
            )}

            {source === "copy" && <div className="sw-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); add([...e.dataTransfer.files]); }}>
              <div className="row">
                <button className="btn" onClick={() => filesIn.current?.click()}>{t("Choose files")}</button>
                <button className="btn" onClick={() => folderIn.current?.click()}>{t("Choose a whole folder")}</button>
                <input ref={filesIn} type="file" multiple hidden onChange={(e) => add([...(e.target.files ?? [])])} />
                <input ref={folderIn} type="file" multiple hidden {...({ webkitdirectory: "", directory: "" } as any)} onChange={(e) => add([...(e.target.files ?? [])])} />
              </div>
              <p className="muted small-note">{chosen.length ? `${nFiles(chosen.length)} · ${fmtBytes(chosenBytes)}` : t("Or drag files here. Any kind of file, up to 50 GB each. A whole folder keeps its folders.")}</p>
            </div>}
            {(source === "copy" ? chosen.length > 0 : !!links.trim()) && <p className="small-note sw-goes">{t("Goes to: {where}", { where })}</p>}
            <div className="row sw-foot">
              <button className="btn" onClick={onClose}>{added !== null ? t("Done") : t("Cancel")}</button>
              {source === "copy"
                ? <button className="btn primary" disabled={!chosen.length} onClick={start}>{t("Upload")}</button>
                : <button className="btn primary" disabled={!links.trim() || saving} onClick={addLinks}>{t("Add links")}</button>}
            </div>
          </>
        )}

        {uploads.length > 0 && (
          <>
            <p className="small-note sw-goes">{t("Goes to: {where}", { where })}</p>
            <ul className="sw-uploads">
              {uploads.map((u) => (
                <li key={u.key}>
                  <span className="mono sw-path">{u.folder ? `${u.folder}/` : ""}{u.name}</span>
                  <progress max={u.size || 1} value={u.sent} />
                  <span className={`small-note ${u.state === "failed" ? "sw-bad" : "muted"}`}>
                    {u.state === "done" ? t("Uploaded") : u.state === "failed" ? u.error : u.state === "waiting" ? t("Waiting") : `${fmtBytes(u.sent)} / ${fmtBytes(u.size)}`}
                  </span>
                </li>
              ))}
            </ul>
            <p className="muted small-note">{running ? t("Big installers go up in 50 MB pieces. Keep this page open until every file says Uploaded.") : ""}</p>
            <div className="row sw-foot">
              {finished && <button className="btn" onClick={() => setUploads([])}>{t("Upload more")}</button>}
              <button className="btn primary" disabled={running} onClick={onClose}>{t("Done")}</button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

function FileLine({ f, onRemove }: { f: FileRow; onRemove: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <li className="sw-fileline">
      <span className="mono sw-path">{f.folder ? `${f.folder}/` : ""}{f.name}</span>
      <span className="muted mono">{sizeOf(f)}</span>
      <button className="linkish small" onClick={() => (sure ? onRemove() : setSure(true))}>{sure ? t("Yes, remove") : t("Remove")}</button>
    </li>
  );
}

/** Start the file, send it piece by piece, then finish it. Retries a piece twice if the connection drops. */
async function uploadOne(pkgId: string, file: File, folder: string, onSent: (n: number) => void) {
  const start = await api<{ id: string; partBytes: number; parts: number }>(`/software/${encodeURIComponent(pkgId)}/files`, { body: { name: file.name, folder, size: file.size } });
  const parts: { n: number; etag: string }[] = [];
  for (let n = 1; n <= start.parts; n++) {
    const piece = file.slice((n - 1) * start.partBytes, Math.min(n * start.partBytes, file.size));
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(`/api/software/files/${encodeURIComponent(start.id)}/parts/${n}`, { method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/octet-stream", "X-Ronchi": "1" }, body: piece });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new ApiError(res.status, (data as any).error ?? "Upload failed.");
        parts.push({ n, etag: (data as any).etag });
        break;
      } catch (e) {
        if (attempt >= 2 || (e instanceof ApiError && e.status < 500 && e.status !== 429)) {
          await api(`/software/files/${encodeURIComponent(start.id)}`, { method: "DELETE" }).catch(() => undefined);
          throw e;
        }
        await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
      }
    }
    onSent(Math.min(n * start.partBytes, file.size));
  }
  await api(`/software/files/${encodeURIComponent(start.id)}/complete`, { body: { parts } });
}
