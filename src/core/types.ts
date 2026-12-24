export type Language = "en" | "bn" | "banglish";
export type OrderStatus = "placed" | "packed" | "shipped" | "delivered" | "cancelled";
export type Payment = "bKash" | "card" | "COD";

/** Why an order cannot be acted on automatically. Set by the import. */
export type DataIssue = "status_missing" | "total_invalid" | "date_invalid" | "duplicate_conflict";

export interface Order {
  brand: string;
  orderId: string;
  phone: string;
  item: string;
  qty: number;
  /** null when the export held an impossible value. */
  totalBdt: number | null;
  /** YYYY-MM-DD, or null when the export held an impossible date. */
  orderDate: string | null;
  status: OrderStatus | null;
  payment: Payment;
  dataIssues: DataIssue[];
  /** True when this system cancelled the order, so we know nobody refunded it before us. */
  cancelledByAgent: boolean;
}

export type RefundState =
  | "pending_approval" // waits for a person
  | "approved" // safe to send, job saved with it
  | "sending" // one worker holds the lease
  | "unknown" // the money may have moved; check, then retry with the same key
  | "succeeded" // the provider confirmed it
  | "rejected" // a person said no; final
  | "needs_attention"; // automatic work has stopped; a person decides

export interface Refund {
  orderId: string;
  amountBdt: number;
  state: RefundState;
}

/** Refunds above this always wait for a person. A client requirement, so no brand policy can raise it. */
export const AUTO_REFUND_LIMIT_BDT = 2000;
