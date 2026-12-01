// Which machines belong to a customer, going by the customer name kept with each machine.
// Those names came from the SharePoint machine folders ("4212MB Unilever USA"), so a company
// added under Customers gets its machines from the SharePoint records (Aaron, 2026-12-01).

// Words that say nothing about who the customer is.
const NOISE = new Set(["inc", "llc", "ltd", "corp", "corporation", "co", "company", "companies", "usa", "us", "america", "american", "north", "the", "of", "and", "group", "international", "intl", "sa", "spa", "srl", "de", "cv", "lp", "plc", "gmbh"]);

/** The words of a customer name that identify it: lower case, no accents, no punctuation, no "Inc". */
export function nameWords(name: string | null | undefined): string[] {
  const words = (name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\b([a-z0-9])\s*&\s*([a-z0-9])\b/g, "$1$2").replace(/&/g, " and ").replace(/['’.]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
  return [...new Set(words.filter((w) => !NOISE.has(w)))];
}

// Placeholders typed where a machine's customer isn't known. They are nobody's machines.
const NOBODY = new Set(["unknown", "supplier", "upgrade", "none", "tbd", "na"]);

/**
 * True when two names are the same customer: every identifying word of the shorter name is a whole
 * word of the longer one ("Unilever" and "Unilever USA Raeford"). One word of 2 letters or more
 * must match ("P&G" reads as "pg"), so single letters never match by accident.
 */
export function sameCustomer(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = nameWords(a), y = nameWords(b);
  if (!x.length || !y.length) return false;
  if (x.every((w) => NOBODY.has(w)) || y.every((w) => NOBODY.has(w))) return false;
  const [few, many] = x.length <= y.length ? [x, new Set(y)] : [y, new Set(x)];
  return few.every((w) => many.has(w)) && few.some((w) => w.length >= 2);
}
