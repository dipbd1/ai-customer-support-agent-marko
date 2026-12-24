import { sql } from "drizzle-orm";
import { fromDrizzle, PgBoss } from "pg-boss";
import type { Tx } from "./client.ts";

export const REFUND_QUEUE = "refund-send";
export interface RefundJob { refundId: string }

/** Creates the queue tables. Needs the owner login. */
export async function installQueue(adminUrl: string) {
  const boss = new PgBoss({ connectionString: adminUrl, supervise: false, schedule: false });
  boss.on("error", (e) => console.error("queue:", e.message));
  await boss.start();
  await boss.createQueue(REFUND_QUEUE, { retryLimit: 0, expireInSeconds: 120, deleteAfterSeconds: 86_400 });
  await boss.stop({ graceful: false });
}

export function createBoss(url: string, options: { worker: boolean }) {
  const boss = new PgBoss({
    connectionString: url,
    max: 4,
    migrate: false,
    createSchema: false,
    supervise: options.worker,
    schedule: false,
  });
  boss.on("error", (e) => console.error("queue:", e.message));
  return boss;
}

/**
 * Adds a refund job inside the caller's transaction. The job carries only the
 * refund's ID; the refunds row is the truth, so an extra job is harmless.
 */
export async function queueRefund(boss: PgBoss, tx: Tx, refundId: string, delayMs = 0) {
  await boss.send(REFUND_QUEUE, { refundId } satisfies RefundJob, {
    db: fromDrizzle(tx, sql),
    startAfter: new Date(Date.now() + delayMs),
  });
}
