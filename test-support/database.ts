import { randomBytes } from "node:crypto";
import pg from "pg";
import { connect } from "../src/db/client.ts";
import { install } from "../src/db/install.ts";

const ADMIN = process.env.TEST_DATABASE_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
/** Tests, the evaluation and the load test use different names, so they can run at the same time. */
const PREFIX = `check_${process.env.VITEST ? "tests" : "run"}_`;
const TEMPLATE = `${PREFIX}template`;

function urls(database: string) {
  const adminUrl = new URL(ADMIN);
  adminUrl.pathname = `/${database}`;
  const appUrl = new URL(adminUrl);
  appUrl.username = "agent_app";
  appUrl.password = "agent_app";
  return { adminUrl: adminUrl.href, appUrl: appUrl.href };
}

/** Builds one ready database. Every fresh database is a copy of it, so test files can run side by side. */
export async function createTemplate() {
  const admin = new pg.Client({ connectionString: ADMIN });
  await admin.connect();
  const old = await admin.query("select datname from pg_database where datname like $1", [`${PREFIX.replaceAll("_", "\\_")}%`]);
  for (const { datname } of old.rows) await admin.query(`drop database "${datname}" with (force)`);
  await admin.query(`create database ${TEMPLATE}`);
  await admin.end();
  await install({ ...urls(TEMPLATE), staffPassword: "test-password" });
}

/** A fresh database with the client's orders and policies loaded. */
export async function freshDatabase() {
  const name = `${PREFIX}${randomBytes(6).toString("hex")}`;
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
