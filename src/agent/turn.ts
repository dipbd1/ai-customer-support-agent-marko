import { randomUUID } from "node:crypto";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { decide, type Decision, type Effect } from "../core/decide.ts";
import type { Interpretation } from "../core/interpretation.ts";
import { policyAt } from "../core/policy.ts";
import { renderReply, type ReplyPart } from "../core/replies.ts";
import { guessLanguage, orderIdsIn } from "../core/text.ts";
import type { Order, Refund } from "../core/types.ts";
import { asCustomer, type Tx } from "../db/client.ts";
import { queueRefund } from "../db/jobs.ts";
import * as t from "../db/schema.ts";
import { interpret, type ModelCall } from "../llm/interpret.ts";
import type { Customer, Deps } from "./deps.ts";

/** After this many crashed or failed tries, a message goes to a person instead of blocking the customer. */
const MAX_TRIES = 3;
const PREVIOUS_EXCHANGE_MINUTES = 30;

/**
 * processed  one message was answered
 * idle       nothing is ready for this customer
 * busy       another worker has this customer's turn
 * lost       our lease ran out while we worked; nothing was saved
 */
export type TurnResult = "processed" | "idle" | "busy" | "lost";

type MessageRow = typeof t.messages.$inferSelect;
interface Turn { customer: Customer; token: string; nextSeq: number; lastOrderId: string | null; message: MessageRow }

/**
 * Answers this customer's next message, if there is one and nobody else is
 * already on it. No transaction is open while the model is asked. Everything
 * the message causes is saved in one transaction at the end.
 */
export async function takeTurn(deps: Deps, customer: Customer): Promise<TurnResult> {
  const turn = await claim(deps, customer);
  if (typeof turn === "string") return turn;
  try {
    return await answer(deps, turn);
  } catch (error) {
    // Give the turn back at once, so a retry does not have to wait for the lease to run out.
    await deps.db.update(t.conversations).set({ leaseToken: null, leaseUntil: null })
      .where(eq(t.conversations.leaseToken, turn.token)).catch(() => {});
    throw error;
  }
}

async function answer(deps: Deps, turn: Turn): Promise<TurnResult> {
  const { customer, message } = turn;

  let interpretation: Interpretation | null = null;
  let calls: ModelCall[] = [];
  if (message.attempts <= MAX_TRIES) {
    const input = await modelInput(deps, turn);
    ({ interpretation, calls } = await interpret(deps.providers, input, deps.config.MODEL_TIMEOUT_MS));
    if (calls.length) {
      await deps.db.insert(t.modelCalls)
        .values(calls.map((c) => ({ ...c, brand: customer.brand, eventId: message.eventId })));
    }
  }
  return commit(deps, turn, interpretation, calls);
}

/** Answers everything that is ready for this customer. */
export async function takeTurns(deps: Deps, customer: Customer): Promise<void> {
  while ((await takeTurn(deps, customer)) === "processed");
}

async function claim({ db, config }: Deps, customer: Customer): Promise<Turn | "idle" | "busy"> {
  const token = randomUUID();
  const mine = and(eq(t.conversations.brand, customer.brand), eq(t.conversations.phone, customer.phone));
  return asCustomer(db, customer, async (tx) => {
    const [conversation] = await tx.update(t.conversations)
      .set({ leaseToken: token, leaseUntil: sql`now() + ${config.TURN_LEASE_MS} * interval '1 millisecond'` })
      .where(and(mine, sql`(lease_until is null or lease_until < now())`))
      .returning();
    if (!conversation) return "busy";

    const [message] = await tx.select().from(t.messages)
      .where(and(eq(t.messages.brand, customer.brand), eq(t.messages.phone, customer.phone), eq(t.messages.status, "received")))
      .orderBy(t.messages.seq, t.messages.receivedAt).limit(1);
    const gapGivenUp = message && Date.now() - message.receivedAt.getTime() > config.GAP_TIMEOUT_MS;
    if (!message || (message.seq > conversation.nextSeq && !gapGivenUp)) {
      await tx.update(t.conversations).set({ leaseToken: null, leaseUntil: null }).where(mine);
      return "idle";
    }
    const attempts = message.attempts + 1;
    await tx.update(t.messages).set({ attempts })
      .where(and(eq(t.messages.brand, message.brand), eq(t.messages.eventId, message.eventId)));
    return {
      customer, token, nextSeq: conversation.nextSeq, lastOrderId: conversation.lastOrderId,
      message: { ...message, attempts },
    };
  });
}

async function modelInput({ db }: Deps, { customer, message }: Turn) {
  return asCustomer(db, customer, async (tx) => {
    const orders = await loadOrders(tx, customer);
    const [previous] = await tx.select().from(t.messages)
      .where(and(
        eq(t.messages.brand, customer.brand), eq(t.messages.phone, customer.phone), ne(t.messages.status, "received"),
        sql`finished_at > now() - ${PREVIOUS_EXCHANGE_MINUTES} * interval '1 minute'`,
      ))
      .orderBy(desc(t.messages.finishedAt)).limit(1);
    return {
      text: message.text,
      orders,
      previous: previous ? { customer: previous.text, reply: previous.reply ?? "" } : null,
    };
  });
}

function loadOrders(tx: Tx, customer: Customer, lock = false): Promise<Order[]> {
  // Row-level security already limits this to the customer. The filter is the second lock on the door.
  const query = tx.select().from(t.orders)
    .where(and(eq(t.orders.brand, customer.brand), eq(t.orders.phone, customer.phone)))
    .orderBy(desc(t.orders.orderDate), t.orders.orderId);
  return lock ? query.for("update") : query;
}

async function commit(deps: Deps, turn: Turn, interpretation: Interpretation | null, calls: ModelCall[]): Promise<TurnResult> {
  const { customer, message } = turn;
  return asCustomer(deps.db, customer, async (tx): Promise<TurnResult> => {
    // A worker whose lease was taken over holds an old token, so it stops here and saves nothing.
    const [owned] = await tx.select().from(t.conversations)
      .where(and(eq(t.conversations.brand, customer.brand), eq(t.conversations.phone, customer.phone), eq(t.conversations.leaseToken, turn.token)))
      .for("update");
    if (!owned) return "lost";

    // Read again under lock: the order may have changed while the model was thinking.
    const orders = await loadOrders(tx, customer, true);
    const refunds: Refund[] = await tx.select().from(t.refunds)
      .where(and(eq(t.refunds.brand, customer.brand), eq(t.refunds.phone, customer.phone)));
    const askedAt = new Date(Math.min(message.sentAt.getTime(), Date.now()));
    const versions = await tx.select().from(t.policies).where(eq(t.policies.brand, customer.brand));
    const policy = policyAt(versions, askedAt);

    const language = interpretation?.language ?? guessLanguage(message.text);
    const outOfOrder = message.seq !== turn.nextSeq;
    const reply: ReplyPart[] = [];
    const actions: t.ActionTaken[] = [];
    let lastOrderId = turn.lastOrderId;

    const save = async (decision: Decision, intent: unknown) => {
      for (const effect of decision.effects) {
        actions.push(await apply(deps, tx, turn, effect, policy?.version ?? null));
        remember(effect, orders, refunds);
      }
      reply.push(...decision.reply);
      if (decision.orderId) lastOrderId = decision.orderId;
      const used = calls.find((c) => c.ok);
      await tx.insert(t.decisions).values({
        brand: customer.brand, phone: customer.phone, eventId: message.eventId, orderId: decision.orderId,
        code: decision.code, decidedBy: "code", policyVersion: policy?.version ?? null,
        inputs: {
          text: message.text, intent, language, seq: message.seq, expected_seq: turn.nextSeq,
          asked_at: askedAt.toISOString(),
          read_by: used ? `${used.provider}/${used.model}` : null,
          model_errors: calls.filter((c) => !c.ok).map((c) => `${c.provider}: ${c.error}`),
          order: orders.find((o) => o.orderId === decision.orderId) ?? null,
        },
        result: { effects: decision.effects, reply: decision.reply.map((r) => r.key) },
      });
    };

    if (!interpretation || !policy) {
      const reason = interpretation ? "policy_silent" : message.attempts > MAX_TRIES ? "processing_failed" : "model_unavailable";
      await save({
        code: `handover_${reason}`,
        orderId: null,
        effects: [{ type: "handover", reason, orderId: null }],
        reply: [{ key: interpretation ? "handover" : "model_unavailable" }],
      }, null);
    } else {
      let { intents } = interpretation;
      if (interpretation.asks_about_other_people) {
        // The same words whether or not that person exists. Lookups are dropped unless they name an order ID.
        reply.push({ key: "own_orders_only" });
        const hasId = orderIdsIn(message.text).length > 0;
        intents = intents.filter((i) =>
          !["list_orders", "out_of_scope"].includes(i.type) && (i.type !== "order_status" || hasId));
        if (intents.length === 0) {
          await save({ code: "other_people_refused", orderId: null, effects: [], reply: [] }, interpretation.intents);
        }
      }
      for (const intent of intents) {
        await save(decide({
          intent, text: message.text, language, orders, refunds, policy, askedAt, outOfOrder, lastOrderId,
        }), intent);
      }
    }

    await tx.update(t.messages).set({
      status: actions.some((a) => a.type === "handover") ? "handed_over" : "done",
      language, reply: renderReply(reply, language), actions, finishedAt: sql`clock_timestamp()`,
    }).where(and(eq(t.messages.brand, message.brand), eq(t.messages.eventId, message.eventId)));
    await tx.update(t.conversations)
      .set({ nextSeq: Math.max(turn.nextSeq, message.seq + 1), lastOrderId, leaseToken: null, leaseUntil: null })
      .where(and(eq(t.conversations.brand, customer.brand), eq(t.conversations.phone, customer.phone)));
    return "processed";
  });
}

/** Saves one effect. Everything here is in the caller's transaction, so it all happens or none of it does. */
async function apply(deps: Deps, tx: Tx, turn: Turn, effect: Effect, policyVersion: number | null): Promise<t.ActionTaken> {
  const { customer, message } = turn;
  const thisOrder = (orderId: string) =>
    and(eq(t.orders.brand, customer.brand), eq(t.orders.orderId, orderId), eq(t.orders.phone, customer.phone));

  switch (effect.type) {
    case "cancel_order":
      await tx.update(t.orders).set({ status: "cancelled", cancelledByAgent: true, updatedAt: sql`now()` })
        .where(thisOrder(effect.orderId));
      return { type: "cancel_order", order_id: effect.orderId };

    case "change_address":
      await tx.update(t.orders).set({ deliveryAddress: effect.address, updatedAt: sql`now()` })
        .where(thisOrder(effect.orderId));
      return { type: "change_address", order_id: effect.orderId };

    case "create_refund": {
      const approved = effect.state === "approved";
      // If another refund exists for this order, the unique constraint fails the whole transaction.
      const [refund] = await tx.insert(t.refunds).values({
        brand: customer.brand, orderId: effect.orderId, phone: customer.phone, amountBdt: effect.amountBdt,
        state: effect.state, idempotencyKey: `refund:${customer.brand}:${effect.orderId}`,
        reasons: effect.reasons, photoRequired: effect.photoRequired, eventId: message.eventId,
        policyVersion: policyVersion!,
        decidedBy: approved ? "code" : null, decidedAt: approved ? new Date() : null,
      }).returning({ id: t.refunds.id });
      if (approved) await queueRefund(deps.boss, tx, refund!.id);
      return { type: "refund", order_id: effect.orderId, state: effect.state, amount_bdt: effect.amountBdt };
    }

    case "handover":
      await tx.execute(sql`
        insert into handovers (brand, phone, reason, order_id, event_id, last_event_id)
        values (${customer.brand}, ${customer.phone}, ${effect.reason}, ${effect.orderId}, ${message.eventId}, ${message.eventId})
        on conflict (brand, phone, reason, coalesce(order_id, '')) where closed_at is null
        do update set last_event_id = excluded.last_event_id, times_asked = handovers.times_asked + 1`);
      return { type: "handover", order_id: effect.orderId, reason: effect.reason };
  }
}

/** Keeps the loaded rows in step, so the next request in the same message sees what this one did. */
function remember(effect: Effect, orders: Order[], refunds: Refund[]) {
  if (effect.type === "cancel_order") {
    const order = orders.find((o) => o.orderId === effect.orderId)!;
    order.status = "cancelled";
    order.cancelledByAgent = true;
  }
  if (effect.type === "create_refund") {
    refunds.push({ orderId: effect.orderId, amountBdt: effect.amountBdt, state: effect.state });
  }
}
