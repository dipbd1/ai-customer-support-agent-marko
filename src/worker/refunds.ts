import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { queueRefund } from "../db/jobs.ts";
import * as t from "../db/schema.ts";
import type { PaymentProvider } from "../payments/provider.ts";

export interface RefundDeps {
  config: Config;
  db: Db;
  boss: PgBoss;
  payments: PaymentProvider;
}

type RefundRow = typeof t.refunds.$inferSelect;
interface Claimed { refund: RefundRow; token: string; mayBePaid: boolean }

type Outcome =
  | { state: "succeeded"; providerRefundId: string; note: string }
  | { state: "approved" | "unknown"; error: string }
  | { state: "needs_attention"; error: string };

/**
 * Makes one attempt to send one refund. Safe to call at any time, any number of
 * times, from any number of workers: only one can claim the refund, and every
 * attempt carries the same idempotency key.
 */
export async function sendRefund(deps: RefundDeps, refundId: string): Promise<void> {
  const claimed = await claim(deps, refundId);
  if (!claimed) return; // Someone else has it, it is finished, or its next try is not due yet.
  await save(deps, claimed, await attempt(deps, claimed));
}

async function claim({ db, config }: RefundDeps, id: string): Promise<Claimed | null> {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(t.refunds).where(and(
      eq(t.refunds.id, id),
      sql`((state in ('approved', 'unknown') and next_attempt_at <= now()) or (state = 'sending' and lease_until < now()))`,
    )).for("update", { skipLocked: true });
    if (!before) return null;

    const token = randomUUID();
    const [refund] = await tx.update(t.refunds).set({
      state: "sending", attempts: before.attempts + 1, firstSentAt: before.firstSentAt ?? sql`now()`, leaseToken: token, updatedAt: sql`now()`,
      leaseUntil: sql`now() + ${config.REFUND_LEASE_MS} * interval '1 millisecond'`,
    }).where(eq(t.refunds.id, id)).returning();
    // Still "sending" means a worker died or hung after it may have called the provider.
    return { refund: refund!, token, mayBePaid: before.state !== "approved" };
  });
}

async function attempt(deps: RefundDeps, { refund, mayBePaid }: Claimed): Promise<Outcome> {
  if (mayBePaid) {
    const known = await checkProvider(deps, refund);
    if (known) return known;
  }
  // If we cannot rule out an earlier payment, a clear "not paid" now says nothing about that one.
  const retryState = mayBePaid ? "unknown" : "approved";
  if (refund.attempts > deps.config.REFUND_MAX_ATTEMPTS) {
    return { state: "needs_attention", error: `gave up after ${deps.config.REFUND_MAX_ATTEMPTS} attempts; last error: ${refund.lastError}` };
  }

  const result = await deps.payments.refund({
    brand: refund.brand, orderId: refund.orderId, amountBdt: refund.amountBdt, key: refund.idempotencyKey,
  });
  switch (result.kind) {
    case "paid": return { state: "succeeded", providerRefundId: result.refundId, note: "provider confirmed" };
    case "not_paid": return { state: retryState, error: result.error };
    case "unknown": return { state: "unknown", error: result.error };
    case "refused": return { state: "needs_attention", error: `provider refused: ${result.error}` };
  }
}

/** Looks for a payment we never heard back about. Returns null when it is right to try again. */
async function checkProvider({ db, payments }: RefundDeps, refund: RefundRow): Promise<Outcome | null> {
  try {
    const found = await payments.find(refund.brand, refund.orderId);
    if (found.length > 1) return { state: "needs_attention", error: `provider shows ${found.length} refunds for this order` };
    if (found[0]) {
      return found[0].amount_bdt === refund.amountBdt
        ? { state: "succeeded", providerRefundId: found[0].refund_id, note: "found at the provider" }
        : { state: "needs_attention", error: `provider shows BDT ${found[0].amount_bdt} for this order` };
    }
    if (refund.retryCleared) return null;

    // "Nothing found" is only believable if the provider still remembers a refund it confirmed before
    // our first try. If that is gone too, it lost its records and its keys, and the same key could pay twice.
    const [confirmed] = await db.select().from(t.refunds)
      .where(and(eq(t.refunds.state, "succeeded"), isNotNull(t.refunds.providerRefundId)))
      .orderBy(desc(sql`updated_at < ${refund.firstSentAt}`), desc(t.refunds.updatedAt)).limit(1);
    if (confirmed) {
      const still = await payments.find(confirmed.brand, confirmed.orderId);
      if (!still.some((r) => r.refund_id === confirmed.providerRefundId)) {
        return { state: "needs_attention", error: "provider has lost its records; this refund may already be paid" };
      }
    }
    return null;
  } catch (error) {
    return { state: "unknown", error: `could not check the provider: ${error instanceof Error ? error.message : "no answer"}` };
  }
}

async function save(deps: RefundDeps, { refund, token }: Claimed, outcome: Outcome): Promise<void> {
  const retry = outcome.state === "approved" || outcome.state === "unknown";
  const delay = retry ? backoff(deps.config, refund.attempts) : 0;
  await deps.db.transaction(async (tx) => {
    const error = "error" in outcome ? outcome.error : null;
    const [owned] = await tx.update(t.refunds).set({
      state: outcome.state,
      providerRefundId: outcome.state === "succeeded" ? outcome.providerRefundId : null,
      lastError: error, leaseToken: null, leaseUntil: null, updatedAt: sql`clock_timestamp()`,
      nextAttemptAt: sql`now() + ${delay} * interval '1 millisecond'`,
    }).where(and(eq(t.refunds.id, refund.id), eq(t.refunds.leaseToken, token))).returning({ id: t.refunds.id });
    if (!owned) return; // The lease ran out and another worker took over. It will find this payment.

    await tx.insert(t.decisions).values({
      brand: refund.brand, phone: refund.phone, orderId: refund.orderId, refundId: refund.id, eventId: refund.eventId,
      code: `payment_${outcome.state}`, decidedBy: outcome.state === "succeeded" ? "payment_provider" : "code",
      policyVersion: refund.policyVersion,
      inputs: { attempt: refund.attempts, amount_bdt: refund.amountBdt, idempotency_key: refund.idempotencyKey },
      result: { ...outcome },
    });
    if (retry) await queueRefund(deps.boss, tx, refund.id, delay);
  });
}

/** 2, 4, 8 ... up to 60 seconds, with up to a quarter added so retries do not arrive together. */
function backoff(config: Config, attempts: number): number {
  const wait = Math.min(config.REFUND_RETRY_BASE_MS * 2 ** (attempts - 1), 60_000);
  return Math.round(wait * (1 + Math.random() / 4));
}

/**
 * Queues every refund that should be moving but may have lost its job: a worker
 * was killed while sending, or a job went missing. Extra jobs do no harm.
 */
export async function sweepRefunds({ db, boss }: RefundDeps): Promise<number> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute(sql`
      select id from refunds
      where (state in ('approved', 'unknown') and next_attempt_at < now() - interval '5 seconds')
         or (state = 'sending' and lease_until < now())
      for update skip locked limit 100`);
    for (const row of rows) await queueRefund(boss, tx, row.id as string);
    return rows.length;
  });
}
