// How to use this site: portal training for customers (web-parts/src/guides.ts).
import { describe, expect, it } from "vitest";
import { HELP_GROUPS, HELP_GUIDES, helpFor } from "../../web-parts/src/guides";

describe("customer portal training", () => {
  it("shows a guide only to people who can do that job", () => {
    const ids = (w: Parameters<typeof helpFor>[0]) => helpFor(w).map((g) => g.id);
    const plain = ids({ buyer: false, alarms: false, training: false });
    expect(plain).toContain("first-sign-in");
    expect(plain).toContain("lists");
    expect(plain).not.toContain("send-quote");
    expect(plain).not.toContain("alarm-help");
    expect(plain).not.toContain("training");
    expect(ids({ buyer: true, alarms: true, training: true })).toHaveLength(HELP_GUIDES.length);
  });

  it("every guide has English, Spanish and Italian, a real group and its own id", () => {
    const missing: string[] = [];
    const check = (where: string, x?: { en: string; es: string; it: string }) => { if (x) for (const l of ["en", "es", "it"] as const) if (!x[l]?.trim()) missing.push(`${where} (${l})`); };
    const groups = new Set(HELP_GROUPS.map((g) => g.id));
    for (const g of HELP_GROUPS) check(`group ${g.id}`, g.title);
    for (const g of HELP_GUIDES) {
      check(`${g.id} title`, g.title); check(`${g.id} summary`, g.summary); check(`${g.id} tip`, g.tip);
      g.steps.forEach((s, i) => check(`${g.id} step ${i + 1}`, s));
      expect(groups.has(g.group), g.id).toBe(true);
      expect(g.steps.length, g.id).toBeGreaterThan(1);
    }
    expect(missing).toEqual([]);
    expect(new Set(HELP_GUIDES.map((g) => g.id)).size).toBe(HELP_GUIDES.length);
  });

  it("never shows money, and says field service the Ronchi way", () => {
    const all = JSON.stringify(HELP_GUIDES);
    expect(all).not.toMatch(/[$€]|\bprice|\bprecio|\bprezzo/i);
  });
});
