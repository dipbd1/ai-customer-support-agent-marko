import { loadConfig } from "../config.ts";
import { connect } from "../db/client.ts";
import { createBoss } from "../db/jobs.ts";
import { providersFrom } from "../llm/providers.ts";
import { PaymentProvider } from "../payments/provider.ts";
import { startWorker } from "./worker.ts";

const config = loadConfig();
const { pool, db } = connect(config.DATABASE_URL);
const boss = createBoss(config.DATABASE_URL, { worker: true });
await boss.start();
const stop = await startWorker({
  config, db, boss,
  providers: providersFrom(config),
  payments: new PaymentProvider(config.PAYMENTS_URL, config.PAYMENT_TIMEOUT_MS),
});
console.log("worker started");

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    await stop();
    await pool.end();
    process.exit(0);
  });
}
