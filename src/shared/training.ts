// Training from the machine manuals: the parts both sides of the wall share. The staff portal and
// the customer site each read their own database and hand the rows to these functions, so a course
// and its check are built the same way for staff and for a customer's own machines.

export type Track = "operator" | "maintenance";
// Aaron, 2026-11-30: "the machine operator training should only contain the basics like operating
// the machine, changing the format" and "we need to have the rest in technician training". The
// technician course is the track "maintenance" in the data.
export const MODULES: Record<Track, { key: string; title: string; areas: string[] }[]> = {
  operator: [
    { key: "use", title: "Operating the machine", areas: ["Use"] },
    { key: "format", title: "Format change", areas: ["Format change"] },
  ],
  maintenance: [
    { key: "safety", title: "Safety devices", areas: ["Safety"] },
    { key: "cleaning", title: "Cleaning", areas: ["Cleaning"] },
    { key: "maintenance", title: "Maintenance and part replacement", areas: ["Maintenance"] },
    { key: "installation", title: "Installation", areas: ["Installation"] },
    { key: "decommissioning", title: "Decommissioning", areas: ["Decommissioning"] },
  ],
};
/** Only the technician course ends with a check about the machine's alarms. */
export const hasCheck = (track: Track) => track === "maintenance";
export const CHECK_SIZE = 8;
export const PASS = 0.8;

/**
 * What stays with Ronchi until someone approves the entry: live electrical work, passwords and
 * parameter changes (Aaron's plan, approved 2026-11-30). Returns the words that held it, or null.
 */
const RONCHI_ONLY = /\b(passwords?|parameters?|electrical panel|electric panel|switch panel|control cabinet|wiring diagram|live (?:electrical|parts|panels|voltage)|under voltage|energi[sz]ed|inverters?|servo ?drives?|drive settings?|plc|firmware|jumpers?|bypass(?:ed|ing)?|bridg(?:e|ed|ing) the|override)\b/i;
export function ronchiOnlyReason(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    const m = t ? RONCHI_ONLY.exec(t) : null;
    if (m) return m[0].toLowerCase();
  }
  return null;
}
/** Areas of the manual that customers get: operator and maintenance material. */
export const CUSTOMER_AREAS = ["Safety", "Use", "Format change", "Cleaning", "Maintenance"];

/** Two answers that share most of their words. */
function alike(a: string, b: string): boolean {
  const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2));
  const x = words(a), y = words(b);
  let same = 0;
  for (const w of x) if (y.has(w)) same++;
  return same / Math.max(1, Math.min(x.size, y.size)) > 0.5;
}

/** A small repeatable shuffle, so the same attempt always gets the same questions. */
function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle<T>(list: T[], rand: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}

export interface Question { prompt: string; code: number; text: string; kind: "cause" | "reaction"; options: string[]; answer: number }
export interface AlarmHelpRow { code: number; text: string; id: string; consequence: string | null; causes: string | null; procedure: string | null }

/** The check for one person's attempt: questions about this machine's alarms, answers from its alarm help. */
export function buildCheck(rows: AlarmHelpRow[], track: Track, seed: string): Question[] {
  const first = (s: string | null) => (s ?? "").split("\n").map((x) => x.trim()).filter(Boolean)[0] ?? "";
  const notes = new Map<string, { code: number; text: string; cause: string; reaction: string }>();
  if (!hasCheck(track)) return [];
  for (const r of rows) {
    if (notes.has(r.id)) continue;
    notes.set(r.id, { code: r.code, text: r.text, cause: first(r.causes), reaction: (r.consequence ?? "").trim() });
  }
  const rand = rng(seed);
  const out: Question[] = [];
  for (const kind of ["cause", "reaction"] as const) {
    const pool = [...notes.values()].filter((n) => n[kind].length > 3 && n[kind].length < 220);
    const distinct = [...new Set(pool.map((n) => n[kind]))];
    if (distinct.length < 4) continue;
    for (const n of shuffle(pool, rand).slice(0, CHECK_SIZE / 2)) {
      // A wrong option must not read like the right one, or the question is unfair.
      const wrong = shuffle(distinct.filter((x) => x !== n[kind] && !alike(x, n[kind])), rand).slice(0, 3);
      if (wrong.length < 3) continue;
      const options = shuffle([n[kind], ...wrong], rand);
      out.push({ kind, code: n.code, text: n.text, prompt: kind === "cause" ? "Which of these is a possible cause the manual gives?" : "What does the machine do when this alarm comes up?", options, answer: options.indexOf(n[kind]) });
    }
  }
  return shuffle(out, rand);
}

export interface LessonRow { id: string; title: string; area: string; skills: string | null; page_from: number; page_to: number; done_at: string | null }
/** A course's modules, from the machine's how-tos in the manual's order. */
export function courseModules(rows: LessonRow[], track: Track) {
  return MODULES[track]
    .map((m) => ({
      key: m.key, title: m.title,
      lessons: rows.filter((r) => m.areas.includes(r.area)).map((r) => ({ id: r.id, title: r.title, skills: r.skills, pages: r.page_to - r.page_from + 1, doneAt: r.done_at })),
    }))
    .filter((m) => m.lessons.length);
}
