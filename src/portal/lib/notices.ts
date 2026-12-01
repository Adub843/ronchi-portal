// Notices: one short line for one person when something of theirs changes (see migration 0043).
// Never for the person who made the change, and never with money in it.
import { randomId } from "../../shared/crypto";
import { now } from "./db";

export type NoticeKind = "job_assigned" | "order_status" | "quote_request";

export async function notify(db: D1Database, userIds: (string | null | undefined)[], n: { kind: NoticeKind; detail: Record<string, string | number | null>; link: string; by?: string }): Promise<void> {
  const to = [...new Set(userIds.filter((x): x is string => !!x && x !== n.by))];
  if (!to.length) return;
  const at = now();
  try {
    await db.batch(to.map((id) => db.prepare("INSERT INTO notices (id, user_id, at, kind, detail, link) VALUES (?,?,?,?,?,?)").bind(randomId(), id, at, n.kind, JSON.stringify(n.detail), n.link)));
  } catch {
    /* a notice must never stop the change that caused it */
  }
}

/** Tell the person who made a parts order that it moved a step (unless they moved it themselves). */
export async function noticeOrderStatus(db: D1Database, orderId: string, status: string, by: string): Promise<void> {
  try {
    const o = await db.prepare("SELECT seq, customer, created_by FROM parts_orders WHERE id = ?").bind(orderId).first<{ seq: number; customer: string; created_by: string | null }>();
    if (o) await notify(db, [o.created_by], { kind: "order_status", detail: { number: `P-${o.seq}`, customer: o.customer, status }, link: `/parts-orders/${orderId}`, by });
  } catch {
    /* as above */
  }
}
