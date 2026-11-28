// One direct child of an assembly cut out WITH the assembly around it, so the child keeps its
// place in the assembly's frame. Pieces cut this way for every child, read one at a time and put
// back together, give the whole assembly when it is too big to read in one go.
// A copy of cutStep (web/catalog/stepsplit.ts) that keeps only one of the top assembly's uses.
import { kindOf, refsOf, type StepIndex } from "../web/catalog/stepsplit";

export function cutStepOnly(index: StepIndex, def: string, child: string): Uint8Array | null {
  const { entities, back } = index;
  if (kindOf(entities.get(def)) !== "PRODUCT_DEFINITION") return null;
  const keep = new Set<string>();
  const todo: string[] = [];
  const close = (id: string) => {
    todo.push(id);
    while (todo.length) {
      const x = todo.pop()!;
      if (keep.has(x)) continue;
      const body = entities.get(x);
      if (body === undefined) continue;
      keep.add(x);
      for (const r of refsOf(body)) if (!keep.has(r)) todo.push(r);
    }
  };
  // Which backward links to follow from a kept entity of this kind.
  const follow = (id: string, kind: string, from: string): boolean => {
    const k = kindOf(entities.get(from));
    if (k === "PRODUCT_DEFINITION") {
      if (kind === "PRODUCT_DEFINITION_SHAPE") return true;
      // Only the uses inside this definition, never the ones that put it inside something else.
      if (kind === "NEXT_ASSEMBLY_USAGE_OCCURRENCE") { const r = refsOf(entities.get(id)!); return r[0] === from && (from !== def || r[1] === child); }
      return false;
    }
    if (k === "NEXT_ASSEMBLY_USAGE_OCCURRENCE") return kind === "PRODUCT_DEFINITION_SHAPE";
    if (k === "PRODUCT_DEFINITION_SHAPE") return kind === "SHAPE_DEFINITION_REPRESENTATION" || kind === "CONTEXT_DEPENDENT_SHAPE_REPRESENTATION";
    if (/REPRESENTATION$/.test(k)) return kind === "SHAPE_REPRESENTATION_RELATIONSHIP";
    return false;
  };
  close(def);
  // Every kept entity is checked once for backward links, including those kept along the way.
  const checked = new Set<string>();
  for (let again = true; again; ) {
    again = false;
    for (const from of keep) {
      if (checked.has(from)) continue;
      checked.add(from);
      for (const id of back.get(from) ?? []) {
        if (!keep.has(id) && follow(id, kindOf(entities.get(id)), from)) { close(id); again = true; }
      }
    }
  }
  // Colours: the styles on kept shapes, gathered under one presentation of their own (the file's
  // own presentation lists the styles of the whole machine).
  const styles: string[] = [];
  for (const from of [...keep]) {
    for (const id of back.get(from) ?? []) {
      const k = kindOf(entities.get(id));
      if ((k === "STYLED_ITEM" || k === "OVER_RIDING_STYLED_ITEM") && !keep.has(id)) { close(id); styles.push(id); }
    }
  }
  const ctx = index.presentationContexts[0];
  if (styles.length && ctx) close(ctx);
  const lines = [...keep].sort((a, b) => Number(a) - Number(b)).map((i) => `#${i}=${entities.get(i)};`);
  if (styles.length && ctx) {
    lines.push(`#${maxId(index) + 1}=MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${styles.map((s) => `#${s}`).join(",")}),#${ctx});`);
  }
  const text = `${index.header}DATA;\n${lines.join("\n")}\nENDSEC;\nEND-ISO-10303-21;\n`;
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}


function maxId(index: StepIndex): number {
  let m = 0;
  for (const k of index.entities.keys()) if (Number(k) > m) m = Number(k);
  return m;
}
