import { expect, test } from "vitest";
import { cleanOrders, parseOrderDate, type RawOrderRow } from "../src/core/clean-orders.ts";
import { normalisePhone } from "../src/core/phone.ts";
import { readOrderRows } from "../src/db/load.ts";

const BRANDS = ["aurora", "bytekart", "greenleaf"];
const row = (over: Partial<RawOrderRow> = {}): RawOrderRow => ({
  line: 2, order_id: "ORD-1", tenant: "aurora", phone: "01711000001", item: "Cotton kurti", qty: "1",
  total_bdt: "1450", order_date: "2026-12-04", status: "placed", payment: "card", ...over,
});

test("every phone format becomes one", () => {
  for (const raw of ["+8801711000001", "8801711000001", "01711000001", "01711-000001", "০১৭১১০০০০০১"]) {
    expect(normalisePhone(raw)).toBe("+8801711000001");
  }
  for (const raw of ["", "12345", "01211000001", "+447700900123", "017110000011"]) expect(normalisePhone(raw)).toBeNull();
});

test("dates: three formats, day before month, and no invented days", () => {
  expect(parseOrderDate("2026-12-04")).toBe("2026-12-04");
  expect(parseOrderDate("04/12/2026")).toBe("2026-12-04");
  expect(parseOrderDate("4 Dec 2026")).toBe("2026-12-04");
  expect(parseOrderDate("31/11/2026")).toBeNull();
  expect(parseOrderDate("soon")).toBeNull();
});

test("the client's export: 185 rows, 184 orders, every problem reported", () => {
  const rows = readOrderRows();
  const { orders, issues } = cleanOrders(rows, BRANDS);
  expect(rows).toHaveLength(185);
  expect(orders).toHaveLength(184);
  const blocked = (issue: string) => orders.filter((o) => o.dataIssues.includes(issue as never)).map((o) => `${o.brand}/${o.orderId}`);
  expect(blocked("total_invalid")).toEqual(["aurora/ORD-1005"]);
  expect(blocked("date_invalid")).toEqual(["bytekart/ORD-1010"]);
  expect(blocked("status_missing")).toHaveLength(26);
  expect(issues.filter((i) => i.field === "row")).toMatchObject([{ orderId: "ORD-1010", result: "fixed" }]);
});

test("a negative total is left empty, not turned positive", () => {
  const { orders } = cleanOrders([row({ total_bdt: "-13600" })], BRANDS);
  expect(orders[0]).toMatchObject({ totalBdt: null, dataIssues: ["total_invalid"] });
});

test("two different rows for one order: nothing is chosen, actions are blocked", () => {
  const { orders, issues } = cleanOrders([row(), row({ line: 3, total_bdt: "9999" })], BRANDS);
  expect(orders).toHaveLength(1);
  expect(orders[0]).toMatchObject({ totalBdt: 1450, dataIssues: ["duplicate_conflict"] });
  expect(issues.at(-1)).toMatchObject({ line: 3, result: "undecided" });
});

test("the same order ID in two brands is two orders", () => {
  expect(cleanOrders([row(), row({ tenant: "bytekart" })], BRANDS).orders).toHaveLength(2);
});

test("a row nobody could look up safely is refused and reported", () => {
  const { orders, issues } = cleanOrders([row({ phone: "n/a" }), row({ tenant: "other" }), row({ qty: "0" })], BRANDS);
  expect(orders).toHaveLength(0);
  expect(issues.filter((i) => i.result === "rejected" && i.field === "row")).toHaveLength(3);
});
