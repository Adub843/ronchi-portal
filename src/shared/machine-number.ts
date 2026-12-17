// Machine numbers as Ronchi America writes them: 3069MB (Ronchi Italy: digits then the machine
// type letters; older machines like 3426 or 882MZ have no letters or only three digits) or
// RA1018 / RA1042F (built by Ronchi America).
export const MACHINE_NUMBER = /^(?:[1-9]\d{2,3}[A-Z]{0,3}|RA\d{4}[A-Z]{0,3})$/i;


// Aaron, 2026-12-17: machine lists show the highest machine number first. SQL for an ORDER BY
// on a machine number column: machines built by Ronchi America (RA1042) first, then Ronchi
// Italy's (4065MB), each by the number inside, highest first. Type letters do not count.
export function highestMachineFirst(column: string): string {
  return `(upper(${column}) LIKE 'RA%') DESC, CAST(ltrim(upper(${column}), 'RA') AS INTEGER) DESC, ${column} DESC`;
}

// The same order for lists sorted in the page.
export function byHighestMachine(a: string, b: string): number {
  const key = (s: string) => { const u = s.toUpperCase(); return [u.startsWith("RA") ? 1 : 0, parseInt(u.replace(/^[RA]+/, ""), 10) || 0] as const; };
  const [ra, na] = key(a), [rb, nb] = key(b);
  return rb - ra || nb - na || b.localeCompare(a);
}
