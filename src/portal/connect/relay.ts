// How the two computers in a Ronchi Connect session find each other.
//
//   STUN  tells each computer its own public address, so they can link directly. Always used.
//   TURN  Cloudflare's relay, for company networks that block a direct link. The session stays
//         encrypted end to end; the relay only passes it along.
//
// The relay is on when both secrets are set (docs/CONNECT-RELAY.md). Its pass is made when the
// customer presses Allow, so a computer that only waits with a code never gets one.
import type { Env } from "../env";

export type IceServer = { urls: string[]; username?: string; credential?: string };
export const STUN: IceServer[] = [{ urls: ["stun:stun.cloudflare.com:3478"] }];
const PASS_SECONDS = 12 * 60 * 60;
const WAIT_MS = 4000;

/** Addresses for one session. Without the relay, or if it doesn't answer, a direct link is still tried. */
export async function sessionIce(env: Pick<Env, "TURN_KEY_ID" | "TURN_KEY_API_TOKEN">): Promise<IceServer[]> {
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return STUN;
  try {
    const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ ttl: PASS_SECONDS }),
      signal: AbortSignal.timeout(WAIT_MS),
    });
    if (!res.ok) throw new Error(`the relay answered ${res.status}`);
    const { iceServers } = (await res.json()) as { iceServers?: IceServer[] };
    if (!Array.isArray(iceServers) || !iceServers.length) throw new Error("the relay sent no addresses");
    return iceServers;
  } catch (err) {
    console.error("Ronchi Connect relay pass failed; trying a direct link only", err);
    return STUN;
  }
}
