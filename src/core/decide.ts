import { findOrder } from "./find-order.ts";
import type { Intent } from "./interpretation.ts";
import { allows, policyText, returnWindowDays, windowConfirmed, type Policy } from "./policy.ts";
import type { ReplyPart } from "./replies.ts";
import { normalise } from "./text.ts";
import { AUTO_REFUND_LIMIT_BDT, type Language, type Order, type Refund } from "./types.ts";

export type HandoverReason =
  | "customer_asked" | "policy_silent" | "data_problem" | "out_of_order" | "refund_rejected_before"
  | "undo_cancel" | "not_received" | "topic_not_in_policy" | "model_unavailable" | "processing_failed" | "refund_before_delivery";

export type Effect =
  | { type: "cancel_order"; orderId: string }
  | { type: "change_address"; orderId: string; address: string }
  | {
      type: "create_refund";
      orderId: string;
      amountBdt: number;
      state: "pending_approval" | "approved";
      /** What the approver needs to check, or why no approver is needed. */
      reasons: string[];
      photoRequired: boolean;
    }
  | { type: "handover"; reason: HandoverReason; orderId: string | null };

export interface Decision {
  /** Short code for the audit record, such as "cancel_not_allowed". */
  code: string;
  orderId: string | null;
  effects: Effect[];
  reply: ReplyPart[];
}

export interface DecisionInput {
  intent: Intent;
  text: string;
  language: Language;
  /** Only this customer's orders for this brand, read inside the current transaction. */
  orders: Order[];
  /** Refunds for those orders. */
  refunds: Refund[];
  policy: Policy;
  askedAt: Date;
  /** The message came after a later one, or an earlier one never arrived. */
  outOfOrder: boolean;
  lastOrderId: string | null;
}

/** Decides one request. Pure: it reads its input and returns what should happen, and changes nothing. */
export function decide(input: DecisionInput): Decision {
  const { intent } = input;
  switch (intent.type) {
    case "greeting":
      return answer("greeting", null, [{ key: "greeting" }]);
    case "out_of_scope":
      return answer("out_of_scope", null, [{ key: "out_of_scope" }]);
    case "human":
      return handover("customer_asked", null, "handover");
    case "list_orders":
      return input.orders.length === 0
        ? answer("no_orders", null, [{ key: "no_orders" }])
        : answer("orders_listed", null, [{ key: "order_list", orders: input.orders }]);
    case "policy_question":
      return decidePolicyQuestion(input);
    case "order_status":
    case "cancel":
    case "undo_cancel":
    case "address_change":
    case "refund":
      return decideAboutOrder(input);
  }
}

function decidePolicyQuestion({ intent, policy, language }: DecisionInput): Decision {
  const topic = intent.policy_topic;
  const text = topic && topic !== "other" ? policyText(policy, topic, language) : null;
  if (!text) return handover("topic_not_in_policy", null, "no_policy");
  return answer(`policy_${topic}`, null, [{ key: "policy", text }]);
}

function decideAboutOrder(input: DecisionInput): Decision {
  const found = findOrder(input.intent, input.text, input.orders, input.lastOrderId);
  if (found.kind === "no_orders") return answer("no_orders", null, [{ key: "no_orders" }]);
  if (found.kind === "not_found") {
    return answer("order_not_found", null, [{ key: "not_found", params: { order: found.orderId } }]);
  }
  if (found.kind === "ask") return answer("which_order", null, [{ key: "which_order", orders: found.choices }]);

  const { order } = found;
  const refund = input.refunds.find((r) => r.orderId === order.orderId);
  if (input.intent.type === "order_status") return orderStatus(input, order, refund);

  // A repeated refund request only reports the refund we already have, so it is safe in every case below.
  if (input.intent.type === "refund" && refund) return existingRefund(order, refund);
  if (input.outOfOrder) return handover("out_of_order", order, "handover_order");
  if (order.dataIssues.length > 0 || !order.status || !order.totalBdt || !order.orderDate) {
    return handover("data_problem", order, "handover_data");
  }
  const clean = order as CleanOrder;
  switch (input.intent.type) {
    case "cancel": return cancel(input, clean, refund);
    case "address_change": return changeAddress(input, clean);
    case "refund": return newRefund(input, clean);
    default: return handover("undo_cancel", order, "handover_order");
  }
}

/** An order whose status, total and date are all known. */
type CleanOrder = Order & { status: NonNullable<Order["status"]>; totalBdt: number; orderDate: string };

function orderStatus(input: DecisionInput, order: Order, refund: Refund | undefined): Decision {
  const reply: ReplyPart[] = [];
  const effects: Effect[] = [];
  if (order.status) {
    reply.push({ key: "order_status", orders: [order] });
  } else {
    reply.push({ key: "order_status_unknown", params: about(order) });
    effects.push({ type: "handover", reason: "data_problem", orderId: order.orderId });
  }
  if (refund) reply.push(refundStateReply(order, refund));
  if (order.status === "placed" || order.status === "packed" || order.status === "shipped") {
    const text = policyText(input.policy, "delivery_time", input.language);
    reply.push(text ? { key: "policy", text } : { key: "delivery_unknown" });
  }
  return { code: "order_status", orderId: order.orderId, effects, reply };
}

function cancel(input: DecisionInput, order: CleanOrder, refund: Refund | undefined): Decision {
  const { rules } = input.policy;
  const prepaid = order.payment !== "COD";
  if (order.status === "cancelled") {
    const reply: ReplyPart[] = [{ key: "already_cancelled", params: about(order) }];
    if (refund) reply.push(refundStateReply(order, refund));
    return answer("already_cancelled", order, reply);
  }
  const allowed = allows(prepaid ? rules.cancel.prepaid : rules.cancel.cod, order.status);
  if (allowed === "policy_silent") return handover("policy_silent", order, "handover_order");
  if (allowed === "no") {
    const text = policyText(input.policy, "cancellation", input.language);
    const reply: ReplyPart[] = [{ key: "cancel_too_late", orders: [order] }];
    if (text) reply.push({ key: "policy", text });
    return answer("cancel_not_allowed", order, reply);
  }

  const effects: Effect[] = [{ type: "cancel_order", orderId: order.orderId }];
  if (!prepaid) {
    return { code: "cancelled", orderId: order.orderId, effects, reply: [{ key: "cancelled", params: about(order) }] };
  }
  const automatic = order.totalBdt <= AUTO_REFUND_LIMIT_BDT;
  effects.push({
    type: "create_refund",
    orderId: order.orderId,
    amountBdt: order.totalBdt,
    state: automatic ? "approved" : "pending_approval",
    reasons: automatic
      ? ["prepaid_order_cancelled_before_shipping", "within_automatic_limit"]
      : ["prepaid_order_cancelled_before_shipping", "above_automatic_limit"],
    photoRequired: false,
  });
  return {
    code: automatic ? "cancelled_refund_automatic" : "cancelled_refund_needs_approval",
    orderId: order.orderId,
    effects,
    reply: [
      { key: "cancelled", params: about(order) },
      { key: automatic ? "refund_processing" : "refund_waiting", params: about(order) },
    ],
  };
}

function changeAddress(input: DecisionInput, order: CleanOrder): Decision {
  const allowed = allows(input.policy.rules.addressChange, order.status);
  if (allowed === "policy_silent") return handover("policy_silent", order, "handover_order");
  if (allowed === "no") {
    const text = policyText(input.policy, "address_change", input.language);
    const reply: ReplyPart[] = [{ key: "address_too_late", orders: [order] }];
    if (text) reply.push({ key: "policy", text });
    return answer("address_change_not_allowed", order, reply);
  }
  // The address must be the customer's own words, not something the model made up.
  const address = input.intent.new_address?.trim();
  if (!address || !normalise(address) || !normalise(input.text).includes(normalise(address))) {
    return answer("address_missing", order, [{ key: "address_needed", params: about(order) }]);
  }
  return {
    code: "address_changed",
    orderId: order.orderId,
    effects: [{ type: "change_address", orderId: order.orderId, address }],
    reply: [{ key: "address_changed", params: { ...about(order), address } }],
  };
}

function newRefund(input: DecisionInput, order: CleanOrder): Decision {
  const { rules } = input.policy;
  const reason = input.intent.refund_reason;
  const prepaid = order.payment !== "COD";

  if (order.status !== "delivered") {
    if (!prepaid) return answer("nothing_was_paid", order, [{ key: "refund_nothing_paid", params: about(order) }]);
    if (order.status === "cancelled") {
      // Cancelled before we existed: someone may have refunded it already.
      return requestApproval(order, ["cancelled_before_import", "check_not_refunded_already"], false);
    }
    if (reason === "not_received") return handover("not_received", order, "handover_order");
    if (allows(rules.cancel.prepaid, order.status) === "yes") {
      return answer("refund_needs_cancel", order, [{ key: "refund_cancel_first", params: about(order) }]);
    }
    return handover("refund_before_delivery", order, "handover_order");
  }
  if (reason === "not_received") return handover("not_received", order, "handover_order");

  const faulty = reason === "damaged" || reason === "expired" || reason === "wrong_item";
  if (!faulty && !rules.returns.accepted) {
    if (!reason || reason === "other") {
      return answer("refund_reason_needed", order, [{ key: "refund_ask_reason", params: about(order) }]);
    }
    const text = policyText(input.policy, "returns", input.language);
    return answer("returns_not_accepted", order, [
      { key: "refund_not_allowed", params: about(order) },
      ...(text ? [{ key: "policy", text } as const] : []),
    ]);
  }

  // Nothing in the export proves condition or delivery date, so every one of these goes to a person.
  const reasons: string[] = [faulty ? `reported_${reason}` : "return_requested"];
  if (order.totalBdt > AUTO_REFUND_LIMIT_BDT) reasons.push("above_automatic_limit");
  if (!prepaid) reasons.push("paid_in_cash_on_delivery");
  const days = returnWindowDays(rules, order);
  const hours = faulty ? rules.damaged.reportWithinHours : days === null ? null : days * 24;
  if (hours !== null) {
    reasons.push(windowConfirmed(order.orderDate, hours, input.askedAt) ? "window_confirmed" : "delivery_date_unknown");
  }
  return requestApproval(order, reasons, reason === "damaged" && rules.damaged.photoRequired);
}

function requestApproval(order: CleanOrder, reasons: string[], photoRequired: boolean): Decision {
  const reply: ReplyPart[] = [{ key: "refund_requested", params: about(order) }];
  if (photoRequired) reply.push({ key: "refund_photo" });
  return {
    code: "refund_needs_approval",
    orderId: order.orderId,
    effects: [{
      type: "create_refund", orderId: order.orderId, amountBdt: order.totalBdt,
      state: "pending_approval", reasons, photoRequired,
    }],
    reply,
  };
}

function existingRefund(order: Order, refund: Refund): Decision {
  if (refund.state === "rejected") return handover("refund_rejected_before", order, "handover_order");
  return answer("refund_already_exists", order, [refundStateReply(order, refund)]);
}

function refundStateReply(order: Order, refund: Refund): ReplyPart {
  const params = { ...about(order), amount: money(refund.amountBdt) };
  switch (refund.state) {
    case "pending_approval": return { key: "refund_waiting", params };
    case "approved":
    case "sending":
    case "unknown": return { key: "refund_processing", params };
    case "succeeded": return { key: "refund_done", params };
    case "needs_attention": return { key: "refund_attention", params };
    case "rejected": return { key: "refund_rejected", params };
  }
}

/** 6800 -> 6,800 */
const money = (amount: number | null) => amount?.toLocaleString("en-US") ?? "";

function about(order: Order): Record<string, string> {
  return { order: order.orderId, item: order.item, amount: money(order.totalBdt) };
}

function answer(code: string, order: Order | null, reply: ReplyPart[]): Decision {
  return { code, orderId: order?.orderId ?? null, effects: [], reply };
}

function handover(
  reason: HandoverReason,
  order: Order | null,
  key: "handover" | "handover_order" | "handover_data" | "no_policy",
): Decision {
  return {
    code: `handover_${reason}`,
    orderId: order?.orderId ?? null,
    effects: [{ type: "handover", reason, orderId: order?.orderId ?? null }],
    reply: [{ key, params: order ? about(order) : {} }],
  };
}

