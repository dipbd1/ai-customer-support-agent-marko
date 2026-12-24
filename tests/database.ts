import { randomBytes } from "node:crypto";
import pg from "pg";
import { connect } from "../src/db/client.ts";

export const ADMIN = process.env.TEST_DATABASE_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
export const TEMPLATE = "test_template";

export function urls(database: string) {
  const adminUrl = new URL(ADMIN);
  adminUrl.pathname = `/${database}`;
  const appUrl = new URL(adminUrl);
  appUrl.username = "agent_app";
  appUrl.password = "agent_app";
  return { adminUrl: adminUrl.href, appUrl: appUrl.href };
}

/** A fresh database with the client's orders and policies loaded. */
export async function freshDatabase() {
  const name = `test_${randomBytes(6).toString("hex")}`;
  const admin = new pg.Client({ connectionString: ADMIN });
  await admin.connect();
  try {
    // Copies of one template must be made one at a time.
    await admin.query("select pg_advisory_lock(99)");
    await admin.query(`create database ${name} template ${TEMPLATE}`);
  } finally {
    await admin.end();
  }
  const { adminUrl, appUrl } = urls(name);
  const app = connect(appUrl);
  const owner = connect(adminUrl, 2);
  return {
    appUrl, adminUrl, db: app.db, owner: owner.db,
    async close() {
      await Promise.all([app.pool.end(), owner.pool.end()]);
    },
  };
}
