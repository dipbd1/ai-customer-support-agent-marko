import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** The client's mock fails at random. This one fails on request, with the same answers. */
export type Behaviour = "ok" | "429" | "500" | "late" | "lost_before_arrival";

export async function startFakePayments() {
  let done: { tenant: string; order_id: string; amount_bdt: number; refund_id: string }[] = [];
  let keys = new Map<string, (typeof done)[number]>();
  const next: Behaviour[] = [];
  const seenKeys: string[] = [];

  const server = createServer(async (req, res) => {
    const send = (code: number, body: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    const url = new URL(req.url!, "http://x");
    if (req.method === "GET") {
      return send(200, { refunds: done.filter((r) => r.tenant === url.searchParams.get("tenant") && r.order_id === url.searchParams.get("order_id")) });
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const key = String(req.headers["idempotency-key"]);
    seenKeys.push(key);
    const how = next.shift() ?? "ok";
    if (how === "429") return send(429, { error: "slow down" });
    if (how === "500") return send(500, { error: "failed, nothing refunded" });
    if (how === "lost_before_arrival") return; // Never processed, never answered.
    const body = JSON.parse(raw);
    const old = keys.get(key);
    if (old && old.amount_bdt !== body.amount_bdt) return send(409, { error: "key reused with different body" });
    const record = old ?? { ...body, refund_id: randomUUID() };
    if (!old) { done.push(record); keys.set(key, record); }
    if (how === "late") return; // The money moved, but the answer never comes.
    send(200, record);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    next, seenKeys,
    paid: () => done,
    /** What a restart of the real mock does. */
    forgetEverything: () => { done = []; keys = new Map(); },
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}
