import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.ts";

export function connect(url: string, max = 20) {
  const pool = new pg.Pool({
    connectionString: url,
    max,
    connectionTimeoutMillis: 5_000,
    // A stuck statement or a forgotten transaction must not hold a lock forever.
    options: "-c statement_timeout=15000 -c idle_in_transaction_session_timeout=15000 -c TimeZone=UTC",
  });
  // An idle connection dropping is normal when Postgres restarts; the next query reconnects.
  pool.on("error", (error) => console.error("idle database connection lost:", error.message));
  return { pool, db: drizzle(pool, { schema }) };
}

export type Db = ReturnType<typeof connect>["db"];
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Runs one transaction as a single customer. The database then hides every
 * other customer's and brand's rows. Brand and phone come from the webhook
 * event, never from the message text or the model.
 */
export function asCustomer<T>(db: Db, who: { brand: string; phone: string }, work: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.brand', ${who.brand}, true), set_config('app.phone', ${who.phone}, true)`);
    await tx.execute(sql`set local role agent_customer`);
    return work(tx);
  });
}
