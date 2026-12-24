import { loadConfig } from "../config.ts";
import { connect } from "./client.ts";
import { resetDemo } from "./reset-demo.ts";

if (!process.argv.includes("--yes")) {
  console.error("This deletes every message, refund and audit record. Run it again with --yes.");
  process.exit(1);
}
const { pool, db } = connect(loadConfig().DATABASE_ADMIN_URL, 1);
await resetDemo(db);
await pool.end();
console.log("Demo data restored.");
