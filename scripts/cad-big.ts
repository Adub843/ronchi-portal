// The assemblies cad-library skipped for size: find them again, report their STEP and GLB sizes, and
// re-read them with coarser triangles until the GLB fits under the portal's 95 MB file limit.
//   node cad-big.mjs [--load] [--start=N] <file.stp> [...]
// --split reads an assembly one direct child at a time (each cut with the assembly around it, so it
// keeps its place) and joins them into one model: for files too big to read in one go.
// --skip=A,B leaves those numbers out; --only=A,B does only those.
// --start=N begins at mesh setting N (0 = the portal's normal setting), for files too slow to read at 0.
// Lists that already have 3D are never touched (same rule as cad-library). Results: C:\ronchi-cad\probe\big.tsv
import { readFileSync, appendFileSync } from "node:fs";
import { basename, join } from "node:path";
import { homedir } from "node:os";
import occtimportjs from "occt-import-js";
import * as THREE from "three";
import { cutStepOnly } from "./stepcut-only";
import { cutStep, indexStep } from "../web/catalog/stepsplit";
import { readStepTree, type StepNode } from "../web/catalog/steptree";
import { codeOf } from "../web/catalog/codes";
import { sendModel } from "./cad-send";
import { objectToGlbBytes, occtToObject, STEP_READ_OPTIONS, type OcctResult } from "../web/catalog/step-core";

class NodeFileReader {
  result: ArrayBuffer | string | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(b: Blob) { void b.arrayBuffer().then((r) => { this.result = r; this.onloadend?.(); }); }
  readAsDataURL(b: Blob) { void b.arrayBuffer().then((r) => { this.result = `data:${b.type};base64,${Buffer.from(r).toString("base64")}`; this.onloadend?.(); }); }
}
(globalThis as any).FileReader ??= NodeFileReader;

const PORTAL = "https://ronchi-portal.business-console.workers.dev";
const MAX = 95 * 1024 * 1024;
// Coarser and coarser triangles: 0 is the portal's normal setting.
const SETTINGS = [
  STEP_READ_OPTIONS,
  { ...STEP_READ_OPTIONS, linearDeflection: 0.002, angularDeflection: 0.6 },
  { ...STEP_READ_OPTIONS, linearDeflection: 0.005, angularDeflection: 0.8 },
  { ...STEP_READ_OPTIONS, linearDeflection: 0.012, angularDeflection: 1.0 },
  { ...STEP_READ_OPTIONS, linearDeflection: 0.02, angularDeflection: 1.2 },
];
const args = process.argv.slice(2);
const load = args.includes("--load");
const split = args.includes("--split");
const skip = new Set((args.find((a) => a.startsWith("--skip="))?.slice(7) ?? "").split(",").filter(Boolean));
const only = new Set((args.find((a) => a.startsWith("--only="))?.slice(7) ?? "").split(",").filter(Boolean));
// --redo=ID,ID: these sheets are loaded again even though they have 3D (to correct a load made today).
const redo = new Set((args.find((a) => a.startsWith("--redo="))?.slice(7) ?? "").split(",").filter(Boolean));
const start = Number(args.find((a) => a.startsWith("--start="))?.slice(8) ?? 0);
const files = args.filter((a) => !a.startsWith("--"));
const auth = { authorization: `Bearer ${readFileSync(join(homedir(), ".ronchi", "catalog-loader-key"), "utf8").trim()}` };
const LOG = "C:\\ronchi-cad\\probe\\big.tsv";
const MB = (n: number) => (n / 1048576).toFixed(1);

interface Sheet { id: string; code: string | null; title: string; has_model: boolean }
interface Machine { serial: string; sheets: Sheet[] }
const machines = ((await (await fetch(`${PORTAL}/api/catalog-loader/machines`, { headers: auth })).json()) as { machines: Machine[] }).machines;
const want = new Map<string, { serial: string; sheet: Sheet }[]>();
for (const m of machines) for (const s of m.sheets) if (s.code && (!s.has_model || redo.has(s.id))) {
  const c = s.code.toUpperCase();
  if (!want.has(c)) want.set(c, []);
  want.get(c)!.push({ serial: m.serial, sheet: s });
}

const occt = await occtimportjs();
let index: ReturnType<typeof indexStep> | null = null;
const count = (res: OcctResult) => (res.success ? res.meshes.reduce((n, m) => n + m.index.array.length / 3, 0) : 0);
function readOne(piece: Uint8Array, i: number): { root: THREE.Object3D | null; tris: number } {
  const res = occt.ReadStepFile(piece, SETTINGS[i]) as OcctResult;
  const tris = count(res);
  return { root: tris ? (occtToObject(res, piece).root as THREE.Object3D) : null, tris };
}
// One direct child at a time, each with the assembly around it, then joined under the first one's top node.
function readSplit(node: StepNode, i: number): { root: THREE.Object3D | null; tris: number } {
  const defs = [...new Set(node.children.map((c) => c.def).filter((d): d is string => !!d))];
  let base: THREE.Object3D | null = null, tris = 0, missing = 0;
  for (const d of defs) {
    const piece = node.def && index ? cutStepOnly(index, node.def, d) : null;
    if (!piece) { missing++; continue; }
    const res = occt.ReadStepFile(piece, SETTINGS[i]) as OcctResult;
    const n = count(res);
    if (!n) { missing++; continue; }
    tris += n;
    const root = occtToObject(res, piece).root as THREE.Object3D;
    if (!base) base = root;
    else for (const c of [...root.children]) base.add(c);
  }
  console.log(`    split: ${defs.length} children read, ${missing} empty`);
  return { root: base, tris };
}
for (const file of files) {
  const raw = new Uint8Array(readFileSync(file));
  const tree = readStepTree(raw);
  const fileCode = basename(file).match(/(?:^|_)([A-Z]{2}\d{6})(?=_|\.)/i)?.[1]?.toUpperCase();
  const hits = new Map<string, StepNode | "whole">();
  if (fileCode && want.has(fileCode)) hits.set(fileCode, "whole");
  if (tree) {
    let level: StepNode[] = [tree];
    while (level.length) {
      const next: StepNode[] = [];
      for (const n of level) {
        const c = codeOf(n.name, {});
        if (c && want.has(c) && !hits.has(c)) hits.set(c, n);
        next.push(...n.children);
      }
      level = next;
    }
  }
  console.log(`${basename(file)}: ${hits.size} numbers still without 3D`);
  index = tree ? indexStep(raw) : null;
  for (const [code, node] of hits) {
    if (skip.has(code) || (only.size && !only.has(code))) continue;
    const targets = want.get(code)!;
    const piece = node === "whole" ? raw : node.def && index ? cutStep(index, node.def) : null;
    const name = node === "whole" ? "whole file" : node.name;
    if (!piece) { console.log(`  ${code} (${name}): could not cut`); continue; }
    const sizes: string[] = [];
    let glb: ArrayBuffer | null = null, used = -1;
    for (let i = start; i < SETTINGS.length; i++) {
      const t0 = Date.now();
      try {
        const read = split ? readSplit(node === "whole" ? tree! : node, i) : readOne(piece, i);
        const { root, tris } = read;
        if (!root || !tris) { sizes.push(`s${i}: no shapes`); break; }
        const g = await objectToGlbBytes(root);
        sizes.push(`s${i}: ${MB(g.byteLength)} MB, ${tris} triangles, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
        if (g.byteLength <= MAX) { glb = g; used = i; break; }
      } catch (e) { sizes.push(`s${i}: ${(e as Error).message}`); break; }
    }
    console.log(`  ${code} (${name}) STEP piece ${MB(piece.byteLength)} MB, ${targets.length} lists: ${sizes.join("; ")}`);
    const landed: string[] = [];
    if (glb && load) {
      for (const { serial, sheet } of targets) {
        const r = await sendModel(PORTAL, auth, sheet.id, glb);
        if (r.ok) landed.push(`${serial}:${sheet.id}`);
        else console.log(`  ${serial} ${code}: failed ${r.error}`);
      }
    }
    appendFileSync(LOG, [new Date().toISOString(), basename(file), code, name, piece.byteLength, sizes.join("; "), glb ? `fits at s${used}, ${glb.byteLength}` : "does not fit", load ? landed.join(" ") : "dry", targets.map((t) => `${t.serial}:${t.sheet.id}`).join(" ")].join("\t") + "\n");
  }
}
console.log("done");
