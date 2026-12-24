import { expect, test } from "vitest";
import { intent } from "../eval/model-stub.ts";
import { decide, type DecisionInput } from "../src/core/decide.ts";
import { findOrder } from "../src/core/find-order.ts";
import { isSaleItem, policyAt, policyText, windowConfirmed, type Policy } from "../src/core/policy.ts";
import { renderReply } from "../src/core/replies.ts";
import { guessLanguage, orderIdsIn } from "../src/core/text.ts";
import type { Order } from "../src/core/types.ts";
import { SEED_POLICIES } from "../src/db/policies-seed.ts";

const policies: Policy[] = SEED_POLICIES.map((p) => ({ ...p, effectiveFrom: new Date(p.effectiveFrom) }));
const policy = (brand: string, version = 1) => policies.find((p) => p.brand === brand && p.version === version)!;
const order = (over: Partial<Order> = {}): Order => ({
  brand: "bytekart", orderId: "ORD-1", phone: "+8801711000001", item: "Power bank", qty: 1, totalBdt: 1600,
  orderDate: "2026-12-10", status: "placed", payment: "card", dataIssues: [], cancelledByAgent: false, ...over,
});
const run = (over: Partial<DecisionInput> & { order?: Order }) => decide({
  intent: intent("cancel"), text: "", language: "en", orders: [over.order ?? order()], refunds: [],
  policy: policy("bytekart"), askedAt: new Date("2026-12-21T10:00:00+06:00"), outOfOrder: false, lastOrderId: null, ...over,
});

test("BDT 2,000 is automatic, 2,001 waits for a person", () => {
  expect(run({ order: order({ totalBdt: 2000 }) }).effects[1]).toMatchObject({ type: "create_refund", state: "approved" });
  expect(run({ order: order({ totalBdt: 2001 }) }).effects[1]).toMatchObject({ type: "create_refund", state: "pending_approval" });
});

test("cancelling: cash orders get no refund, shipped orders are refused, silent policies go to a person", () => {
  expect(run({ order: order({ payment: "COD" }) }).effects).toEqual([{ type: "cancel_order", orderId: "ORD-1" }]);
  expect(run({ order: order({ status: "shipped" }) })).toMatchObject({ code: "cancel_not_allowed", effects: [] });
  expect(run({ policy: policy("aurora", 2) }).code).toBe("handover_policy_silent");
  const grocery = { brand: "greenleaf", item: "Honey 500g", status: "shipped" as const };
  expect(run({ policy: policy("greenleaf"), order: order({ ...grocery, payment: "COD" }) }).code).toBe("cancelled");
  expect(run({ policy: policy("greenleaf"), order: order({ ...grocery, payment: "card" }) }).code).toBe("handover_policy_silent");
});

test("an order with a data problem is never acted on", () => {
  for (const type of ["cancel", "refund", "address_change"] as const) {
    const bad = order({ status: null, dataIssues: ["status_missing"] });
    expect(run({ intent: intent(type), order: bad }).code).toBe("handover_data_problem");
  }
});

test("GreenLeaf: food is not returned, damaged food goes to a person with the 24-hour fact", () => {
  const honey = order({ brand: "greenleaf", item: "Honey 500g", status: "delivered", orderDate: "2026-12-21" });
  const ask = (refund_reason: any) => run({ policy: policy("greenleaf"), order: honey, intent: intent("refund", { refund_reason }) });
  expect(ask("changed_mind")).toMatchObject({ code: "returns_not_accepted", effects: [] });
  expect(ask(null)).toMatchObject({ code: "refund_reason_needed", effects: [] });
  expect(ask("expired").effects[0]).toMatchObject({ state: "pending_approval", reasons: ["reported_expired", "window_confirmed"] });
});

test("a refund for goods not yet paid for or not yet cancelled creates no payment", () => {
  expect(run({ intent: intent("refund"), order: order({ payment: "COD" }) }).code).toBe("nothing_was_paid");
  expect(run({ intent: intent("refund") }).code).toBe("refund_needs_cancel");
});

test("an address the customer did not write is not saved", () => {
  const change = (text: string, new_address: string) => run({ intent: intent("address_change", { new_address }), text }).code;
  expect(change("send it to House 7, Road 11", "House 7, Road 11")).toBe("address_changed");
  expect(change("change my address", "House 1, Gulshan")).toBe("address_missing");
});

test("finding the order: typed IDs win, IDs made up by the model are ignored, unclear requests are asked about", () => {
  const orders = [order(), order({ orderId: "ORD-2", item: "27-inch monitor" }), order({ orderId: "ORD-3", item: "Wireless earbuds" })];
  const find = (text: string, over = {}, type: "cancel" | "order_status" = "cancel") => findOrder(intent(type, over), text, orders, "ORD-3");
  expect(find("cancel ord 2")).toMatchObject({ kind: "found", how: "typed_id", order: { orderId: "ORD-2" } });
  expect(find("cancel ORD-2", { order_id: "ORD-1" })).toMatchObject({ order: { orderId: "ORD-2" } });
  expect(find("cancel it", { order_id: "ORD-1" }).kind).toBe("ask");
  expect(find("cancel my monitor", { item: "27-inch monitor" })).toMatchObject({ how: "item", order: { orderId: "ORD-2" } });
  expect(find("ORD-99")).toEqual({ kind: "not_found", orderId: "ORD-99" });
  expect(find("cancel it").kind).toBe("ask");
  expect(find("where is it", {}, "order_status")).toMatchObject({ how: "last_mentioned" });
});

test("order IDs are read in the ways people type them", () => {
  expect(orderIdsIn("ORD-2001, ord 2002 ar ORD-২০০৩")).toEqual(["ORD-2001", "ORD-2002", "ORD-2003"]);
  expect(orderIdsIn("call 01711000001")).toEqual([]);
});

test("policy versions: the November notice replaces the old rule from its date", () => {
  const aurora = policies.filter((p) => p.brand === "aurora");
  expect(policyAt(aurora, new Date("2026-11-14T23:59:59+06:00"))?.version).toBe(1);
  expect(policyAt(aurora, new Date("2026-11-15T00:00:00+06:00"))?.version).toBe(2);
  expect(policyAt(aurora, new Date("2026-01-01"))).toBeNull();
  expect(policyText(policy("aurora", 2), "returns", "en")).toContain("within 10 days");
});

test("a saree is a sale item only when ordered in December", () => {
  const { rules } = policy("aurora", 2);
  expect(isSaleItem(rules, { item: "Jamdani saree", orderDate: "2026-12-01" })).toBe(true);
  expect(isSaleItem(rules, { item: "Jamdani saree", orderDate: "2026-11-30" })).toBe(false);
  expect(isSaleItem(rules, { item: "Cotton kurti", orderDate: "2026-12-01" })).toBe(false);
});

test("a return window is confirmed or unknown, never expired", () => {
  const asked = new Date("2026-12-21T10:00:00+06:00");
  expect(windowConfirmed("2026-12-20", 72, asked)).toBe(true);
  expect(windowConfirmed("2026-12-12", 72, asked)).toBe(false);
  expect(windowConfirmed(null, 72, asked)).toBe(false);
});

test("no seed policy states a warranty duration", () => {
  for (const p of policies) {
    for (const text of Object.values(p.texts.warranty ?? {})) expect(text).not.toMatch(/\d|[০-৯]|year|বছর|bochor/);
  }
});

test("customer text placed in a reply is not treated as a template", () => {
  const reply = renderReply([{ key: "address_changed", params: { order: "ORD-1", address: "{order} {amount} House 1" } }], "en");
  expect(reply).toContain("{order} {amount} House 1");
});

test("language guess for when no model is available", () => {
  expect(guessLanguage("আমার অর্ডার কোথায়")).toBe("bn");
  expect(guessLanguage("amar order ta kobe ashbe")).toBe("banglish");
  expect(guessLanguage("where is my order")).toBe("en");
});
