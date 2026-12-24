import type { PgBoss } from "pg-boss";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import type { Provider } from "../llm/providers.ts";

/** What the services need. Passed in, so a test can swap any part. */
export interface Deps {
  config: Config;
  db: Db;
  boss: PgBoss;
  providers: Provider[];
}

export interface Customer {
  brand: string;
  phone: string;
}
