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
