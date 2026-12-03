// Software downloads: rules shared by the Worker (the real checks) and the app (grouping, sizes).

/** Each upload piece. Cloudflare takes up to 100 MB per request; the bucket needs every piece but the last to be the same size. */
export const PART_BYTES = 50 * 1024 * 1024;
/** The biggest single file (a full Studio 5000 DVD image is around 10 GB). */
export const MAX_SOFTWARE_BYTES = 50 * 1024 * 1024 * 1024;

/** A file name without folders or characters Windows won't save. */
export function softwareFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "").trim().slice(0, 200);
  return clean && clean !== "." && clean !== ".." ? clean : "file";
}

/**
 * A folder path inside a package, with / between folders ("" = no folder).
 * Backslashes become /, empty parts are dropped. null when it tries to climb out (..), names a drive
 * (C:) or uses characters Windows won't allow, so a saved folder always lands inside the package's folder.
 */
export function cleanFolder(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > 400) return null;
  const parts = value.split(/[\\/]/).map((p) => p.trim()).filter((p) => p && p !== ".");
  // eslint-disable-next-line no-control-regex
  if (parts.some((p) => p === ".." || /[\u0000-\u001f\u007f"<>|:*?]/.test(p) || p.length > 120)) return null;
  if (parts.length > 12) return null;
  return parts.join("/");
}

export interface SoftwareFile { id: string; folder: string; name: string; size: number }
export interface FolderGroup { name: string; files: SoftwareFile[]; size: number }

/**
 * The pop-up's list: one line per top-level folder (everything under it goes with it), then any
 * files that aren't in a folder, one line each under "Files".
 */
export function groupByFolder(files: SoftwareFile[]): { folders: FolderGroup[]; loose: SoftwareFile[] } {
  const map = new Map<string, FolderGroup>();
  const loose: SoftwareFile[] = [];
  for (const f of files) {
    if (!f.folder) { loose.push(f); continue; }
    const top = f.folder.split("/")[0]!;
    const g = map.get(top) ?? { name: top, files: [], size: 0 };
    g.files.push(f);
    g.size += f.size;
    map.set(top, g);
  }
  return { folders: [...map.values()].sort((a, b) => a.name.localeCompare(b.name)), loose: loose.sort((a, b) => a.name.localeCompare(b.name)) };
}

export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/**
 * A Ronchi SharePoint file link turned into its direct download address, and the file's name.
 * Takes the three kinds of link people copy: the file's own address, the library page link
 * (…/Forms/AllItems.aspx?id=/sites/…/file.exe) and a sharing link (…/:u:/s/Site/Token).
 * Only https links on a *.sharepoint.com address; null for anything else, and for a folder
 * (no file extension), because a folder can't be downloaded as one link.
 */
export function sharePointLink(input: string): { download: string; name: string | null } | null {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !/^[a-z0-9-]+\.sharepoint\.com$/i.test(u.hostname) || u.username || u.password) return null;
  // Sharing link: SharePoint downloads it when download=1 is added.
  if (/^\/:[a-z]:\//i.test(u.pathname)) {
    u.searchParams.set("download", "1");
    return { download: u.toString(), name: null };
  }
  let path = u.searchParams.get("id") ?? decodeURIComponent(u.pathname);
  if (!path.startsWith("/sites/") && !path.startsWith("/teams/")) return null;
  if (/\/Forms\/[^/]+\.aspx$/i.test(path) || path.includes("/_layouts/")) return null;
  const name = path.split("/").pop() ?? "";
  if (!/\.[A-Za-z0-9]{1,8}$/.test(name)) return null; // a folder
  const site = path.split("/").slice(0, 3).join("/"); // /sites/HelpReferenceDocuments
  return { download: `https://${u.hostname}${site}/_layouts/15/download.aspx?SourceUrl=${encodeURIComponent(path)}`, name };
}

/**
 * Where a pasted SharePoint link points, for the Microsoft Graph shares API: the absolute URL to
 * look up and whether it is a folder. Null for anything that isn't on Ronchi's SharePoint.
 */
export function sharePointTarget(input: string): { url: string; folder: boolean } | null {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !/^[a-z0-9-]+\.sharepoint\.com$/i.test(u.hostname) || u.username || u.password) return null;
  const share = /^\/:([a-z]):\//i.exec(u.pathname);
  if (share) {
    u.searchParams.delete("download");
    return { url: u.toString(), folder: share[1]!.toLowerCase() === "f" };
  }
  const path = u.searchParams.get("id") ?? decodeURIComponent(u.pathname);
  if (!path.startsWith("/sites/") && !path.startsWith("/teams/")) return null;
  if (/\/Forms\/[^/]+\.aspx$/i.test(path) || path.includes("/_layouts/")) return null;
  const encoded = path.split("/").map((s) => encodeURIComponent(s)).join("/");
  return { url: `https://${u.hostname}${encoded}`, folder: !/\.[A-Za-z0-9]{1,8}$/.test(path.split("/").pop() ?? "") };
}

/** Graph's id for a shared URL: "u!" + unpadded base64url of the URL. */
export function graphShareId(url: string): string {
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(url)));
  return "u!" + b64.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

// ---------- What is inside a SharePoint folder kept as one line ----------
// A machine's backup folders (plc, HMI, a drive's project) are each one line that opens in
// SharePoint. Their contents are read from SharePoint and kept as a list, so people can open the
// folder in the pop-up, go as deep as it goes and take one file (Aaron, 2026-12-02).

/** One file inside the folder: its path below the folder ("Project/Logic/main.acd") and its size. */
export type InnerFile = [path: string, size: number];
export const MAX_INNER_FILES = 20000;

/** A path below a folder: / between parts, nothing that climbs out. null when it can't be used. */
export function cleanInnerPath(value: unknown): string | null {
  if (typeof value !== "string" || !value || value.length > 1000) return null;
  const parts = value.split("/");
  // eslint-disable-next-line no-control-regex
  if (parts.length > 40 || parts.some((p) => !p || p === "." || p === ".." || p !== p.trim() || /[\u0000-\u001f\u007f\\]/.test(p))) return null;
  return parts.join("/");
}

/**
 * The address of a file or folder inside a SharePoint folder link, and for a file its direct
 * download address. Only for a folder given by its own address (a sharing link can't be extended).
 */
export function sharePointInner(folderUrl: string, path: string): { url: string; download: string } | null {
  const target = sharePointTarget(folderUrl);
  const inner = cleanInnerPath(path);
  if (!target?.folder || !inner) return null;
  const u = new URL(target.url);
  if (/^\/:[a-z]:\//i.test(u.pathname) || u.search) return null;
  const full = `${decodeURIComponent(u.pathname).replace(/\/+$/, "")}/${inner}`;
  const site = full.split("/").slice(0, 3).join("/");
  return {
    url: `https://${u.hostname}${full.split("/").map((s) => encodeURIComponent(s)).join("/")}`,
    download: `https://${u.hostname}${site}/_layouts/15/download.aspx?SourceUrl=${encodeURIComponent(full)}`,
  };
}

export interface TreeNode<F extends SoftwareFile> { name: string; path: string; folders: TreeNode<F>[]; files: F[]; count: number; size: number }

/** The pop-up's folders, as deep as they go: each folder holds its own folders and files, with the count and size of everything below it. */
export function folderTree<F extends SoftwareFile>(files: F[]): TreeNode<F> {
  const root: TreeNode<F> = { name: "", path: "", folders: [], files: [], count: 0, size: 0 };
  const at = new Map<string, TreeNode<F>>([["", root]]);
  for (const f of files) {
    let node = root;
    let path = "";
    for (const part of f.folder.split("/").filter(Boolean)) {
      path = path ? `${path}/${part}` : part;
      let next = at.get(path);
      if (!next) { next = { name: part, path, folders: [], files: [], count: 0, size: 0 }; at.set(path, next); node.folders.push(next); }
      node.count++; node.size += f.size;
      node = next;
    }
    node.count++; node.size += f.size;
    node.files.push(f);
  }
  for (const n of at.values()) { n.folders.sort((a, b) => a.name.localeCompare(b.name)); n.files.sort((a, b) => a.name.localeCompare(b.name)); }
  return root;
}

/** Every file below a folder of the tree. */
export function filesUnder<F extends SoftwareFile>(node: TreeNode<F>): F[] {
  return [...node.files, ...node.folders.flatMap((n) => filesUnder(n))];
}
