import pg from "pg";
import { install } from "../src/db/install.ts";
import { ADMIN, TEMPLATE, urls } from "./database.ts";

/** Builds one ready database. Each test file then gets its own copy of it, so files can run side by side. */
export default async function setup() {
  const admin = new pg.Client({ connectionString: ADMIN });
  await admin.connect();
  const old = await admin.query("select datname from pg_database where datname like 'test\\_%'");
  for (const { datname } of old.rows) await admin.query(`drop database "${datname}" with (force)`);
  await admin.query(`create database ${TEMPLATE}`);
  await admin.end();
  await install({ ...urls(TEMPLATE), staffPassword: "test-password" });
}
