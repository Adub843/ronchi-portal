# Ronchi Connect: the relay

Two computers in a session link directly when their networks allow it. Many company networks
don't. Then the session goes through Cloudflare's relay (Realtime TURN), still encrypted end to end.
It uses ports 443 and 80 as well, so strict plant networks usually let it through.

- **Code:** `src/portal/connect/relay.ts`, used by `consent` in `src/portal/connect/hub.ts`.
- **Secrets on the portal Worker:** `TURN_KEY_ID` and `TURN_KEY_API_TOKEN`, from one TURN key named
  `ronchi-connect` (Cloudflare dashboard, Realtime, TURN). Without them only direct links are tried.
- **Cost (checked 2026-12-28):** the first 1,000 GB a month is free, then $0.05 per GB.
- **To turn it off:** delete the TURN key, or remove the two secrets.
