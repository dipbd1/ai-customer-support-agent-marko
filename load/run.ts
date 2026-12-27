import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { cleanOrders } from "../src/core/clean-orders.ts";
import { BRANDS, readOrderRows } from "../src/db/load.ts";

/**
 * Load and crash test against the running Docker Compose stack, with the
 * client's real payment mock. Resets the demo data first.
 *
 *   npm run loadtest -- --yes [--report]
 *
 * The truth is read from the two places that cannot flatter us: Postgres, and
 * the payment mock's own list of refunds.
 */
if (!process.argv.includes("--yes")) {
  console.error("This deletes the messages and refunds of the running stack. Run it again with --yes.");
  process.exit(1);
}
try { process.loadEnvFile(".env"); } catch { /* the variables may already be set */ }
const BASE = process.env.BASE_URL ?? `http://localhost:${process.env.PORT ?? 8080}`;
const PASSWORD = process.env.STAFF_PASSWORD!;
/** The same setting as the service, "aurora:key1,bytekart:key2,...". Empty when the webhook is open. */
const KEYS = new Map((process.env.WEBHOOK_KEYS ?? "").split(",").filter(Boolean).map((pair) => pair.split(":").map((x) => x.trim()) as [string, string]));

const docker = (...args: string[]) => execFileSync("docker", ["compose", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const query = <T>(sql: string): T[] =>
  JSON.parse(docker("exec", "-T", "db", "psql", "-U", "postgres", "-d", "support_agent", "-Atc", `select coalesce(json_agg(q), '[]') from (${sql}) q`));
const providerRefunds = (): { tenant: string; order_id: string; amount_bdt: number }[] =>
  JSON.parse(docker("exec", "-T", "payments", "python3", "-c",
    "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:9000/refunds').read().decode())")).refunds;

async function call(path: string, body?: unknown, cookie = "") {
  const started = performance.now();
  try {
    const r = await fetch(BASE + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", cookie, "x-webhook-key": KEYS.get((body as { tenant?: string })?.tenant ?? "") ?? "" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() as any, ms: performance.now() - started, cookie: r.headers.getSetCookie()[0]?.split(";")[0] ?? "" };
  } catch {
    return { status: 0, body: {} as any, ms: performance.now() - started, cookie: "" };
  }
}
async function until(what: string, seconds: number, done: () => boolean | Promise<boolean>) {
  const started = Date.now();
  while (!(await done())) {
    if (Date.now() - started > seconds * 1000) throw new Error(`gave up waiting: ${what}`);
    await sleep(500);
  }
  return (Date.now() - started) / 1000;
}
const healthy = async () => (await call("/healthz")).status === 200;

const checks: { name: string; ok: boolean; seen: string }[] = [];
const check = (name: string, ok: boolean, seen: string) => {
  checks.push({ name, ok, seen });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${seen}`);
};

// ---- Messages: one per customer and brand, so all of them can run at once ----
interface Event { event_id: string; tenant: string; from: string; seq: number; sent_at: string; text: string }
const { orders } = cleanOrders(readOrderRows(), BRANDS.map((b) => b.id));
const run = Date.now().toString(36);
const seen = new Set<string>();
const refundEvents: Event[] = [];
const otherEvents: Event[] = [];
for (const o of orders) {
  const customer = `${o.brand}/${o.phone}`;
  if (seen.has(customer) || o.dataIssues.length) continue;
  const prepaid = o.payment !== "COD";
  const cancels = o.brand === "bytekart" && prepaid && (o.status === "placed" || o.status === "packed");
  const returns = o.status === "delivered";
  const text = cancels ? `cancel ${o.orderId}` : returns ? `${o.orderId} arrived damaged, refund please` : `where is ${o.orderId}?`;
  seen.add(customer);
  (cancels || returns ? refundEvents : otherEvents).push({
    event_id: `load-${run}-${seen.size}`, tenant: o.brand, from: o.phone, seq: 1, sent_at: "2026-12-21T10:00:00+06:00", text,
  });
}
const first = [...refundEvents.slice(0, 25), ...otherEvents.slice(0, 10)];
const fifty = [...first, ...first.slice(0, 15)]; // 35 different events and 15 repeats
const lastRefunds = refundEvents.slice(25);
const second = [...lastRefunds, ...otherEvents.slice(10, 10 + 30 - lastRefunds.length)];

docker("run", "--rm", "-T", "setup", "node", "src/db/reset.ts", "--yes");
const paidBefore = providerRefunds().length;
if (paidBefore) console.log(`The payment mock already holds ${paidBefore} refunds from earlier runs. The same keys are reused, so nothing is paid again.`);

// ---- 1. Fifty messages at once ----
const burstStarted = performance.now();
const burst = await Promise.all(fifty.map((e) => call("/webhook", e)));
const burstMs = performance.now() - burstStarted;
const times = burst.map((r) => r.ms).sort((a, b) => a - b);
const at = (p: number) => times[Math.min(times.length - 1, Math.floor(times.length * p))]!;
check("50 messages at once are all answered", burst.every((r) => r.status === 200), `${burst.filter((r) => r.status === 200).length} of 50 answered, all within ${(burstMs / 1000).toFixed(1)} s`);
check("A repeat gets the same reply as the first copy", first.slice(0, 15).every((_, i) => burst[i]!.body.reply === burst[35 + i]!.body.reply), "15 of 15 repeats compared");
const saved = query<{ n: number }>("select count(*)::int as n from messages")[0]!.n;
check("Each different event is saved once", saved === 35, `${saved} messages saved for 35 different events`);

// ---- 2. Two approvers click at once on every waiting refund ----
const approvers = await Promise.all(["nadia", "rafiq"].map(async (username) => (await call("/api/login", { username, password: PASSWORD })).cookie));
if (approvers.some((c) => !c)) throw new Error("approver login failed: check STAFF_PASSWORD");
const waiting = query<{ id: string }>("select id from refunds where state = 'pending_approval'");
const clicks = await Promise.all(waiting.map(({ id }) => Promise.all(approvers.map((c) => call(`/api/refunds/${id}/approve`, { photo_seen: true }, c)))));
const oneWinner = clicks.filter((pair) => pair.map((r) => r.status).sort().join() === "200,409").length;
check("Two approvers click at once: one wins, the other is told who", oneWinner === waiting.length, `${oneWinner} of ${waiting.length} refunds had exactly one winner`);

// ---- 3. Kill the worker while refunds are being sent ----
await until("refunds in flight", 20, () => query<{ n: number }>("select count(*)::int as n from refunds where state = 'sending'")[0]!.n >= 3);
docker("kill", "worker");
const inFlight = query<{ n: number }>("select count(*)::int as n from refunds where state = 'sending'")[0]!.n;
console.log(`     worker killed with ${inFlight} refunds in flight`);

// ---- 4. Kill the API in the middle of more messages ----
const cut = Promise.all(second.map((e) => call("/webhook", e)));
await sleep(400);
docker("kill", "api");
const cutAnswers = await cut;
docker("up", "-d", "--no-deps", "--no-build", "api", "worker");
await until("the API to come back", 60, healthy);
// A real channel delivers again when it got no answer.
const again = await Promise.all(second.map((e) => call("/webhook", e)));
check(`API killed during ${second.length} messages: each is answered after redelivery`, again.every((r) => r.status === 200),
  `${cutAnswers.filter((r) => r.status === 0).length} connections were cut, ${again.filter((r) => r.status === 200).length} of ${second.length} answered on redelivery, the slowest after ${(Math.max(...again.map((r) => r.ms)) / 1000).toFixed(0)} s`);
const more = query<{ id: string }>("select id from refunds where state = 'pending_approval'");
await Promise.all(more.map(({ id }) => call(`/api/refunds/${id}/approve`, { photo_seen: true }, approvers[0])));

// ---- 5. Everything must finish ----
const settleSeconds = await until("all refunds to finish", 240, () =>
  query<{ n: number }>("select count(*)::int as n from refunds where state not in ('succeeded', 'rejected', 'needs_attention')")[0]!.n === 0);
const refunds = query<{ brand: string; order_id: string; amount_bdt: number; state: string; attempts: number }>("select brand, order_id, amount_bdt, state, attempts from refunds");
const paid = providerRefunds();
const key = (r: { tenant: string; order_id: string }) => `${r.tenant}/${r.order_id}`;
const perOrder = new Map<string, number>();
for (const p of paid) perOrder.set(key(p), (perOrder.get(key(p)) ?? 0) + 1);

check("The worker finished what the killed one had started", refunds.every((r) => r.state === "succeeded" || r.state === "needs_attention"),
  `${refunds.filter((r) => r.state === "succeeded").length} of ${refunds.length} refunds paid, ${refunds.filter((r) => r.state === "needs_attention").length} reported to a person`);
check("The provider paid no order twice", [...perOrder.values()].every((n) => n === 1), `${paid.length} payments for ${perOrder.size} different orders`);
const succeeded = refunds.filter((r) => r.state === "succeeded");
check("Our records match the provider's", succeeded.every((r) => paid.some((p) => p.tenant === r.brand && p.order_id === r.order_id && p.amount_bdt === r.amount_bdt)) &&
  (paidBefore > 0 || paid.length === succeeded.length), `${succeeded.length} refunds compared by order and amount`);
const [left] = query<{ messages: number; jobless: number }>(`select
  (select count(*)::int from messages where status = 'received') as messages,
  (select count(*)::int from refunds r where not exists (select 1 from decisions d where d.refund_id = r.id and d.code = 'payment_succeeded') and state = 'succeeded') as jobless`);
check("Nothing is left unanswered or without an audit record", left!.messages === 0 && left!.jobless === 0, `${left!.messages} unanswered messages, ${left!.jobless} payments without a record`);

const [retry] = query<{ events: Record<string, number> }>(`select json_object_agg(e, n) as events from (
  select coalesce(result->>'error', result->>'note') as e, count(*)::int as n from decisions where code like 'payment_%' group by 1) x`);
const ok = checks.every((c) => c.ok);
console.log(ok ? "\nAll checks passed." : "\nSOME CHECKS FAILED.");

if (process.argv.includes("--report")) {
  const attempts = refunds.map((r) => r.attempts);
  const { body: health } = await call("/healthz");
  const standIn = docker("ps", "--services").includes("model-stand-in");
  writeFileSync("reports/load-test.md", `# Load test report

Generated by \`npm run loadtest -- --yes --report\` on ${new Date().toISOString().slice(0, 10)}. Do not edit by hand.

The test ran against the full Docker Compose stack: API, worker, Postgres and the client's unchanged payment mock. ${standIn
    ? "**A stand-in answered in place of the language model after a fixed 0.7 seconds**, so the reply times below depend on that figure and are not a real model's."
    : `The model was \`${health.models?.[0]?.model}\`.`}

| Check | Result | What was seen |
| --- | --- | --- |
${checks.map((c) => `| ${c.name} | ${c.ok ? "pass" : "**fail**"} | ${c.seen} |`).join("\n")}

## Speed of the 50 messages

| Middle | 95th percentile | Slowest | All 50 done |
| --- | --- | --- | --- |
| ${(at(0.5) / 1000).toFixed(1)} s | ${(at(0.95) / 1000).toFixed(1)} s | ${(times.at(-1)! / 1000).toFixed(1)} s | ${(burstMs / 1000).toFixed(1)} s |

## What happened to the refunds

- ${refunds.length} refunds were created, and ${inFlight} were in flight when the worker was killed.
- The mock failed as it always does. Payment results recorded: ${Object.entries(retry!.events).sort((a, b) => b[1] - a[1]).map(([e, n]) => `${e} (${n})`).join(", ")}.
- The most attempts one refund needed was ${Math.max(...attempts)}, always with the same idempotency key.
- The last refund finished ${settleSeconds.toFixed(0)} seconds after the restart. Most of that is waiting for the killed worker's leases to run out (60 seconds), which is deliberate: until then, that worker might still be alive.
- The mock was not restarted. It keeps its records in memory only, so a restart would lose them. [refunds.test.ts](../tests/refunds.test.ts) covers that case.

## How it was done

1. 50 messages at the same moment: 35 different customers, 15 repeats of the same events.
2. Two logged-in approvers click "Approve" at the same moment on all ${waiting.length} waiting refunds.
3. \`docker compose kill worker\` while refunds are being sent.
4. \`docker compose kill api\` during ${second.length} more messages, then start both again and deliver the messages again.
5. Wait until every refund has finished, then compare Postgres with the mock's own list.
`);
}
process.exit(ok ? 0 : 1);
