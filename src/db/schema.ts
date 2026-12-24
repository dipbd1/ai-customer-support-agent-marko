import { sql } from "drizzle-orm";
import {
  bigserial, boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgTable,
  primaryKey, text, timestamp, unique, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";
import type { PolicyRules, PolicyTexts } from "../core/policy.ts";
import type { DataIssue, OrderStatus, Payment, RefundState } from "../core/types.ts";

const time = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const brands = pgTable("brands", {
  id: text().primaryKey(),
  name: text().notNull(),
});

export const orders = pgTable("orders", {
  brand: text().notNull().references(() => brands.id),
  orderId: text("order_id").notNull(),
  phone: text().notNull(),
  item: text().notNull(),
  qty: integer().notNull(),
  totalBdt: integer("total_bdt"),
  orderDate: date("order_date", { mode: "string" }),
  status: text().$type<OrderStatus>(),
  payment: text().$type<Payment>().notNull(),
  dataIssues: jsonb("data_issues").$type<DataIssue[]>().notNull(),
  deliveryAddress: text("delivery_address"),
  cancelledByAgent: boolean("cancelled_by_agent").notNull().default(false),
  sourceLine: integer("source_line").notNull(),
  updatedAt: time("updated_at").notNull().defaultNow(),
}, (t) => [
  // The same order ID exists in more than one brand, so the ID alone is never a key.
  primaryKey({ columns: [t.brand, t.orderId] }),
  index("orders_customer").on(t.brand, t.phone),
  check("orders_total_positive", sql`${t.totalBdt} > 0`),
  check("orders_status", sql`${t.status} in ('placed','packed','shipped','delivered','cancelled')`),
]);

export const importIssues = pgTable("import_issues", {
  id: bigserial({ mode: "number" }).primaryKey(),
  line: integer().notNull(),
  brand: text().notNull(),
  orderId: text("order_id").notNull(),
  field: text().notNull(),
  result: text().$type<"fixed" | "rejected" | "undecided">().notNull(),
  before: text().notNull(),
  after: text(),
  note: text().notNull(),
});

/** One row per customer and brand: whose turn it is, and which message comes next. */
export const conversations = pgTable("conversations", {
  brand: text().notNull().references(() => brands.id),
  phone: text().notNull(),
  nextSeq: integer("next_seq").notNull().default(1),
  leaseToken: uuid("lease_token"),
  leaseUntil: time("lease_until"),
  lastOrderId: text("last_order_id"),
}, (t) => [primaryKey({ columns: [t.brand, t.phone] })]);

export interface ActionTaken {
  type: "cancel_order" | "change_address" | "refund" | "handover";
  order_id: string | null;
  state?: string;
  amount_bdt?: number;
  reason?: string;
}

export const messages = pgTable("messages", {
  brand: text().notNull(),
  eventId: text("event_id").notNull(),
  phone: text().notNull(),
  seq: integer().notNull(),
  sentAt: time("sent_at").notNull(),
  receivedAt: time("received_at").notNull().defaultNow(),
  text: text().notNull(),
  /** How often a worker started on it. Stops one bad message blocking a customer forever. */
  attempts: integer().notNull().default(0),
  status: text().$type<"received" | "done" | "handed_over">().notNull().default("received"),
  language: text(),
  reply: text(),
  actions: jsonb().$type<ActionTaken[]>(),
  finishedAt: time("finished_at"),
}, (t) => [
  primaryKey({ columns: [t.brand, t.eventId] }),
  foreignKey({ columns: [t.brand, t.phone], foreignColumns: [conversations.brand, conversations.phone] }),
  index("messages_unfinished").on(t.brand, t.phone, t.seq).where(sql`status = 'received'`),
  index("messages_customer").on(t.brand, t.phone, t.finishedAt),
]);

export const refunds = pgTable("refunds", {
  id: uuid().primaryKey().defaultRandom(),
  brand: text().notNull(),
  orderId: text("order_id").notNull(),
  phone: text().notNull(),
  amountBdt: integer("amount_bdt").notNull(),
  state: text().$type<RefundState>().notNull(),
  /** refund:{brand}:{order}. Fixed when the refund is created and sent with every payment attempt. */
  idempotencyKey: text("idempotency_key").notNull(),
  reasons: jsonb().$type<string[]>().notNull(),
  photoRequired: boolean("photo_required").notNull().default(false),
  photoSeen: boolean("photo_seen").notNull().default(false),
  eventId: text("event_id").notNull(),
  policyVersion: integer("policy_version").notNull(),
  createdAt: time("created_at").notNull().defaultNow(),
  decidedBy: text("decided_by"),
  decidedAt: time("decided_at"),
  attempts: integer().notNull().default(0),
  nextAttemptAt: time("next_attempt_at").notNull().defaultNow(),
  /** When the provider was first called. Used to tell whether it has lost records since. */
  firstSentAt: time("first_sent_at"),
  leaseToken: uuid("lease_token"),
  leaseUntil: time("lease_until"),
  /** A person checked the provider and accepted a retry although its records looked lost. */
  retryCleared: boolean("retry_cleared").notNull().default(false),
  providerRefundId: text("provider_refund_id"),
  lastError: text("last_error"),
  updatedAt: time("updated_at").notNull().defaultNow(),
}, (t) => [
  // Rule: one refund per brand and order, whatever the code above does.
  unique("refunds_one_per_order").on(t.brand, t.orderId),
  unique("refunds_idempotency_key").on(t.idempotencyKey),
  foreignKey({ columns: [t.brand, t.orderId], foreignColumns: [orders.brand, orders.orderId] }),
  index("refunds_state").on(t.state, t.nextAttemptAt),
  check("refunds_amount_positive", sql`${t.amountBdt} > 0`),
  check("refunds_state_valid", sql`${t.state} in ('pending_approval','approved','sending','unknown','succeeded','rejected','needs_attention')`),
  // Above BDT 2,000 no refund can leave the waiting state without a named person.
  check("refunds_large_need_person", sql`${t.amountBdt} <= 2000 or ${t.state} = 'pending_approval' or coalesce(${t.decidedBy}, '') like 'user:%'`),
]);

export const handovers = pgTable("handovers", {
  id: uuid().primaryKey().defaultRandom(),
  brand: text().notNull().references(() => brands.id),
  phone: text().notNull(),
  reason: text().notNull(),
  orderId: text("order_id"),
  eventId: text("event_id").notNull(),
  createdAt: time("created_at").notNull().defaultNow(),
  /** The last message that asked for the same thing. */
  lastEventId: text("last_event_id").notNull(),
  timesAsked: integer("times_asked").notNull().default(1),
  closedBy: text("closed_by"),
  closedAt: time("closed_at"),
  closeNote: text("close_note"),
}, (t) => [
  uniqueIndex("handovers_one_open").on(t.brand, t.phone, t.reason, sql`coalesce(order_id, '')`).where(sql`closed_at is null`),
]);

export const policies = pgTable("policies", {
  brand: text().notNull().references(() => brands.id),
  version: integer().notNull(),
  effectiveFrom: time("effective_from").notNull(),
  rules: jsonb().$type<PolicyRules>().notNull(),
  texts: jsonb().$type<PolicyTexts>().notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: time("created_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.brand, t.version] })]);

/** The audit trail. The application may add and read rows, never change them. */
export const decisions = pgTable("decisions", {
  id: bigserial({ mode: "number" }).primaryKey(),
  at: time("at").notNull().default(sql`clock_timestamp()`),
  brand: text().notNull(),
  phone: text(),
  eventId: text("event_id"),
  orderId: text("order_id"),
  refundId: uuid("refund_id"),
  /** What was decided, such as "refund_needs_approval" or "refund_approved". */
  code: text().notNull(),
  /** "code", "user:<name>" or "payment_provider". */
  decidedBy: text("decided_by").notNull(),
  policyVersion: integer("policy_version"),
  inputs: jsonb().$type<Record<string, unknown>>().notNull(),
  result: jsonb().$type<Record<string, unknown>>().notNull(),
}, (t) => [
  index("decisions_event").on(t.brand, t.eventId),
  index("decisions_order").on(t.brand, t.orderId),
]);

export const modelCalls = pgTable("model_calls", {
  id: bigserial({ mode: "number" }).primaryKey(),
  at: time("at").notNull().defaultNow(),
  brand: text().notNull(),
  eventId: text("event_id").notNull(),
  provider: text().notNull(),
  model: text().notNull(),
  ok: boolean().notNull(),
  error: text(),
  latencyMs: integer("latency_ms").notNull(),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  costUsd: numeric("cost_usd", { precision: 12, scale: 8, mode: "number" }).notNull().default(0),
}, (t) => [index("model_calls_event").on(t.brand, t.eventId)]);

export const users = pgTable("users", {
  id: uuid().primaryKey().defaultRandom(),
  username: text().notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  /** The only brands this person can see or decide for. */
  brands: jsonb().$type<string[]>().notNull(),
});

export const sessions = pgTable("sessions", {
  /** SHA-256 of the cookie value, so a leaked table cannot be used to log in. */
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: time("expires_at").notNull(),
});
