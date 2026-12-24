import { sql } from "drizzle-orm";
import type { Db } from "./client.ts";
import { loadClientData } from "./load.ts";

/**
 * Puts the demo data back: no messages, no refunds, orders as exported.
 * Logins stay. The payment provider keeps its own records, and because the
 * idempotency key of an order never changes, it still pays each order once.
 */
export async function resetDemo(db: Db) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`delete from pgboss.job`);
    await tx.execute(sql`truncate messages, conversations, refunds, handovers, decisions, model_calls, orders, import_issues, policies restart identity cascade`);
    await loadClientData(tx);
  });
}
