import { backgroundDone } from "../agent/intake.ts";
import { loadConfig } from "../config.ts";
import { connect } from "../db/client.ts";
import { createBoss } from "../db/jobs.ts";
import { providersFrom } from "../llm/providers.ts";
import { createApp } from "./app.ts";

const config = loadConfig();
const { pool, db } = connect(config.DATABASE_URL, 40);
const boss = createBoss(config.DATABASE_URL, { worker: false });
await boss.start();
const providers = providersFrom(config);
if (providers.length === 0) console.warn("No model key is set. Every message will be handed to a person.");
for (const p of providers.filter((p) => !p.priceKnown)) {
  const prefix = p.role === "main" ? "LLM" : "LLM_FALLBACK";
  console.warn(`The price of ${p.model} at ${p.name} is not known, so its cost is an estimate until ${prefix}_PRICE_INPUT and ${prefix}_PRICE_OUTPUT are set.`);
}

const server = createApp({ config, db, boss, providers }).listen(config.PORT, () => console.log(`listening on ${config.PORT}`));

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    server.close(async () => {
      await backgroundDone();
      await boss.stop();
      await pool.end();
      process.exit(0);
    });
  });
}
