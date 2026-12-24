import type { Intent } from "./interpretation.ts";
import { normalise, orderIdsIn } from "./text.ts";
import type { Order } from "./types.ts";

export type FoundOrder =
  | { kind: "found"; order: Order; how: "typed_id" | "item" | "only_order" | "last_mentioned" }
  | { kind: "not_found"; orderId: string }
  | { kind: "ask"; choices: Order[] }
  | { kind: "no_orders" };

/**
 * Works out which order a request is about. `orders` holds only this
 * customer's orders for this brand, so nothing else can ever be found.
 *
 * An ID counts only if the customer typed it. An ID that the model produced by
 * itself is ignored, and the item name or the customer's only order is used.
 */
export function findOrder(
  intent: Pick<Intent, "type" | "order_id" | "item">,
  text: string,
  orders: Order[],
  lastOrderId: string | null,
): FoundOrder {
  const typed = orderIdsIn(text);
  const suggested = intent.order_id ? orderIdsIn(intent.order_id)[0] : undefined;
  const orderId = typed.length === 1 ? typed[0] : typed.find((id) => id === suggested);

  if (orderId) {
    const order = orders.find((o) => o.orderId === orderId);
    // The same answer whether the order belongs to someone else or does not exist.
    return order ? { kind: "found", order, how: "typed_id" } : { kind: "not_found", orderId };
  }
  if (orders.length === 0) return { kind: "no_orders" };
  if (typed.length > 1) return { kind: "ask", choices: orders };

  if (intent.item) {
    const wanted = normalise(intent.item);
    const matches = wanted ? orders.filter((o) => normalise(o.item).includes(wanted)) : [];
    if (matches.length === 1) return { kind: "found", order: matches[0]!, how: "item" };
    if (matches.length > 1) return { kind: "ask", choices: matches };
    return { kind: "ask", choices: orders };
  }
  if (orders.length === 1) return { kind: "found", order: orders[0]!, how: "only_order" };

  // Changing the wrong order cannot be undone by apologising, so cancel and address change always ask.
  const last = orders.find((o) => o.orderId === lastOrderId);
  if (last && (intent.type === "order_status" || intent.type === "refund")) {
    return { kind: "found", order: last, how: "last_mentioned" };
  }
  return { kind: "ask", choices: orders };
}
