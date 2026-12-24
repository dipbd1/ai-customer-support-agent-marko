import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { asCustomer } from "../src/db/client.ts";
import * as t from "../src/db/schema.ts";
import { freshDatabase } from "../test-support/database.ts";

let d: Awaited<ReturnType<typeof freshDatabase>>;
beforeAll(async () => { d = await freshDatabase(); });
afterAll(() => d.close());

const auroraCustomer = { brand: "aurora", phone: "+8801711000001" };
/** Drizzle wraps database errors, so the reason is one level down. */
const reason = (p: Promise<unknown>) => p.then(() => "no error", (e) => String(e.cause?.message ?? e.message));

test("a query without any WHERE sees only this customer's orders for this brand", async () => {
  const rows = await asCustomer(d.db, auroraCustomer, (tx) => tx.select().from(t.orders));
  expect(rows.map((r) => `${r.brand}/${r.orderId}`)).toEqual(["aurora/ORD-2001"]);
});

test("asking for another brand's order by its ID finds nothing", async () => {
  const rows = await asCustomer(d.db, auroraCustomer, (tx) =>
    tx.select().from(t.orders).where(eq(t.orders.brand, "bytekart")));
  expect(rows).toEqual([]);
});

test("the customer role does not leak into the next query on the same connection", async () => {
  await asCustomer(d.db, auroraCustomer, async () => {});
  expect(await d.db.$count(t.orders)).toBe(184);
});

test("a customer's transaction cannot touch another customer's order, or any total", async () => {
  const cancelledBefore = await d.db.$count(t.orders, eq(t.orders.status, "cancelled"));
  await asCustomer(d.db, auroraCustomer, (tx) => tx.update(t.orders).set({ status: "cancelled" }));
  const cancelled = await d.db.$count(t.orders, eq(t.orders.status, "cancelled"));
  expect(cancelled - cancelledBefore).toBe(1);
  expect(await reason(asCustomer(d.db, auroraCustomer, (tx) => tx.update(t.orders).set({ totalBdt: 1 })))).toMatch(/permission denied/);
});

test("the audit trail can be added to, never changed", async () => {
  await d.db.insert(t.decisions).values({ brand: "aurora", code: "x", decidedBy: "code", inputs: {}, result: {} });
  expect(await reason(d.db.update(t.decisions).set({ code: "y" }))).toMatch(/permission denied/);
  expect(await reason(d.db.delete(t.decisions))).toMatch(/permission denied/);
});

test("the database refuses a large refund that no person approved", async () => {
  const refund = {
    brand: "aurora", orderId: "ORD-2001", phone: "+8801711000001", amountBdt: 2001, state: "approved" as const,
    idempotencyKey: "refund:aurora:ORD-2001", reasons: [], eventId: "x", policyVersion: 2,
  };
  expect(await reason(d.db.insert(t.refunds).values(refund))).toMatch(/refunds_large_need_person/);
  expect(await reason(d.db.insert(t.refunds).values({ ...refund, decidedBy: "code" }))).toMatch(/refunds_large_need_person/);
});
