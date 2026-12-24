import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { hashPassword } from "../api/passwords.ts";
import { connect, type Db } from "./client.ts";
import { installQueue } from "./jobs.ts";
import { BRANDS, loadClientData } from "./load.ts";
import * as t from "./schema.ts";

const MIGRATIONS = fileURLToPath(new URL("./migrations", import.meta.url));

/** Creates or updates everything the service needs. Safe to run on every deployment. */
export async function install(options: { adminUrl: string; appUrl: string; staffPassword: string }) {
  const { pool, db } = connect(options.adminUrl, 2);
  try {
    // Two deployments at once would race, so the second waits here.
    const lock = await pool.connect();
    try {
      await lock.query("select pg_advisory_lock(7261)");
      await createRoles(db, new URL(options.appUrl));
      await migrate(db, { migrationsFolder: MIGRATIONS });
      await installQueue(options.adminUrl);
      for (const role of ["agent_app", "agent_customer"]) {
        await db.execute(sql.raw(`grant usage on schema pgboss to ${role}`));
      }
      await db.execute(sql`grant select, insert, update, delete on all tables in schema pgboss to agent_app`);
      await db.execute(sql`grant select, insert on all tables in schema pgboss to agent_customer`);
      await db.execute(sql`grant execute on all functions in schema pgboss to agent_app, agent_customer`);
      const loaded = await loadClientData(db);
      const users = await createStaff(db, options.staffPassword);
      return { ordersAdded: loaded.ordersAdded, users };
    } finally {
      await lock.query("select pg_advisory_unlock(7261)");
      lock.release();
    }
  } finally {
    await pool.end();
  }
}

async function createRoles(db: Db, appUrl: URL) {
  if (appUrl.username !== "agent_app") throw new Error("DATABASE_URL must use the agent_app login");
  const password = decodeURIComponent(appUrl.password).replaceAll("'", "''");
  for (const role of ["agent_app", "agent_customer"]) {
    const { rows } = await db.execute(sql`select 1 from pg_roles where rolname = ${role}`);
    if (rows.length === 0) await db.execute(sql.raw(`create role ${role} nologin`));
  }
  await db.execute(sql.raw(`alter role agent_app login password '${password}'`));
  await db.execute(sql`grant agent_customer to agent_app`);
}

/** Two approvers for every brand, and one who may only see Aurora. */
async function createStaff(db: Db, password: string) {
  if (!password) return 0;
  const all = BRANDS.map((b) => b.id);
  const added = await db.insert(t.users).values([
    { username: "nadia", passwordHash: hashPassword(password), brands: all },
    { username: "rafiq", passwordHash: hashPassword(password), brands: all },
    { username: "aurora-only", passwordHash: hashPassword(password), brands: ["aurora"] },
  ]).onConflictDoNothing().returning({ id: t.users.id });
  return added.length;
}
