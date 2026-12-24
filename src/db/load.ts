import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "csv-parse/sync";
import { cleanOrders, type RawOrderRow } from "../core/clean-orders.ts";
import { policyProblems, policyRulesSchema, policyTextsSchema } from "../core/policy.ts";
import type { Db, Tx } from "./client.ts";
import { SEED_POLICIES } from "./policies-seed.ts";
import * as t from "./schema.ts";

export const BRANDS = [
  { id: "aurora", name: "Aurora" },
  { id: "bytekart", name: "ByteKart" },
  { id: "greenleaf", name: "GreenLeaf" },
];
const ORDERS_CSV = fileURLToPath(new URL("../../data/orders.csv", import.meta.url));

export function readOrderRows(path = ORDERS_CSV): RawOrderRow[] {
  const rows = parse(readFileSync(path, "utf8"), { columns: true, info: true, bom: true, skip_empty_lines: true }) as
    unknown as { record: Omit<RawOrderRow, "line">; info: { lines: number } }[];
  return rows.map(({ record, info }) => ({ ...record, line: info.lines }));
}

/** Loads orders and policies. Rows already there are left alone, so running it again never undoes a cancellation. */
export async function loadClientData(db: Db | Tx) {
  await db.insert(t.brands).values(BRANDS).onConflictDoNothing();
  const { orders, issues } = cleanOrders(readOrderRows(), BRANDS.map((b) => b.id));
  const added = await db.insert(t.orders).values(orders).onConflictDoNothing().returning({ id: t.orders.orderId });
  if (added.length === orders.length) await db.insert(t.importIssues).values(issues);

  for (const seed of SEED_POLICIES) {
    const rules = policyRulesSchema.parse(seed.rules);
    const texts = policyTextsSchema.parse(seed.texts);
    const problems = policyProblems(rules, texts);
    if (problems.length) throw new Error(`${seed.brand} v${seed.version}: ${problems.join("; ")}`);
    await db.insert(t.policies)
      .values({ ...seed, rules, texts, effectiveFrom: new Date(seed.effectiveFrom), createdBy: "import" })
      .onConflictDoNothing();
  }
  return { ordersAdded: added.length, orders, issues };
}
