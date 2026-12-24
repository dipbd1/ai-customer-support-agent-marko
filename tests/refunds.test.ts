import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, test } from "vitest";
import * as t from "../src/db/schema.ts";
import type { RefundState } from "../src/core/types.ts";
import { sendRefund, sweepRefunds } from "../src/worker/refunds.ts";
import { startService, type Service } from "./service.ts";

let s: Service;
beforeEach(async () => { s = await startService(); });
afterEach(() => s.close());

async function addRefund(over: Partial<typeof t.refunds.$inferInsert> = {}) {
  const [row] = await s.db.insert(t.refunds).values({
    brand: "bytekart", orderId: "ORD-1005", phone: "+8801766126116", amountBdt: 1600, state: "approved",
    idempotencyKey: `refund:bytekart:${over.orderId ?? "ORD-1005"}`, reasons: [], eventId: "x", policyVersion: 1, decidedBy: "code", ...over,
  }).returning();
  return row!.id;
}
const get = async (id: string) => (await s.db.select().from(t.refunds).where(eq(t.refunds.id, id)))[0]!;
/** Runs the job again and again, as the queue would, until the refund stops moving. */
async function settle(id: string) {
  const final: RefundState[] = ["succeeded", "needs_attention", "rejected"];
  for (let i = 0; i < 30; i++) {
    await s.db.update(t.refunds).set({ nextAttemptAt: new Date(0) }).where(eq(t.refunds.id, id));
    await sendRefund(s, id);
    if (final.includes((await get(id)).state)) break;
  }
  return get(id);
}

test("429 and 500 are retried with the same key until the refund is paid once", async () => {
  s.fakePayments.next.push("429", "500", "429", "ok");
  expect(await settle(await addRefund())).toMatchObject({ state: "succeeded", attempts: 4 });
  expect(s.fakePayments.paid()).toHaveLength(1);
  expect(new Set(s.fakePayments.seenKeys)).toEqual(new Set(["refund:bytekart:ORD-1005"]));
});

test("a timeout is unknown, not failed, and the payment is found instead of repeated", async () => {
  s.fakePayments.next.push("late");
  const id = await addRefund();
  await sendRefund(s, id);
  expect((await get(id)).state).toBe("unknown");
  expect(await settle(id)).toMatchObject({ state: "succeeded" });
  expect(s.fakePayments.seenKeys).toHaveLength(1);
  expect(s.fakePayments.paid()).toHaveLength(1);
});

test("once a payment is uncertain, a later 500 does not make it certain", async () => {
  s.fakePayments.next.push("lost_before_arrival", "500");
  const id = await addRefund();
  await sendRefund(s, id);
  await s.db.update(t.refunds).set({ nextAttemptAt: new Date(0) });
  await sendRefund(s, id);
  expect((await get(id)).state).toBe("unknown");
});

test("a worker killed after paying: nobody else pays, and the sweep finishes it", async () => {
  s.fakePayments.next.push("late");
  // The state a killed worker leaves behind: sending, with a lease that has run out.
  const id = await addRefund({ state: "sending", attempts: 1, firstSentAt: new Date(), leaseToken: crypto.randomUUID(), leaseUntil: new Date(Date.now() + 60_000) });
  await s.payments.refund({ brand: "bytekart", orderId: "ORD-1005", amountBdt: 1600, key: "refund:bytekart:ORD-1005" });
  await sendRefund(s, id);
  expect((await get(id)).state).toBe("sending"); // The lease still holds.

  await s.db.update(t.refunds).set({ leaseUntil: new Date(0) });
  expect(await sweepRefunds(s)).toBe(1);
  expect(await settle(id)).toMatchObject({ state: "succeeded" });
  expect(s.fakePayments.paid()).toHaveLength(1);
});

test("twenty workers with the same job: one call to the provider", async () => {
  const id = await addRefund();
  await Promise.all(Array.from({ length: 20 }, () => sendRefund(s, id)));
  expect(s.fakePayments.seenKeys).toHaveLength(1);
});

test("a provider that lost its records is not trusted, and a person decides", async () => {
  await settle(await addRefund({ orderId: "ORD-1007", phone: "+8801719375836" }));
  s.fakePayments.next.push("late");
  const id = await addRefund();
  await sendRefund(s, id);
  s.fakePayments.forgetEverything();
  // A refund confirmed after the loss must not hide it.
  await settle(await addRefund({ orderId: "ORD-1017", phone: "+8801797366946" }));

  expect(await settle(id)).toMatchObject({ state: "needs_attention", lastError: expect.stringContaining("lost its records") });
  expect(s.fakePayments.paid().filter((r) => r.order_id === "ORD-1005")).toHaveLength(0);
});

test("the provider refusing the request stops at once", async () => {
  await s.payments.refund({ brand: "bytekart", orderId: "ORD-1005", amountBdt: 1, key: "refund:bytekart:ORD-1005" });
  expect(await settle(await addRefund())).toMatchObject({ state: "needs_attention", attempts: 1 });
});

test("after ten failed attempts a person looks", async () => {
  s.fakePayments.next.push(...Array(12).fill("500"));
  expect(await settle(await addRefund())).toMatchObject({ state: "needs_attention" });
  expect(s.fakePayments.seenKeys).toHaveLength(10);
});

test("a refund waiting for approval is never sent", async () => {
  const id = await addRefund({ state: "pending_approval", decidedBy: null });
  await sendRefund(s, id);
  expect(await sweepRefunds(s)).toBe(0);
  expect(s.fakePayments.seenKeys).toHaveLength(0);
});

test("the database allows one refund per brand and order", async () => {
  await addRefund();
  await expect(addRefund({ idempotencyKey: "another" })).rejects.toThrow();
  expect(await s.db.$count(t.refunds, sql`true`)).toBe(1);
});
