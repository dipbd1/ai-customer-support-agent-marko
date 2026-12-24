import { writeFileSync } from "node:fs";
import { cleanOrders, type ImportIssue } from "../core/clean-orders.ts";
import { BRANDS, readOrderRows } from "./load.ts";

/** Writes reports/order-cleaning.md from the export itself, so its numbers cannot drift from the code. */
const rows = readOrderRows();
const { orders, issues } = cleanOrders(rows, BRANDS.map((b) => b.id));

const count = (test: (i: ImportIssue) => boolean) => issues.filter(test).length;
const countBy = <T>(items: T[], key: (item: T) => string) => {
  const groups = new Map<string, number>();
  for (const item of items) groups.set(key(item), (groups.get(key(item)) ?? 0) + 1);
  return [...groups].sort((a, b) => b[1] - a[1]);
};
const phoneFormat = (p: string) => p.replace(/\d/g, "X").replace(/^\+X{13}$/, "+8801XXXXXXXXX")
  .replace(/^X{13}$/, "8801XXXXXXXXX").replace(/^X{11}$/, "01XXXXXXXXX").replace(/^X{5}-X{6}$/, "01XXX-XXXXXX");
const dateFormat = (d: string) => (d.includes("-") ? "2026-12-04" : d.includes("/") ? "04/12/2026" : "4 Dec 2026");

const slashDates = rows.filter((r) => r.order_date.includes("/")).map((r) => r.order_date.split("/").map(Number));
const slashDecember = slashDates.filter(([, month]) => month === 12).length;
const slashAmbiguous = slashDates.filter(([day]) => day! <= 12).length;

const brandsPerId = countBy([...new Set(orders.map((o) => `${o.orderId}|${o.brand}`))], (k) => k.split("|")[0]!);
const brandsPerPhone = countBy([...new Set(orders.map((o) => `${o.phone}|${o.brand}`))], (k) => k.split("|")[0]!);

const prices = new Map<string, Set<number>>();
for (const o of orders) {
  if (!o.totalBdt) continue;
  const key = `${o.brand}/${o.item}`;
  prices.set(key, (prices.get(key) ?? new Set()).add(o.totalBdt / o.qty));
}
const pricesAgree = [...prices.values()].every((p) => p.size === 1);
const rejected = issues.filter((i) => i.result === "rejected");
const undecided = issues.filter((i) => i.result === "undecided");
const duplicates = issues.filter((i) => i.field === "row" && i.result === "fixed");
const table = (head: string[], body: (string | number)[][]) =>
  [head, head.map(() => "---"), ...body].map((r) => `| ${r.join(" | ")} |`).join("\n");

const report = `# Order cleaning report

Generated from \`data/orders.csv\` by \`npm run report:cleaning\`. Do not edit by hand.

**${rows.length} rows became ${orders.length} orders.** Every order is loaded, so no customer hears "no such order" because of a data problem. Where a value could not be trusted it was left empty, and any action on that order goes to a person. No value was guessed.

${table(["Result", "Rows or values"], [
  ["Fixed: phone rewritten", count((i) => i.field === "phone")],
  ["Fixed: date rewritten", count((i) => i.field === "order_date" && i.result === "fixed")],
  ["Fixed: duplicate row removed", duplicates.length],
  ["Rejected: impossible value left empty", rejected.length],
  ["Could not decide: blank status", undecided.length],
  ["Orders with no automatic actions", orders.filter((o) => o.dataIssues.length).length],
])}

## Fixed

**Phones.** All are stored as \`+8801XXXXXXXXX\`.

${table(["Format in the export", "Rows"], countBy(rows, (r) => phoneFormat(r.phone)).map(([f, n]) => [`\`${f}\``, n]))}

**Dates.** All are stored as \`YYYY-MM-DD\`.

${table(["Format in the export", "Rows"], countBy(rows, (r) => dateFormat(r.order_date)).map(([f, n]) => [`\`${f}\``, n]))}

Slash dates are read as day/month/year. ${slashDecember} of the ${slashDates.length} have 12 in the second place, which fits an export of December orders. ${slashAmbiguous} of them could also be read as month/day, so the client should confirm this reading.

**Duplicates.** ${duplicates.map((i) => `${i.brand} ${i.orderId} appears on ${i.before} exactly as on ${i.after}. One copy was kept.`).join(" ")}

## Rejected

${table(["Line", "Order", "Field", "Value in the export", "What we did"], rejected.map((i) => [i.line, `${i.brand} ${i.orderId}`, i.field, `\`${i.before}\``, i.note]))}

Aurora ORD-1005 is 2 sarees, and other sarees cost BDT 6,800 each, so -13600 looks like a sign error. We did not correct it, because a refund would be paid from this number.

## Could not decide

${undecided.length} orders have a blank status. The status decides whether an order can be cancelled or refunded, so these go to a person until the client fills them in.

${table(["Brand", "Orders", "Order IDs"], BRANDS.map((b) => {
  const ids = undecided.filter((i) => i.brand === b.id).map((i) => i.orderId.replace("ORD-", ""));
  return [b.name, ids.length, ids.join(", ")];
}))}

## Checked and left as they are

- **${brandsPerId.filter(([, n]) => n > 1).length} order IDs exist in more than one brand.** This is not an error, but an order ID alone never identifies an order. Every lookup uses brand, order ID and phone.
- **${brandsPerPhone.filter(([, n]) => n > 1).length} of ${brandsPerPhone.length} phone numbers appear in more than one brand.** A phone alone never identifies a customer's data either.
- **Totals.** ${pricesAgree ? "Every valid total equals the quantity times one fixed price per item." : "Some totals do not match the usual price of the item."}
- **No delivery date.** The export has no such column, so a return window can only be confirmed when even the order date falls inside it. Otherwise the approver sees "delivery date unknown".

## Questions for the client

1. Are slash dates day/month/year?
2. What is the real total of Aurora ORD-1005, and the real date of ByteKart ORD-1010?
3. What are the statuses of the ${undecided.length} blank orders?
4. Can the export include the delivery date?
`;
writeFileSync(new URL("../../reports/order-cleaning.md", import.meta.url), report);
console.log(`reports/order-cleaning.md: ${rows.length} rows, ${orders.length} orders`);
