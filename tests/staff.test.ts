import { afterEach, beforeEach, expect, test } from "vitest";
import { intent, reading } from "../eval/model-stub.ts";
import * as t from "../src/db/schema.ts";
import { startService, type Service } from "./service.ts";

let s: Service;
beforeEach(async () => { s = await startService(); });
afterEach(() => s.close());

async function pendingRefund() {
  s.model.teach("chhera", reading("banglish", intent("refund", { item: "Jamdani saree", refund_reason: "damaged" })));
  await s.send("aurora", "01711000001", 1, "chhera");
  return (await s.db.select().from(t.refunds))[0]!;
}

test("two approvers click together: one wins, one job, the other sees who decided", async () => {
  const { id } = await pendingRefund();
  const [nadia, rafiq] = [await s.login("nadia"), await s.login("rafiq")];
  const clicks = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    s.call("POST", `/api/refunds/${id}/approve`, { photo_seen: true }, i % 2 ? nadia : rafiq)));
  expect(clicks.filter((c) => c.status === 200)).toHaveLength(1);
  const lost = clicks.filter((c) => c.status === 409);
  expect(lost).toHaveLength(19);
  expect(lost[0]!.body.error).toMatch(/^Already decided by (nadia|rafiq)\.$/);
  const { rows } = await s.owner.execute("select 1 from pgboss.job where name = 'refund-send'");
  expect(rows).toHaveLength(1);
});

test("a damaged Aurora item cannot be approved without seeing the photo", async () => {
  const { id } = await pendingRefund();
  const nadia = await s.login("nadia");
  expect((await s.call("POST", `/api/refunds/${id}/approve`, {}, nadia)).status).toBe(422);
  expect((await s.db.select().from(t.refunds))[0]!.state).toBe("pending_approval");
});

test("approve and reject together: only one counts", async () => {
  const { id } = await pendingRefund();
  const nadia = await s.login("nadia");
  const results = await Promise.all([
    s.call("POST", `/api/refunds/${id}/approve`, { photo_seen: true }, nadia),
    s.call("POST", `/api/refunds/${id}/reject`, { note: "no photo" }, nadia),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
});

test("staff pages need a login, and show only the person's own brands", async () => {
  expect((await s.call("GET", "/api/refunds")).status).toBe(401);
  expect((await s.call("POST", "/api/login", { username: "nadia", password: "wrong" })).status).toBe(401);

  s.model.teach("cancel ORD-1016", reading("en", intent("cancel", { order_id: "ORD-1016" })));
  await s.send("bytekart", "01762992312", 1, "cancel ORD-1016");
  const [refund] = await s.db.select().from(t.refunds);
  expect(refund).toMatchObject({ amountBdt: 73500, state: "pending_approval" });

  const auroraOnly = await s.login("aurora-only");
  expect((await s.call("GET", "/api/refunds", undefined, auroraOnly)).body).toEqual([]);
  expect((await s.call("POST", `/api/refunds/${refund!.id}/approve`, {}, auroraOnly)).status).toBe(404);
  expect((await s.call("GET", "/api/audit?brand=bytekart&order_id=ORD-1016", undefined, auroraOnly)).status).toBe(404);
});

test("a new policy version changes answers from its effective date, and decisions name the version", async () => {
  const nadia = await s.login("nadia");
  const { body: policies } = await s.call("GET", "/api/policies", undefined, nadia);
  const current = policies.find((p: any) => p.brand === "aurora" && p.inForce);
  expect(current.version).toBe(2);
  const rules = { ...current.rules, returns: { ...current.rules.returns, days: 14 } };
  const added = await s.call("POST", "/api/policies", { brand: "aurora", effective_from: "2026-12-20T00:00:00+06:00", rules, texts: current.texts }, nadia);
  expect(added.body).toEqual({ brand: "aurora", version: 3 });

  s.model.teach("return?", reading("en", intent("policy_question", { policy_topic: "returns" })));
  const before = await s.send("aurora", "01711000002", 1, "return?", { sent_at: "2026-12-19T10:00:00+06:00" });
  const after = await s.send("aurora", "01711000002", 2, "return?", { sent_at: "2026-12-21T10:00:00+06:00" });
  expect(before.body.reply).toContain("within 10 days");
  expect(after.body.reply).toContain("within 14 days");
  const decisions = (await s.db.select().from(t.decisions)).filter((d) => d.code === "policy_returns");
  expect(decisions.map((d) => d.policyVersion)).toEqual([2, 3]);
});

test("a policy whose text and rules disagree is refused", async () => {
  const nadia = await s.login("nadia");
  const { body: policies } = await s.call("GET", "/api/policies", undefined, nadia);
  const { rules, texts } = policies.find((p: any) => p.brand === "aurora" && p.inForce);
  const bad = { ...rules, returns: { ...rules.returns, saleDays: null } };
  const answer = await s.call("POST", "/api/policies", { brand: "aurora", effective_from: "2027-01-01T00:00:00Z", rules: bad, texts }, nadia);
  expect(answer.status).toBe(400);
  expect(answer.body.error).toContain("saleReturnDays");
});

test("the webhook key, when set, is checked per brand", async () => {
  await s.close();
  s = await startService({ WEBHOOK_KEYS: "aurora:secret-a,bytekart:secret-b" });
  const send = (key?: string) => s.call("POST", "/webhook",
    { event_id: "k", tenant: "aurora", from: "01711000001", seq: 1, sent_at: "2026-12-21T10:00:00Z", text: "hi" }, key ? { "x-webhook-key": key } : {});
  expect((await send()).status).toBe(401);
  expect((await send("secret-b")).status).toBe(401);
  expect((await send("secret-a")).status).toBe(200);
});
