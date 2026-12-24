import { setTimeout as sleep } from "node:timers/promises";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { normalisePhone } from "../core/phone.ts";
import { renderReply } from "../core/replies.ts";
import { guessLanguage } from "../core/text.ts";
import * as t from "../db/schema.ts";
import { errorText } from "../log.ts";
import type { Customer, Deps } from "./deps.ts";
import { takeTurn, takeTurns } from "./turn.ts";

export const eventSchema = z.object({
  event_id: z.string().regex(/^[\x21-\x7e]{1,100}$/, "must be 1 to 100 visible characters"),
  tenant: z.string().min(1).max(50),
  from: z.string().max(30),
  seq: z.number().int().min(1).max(2_000_000_000),
  sent_at: z.iso.datetime({ offset: true }),
  /** Postgres cannot store the NUL character, and no customer types it. */
  text: z.string().max(4_000).transform((s) => s.replaceAll("\u0000", "").trim()).pipe(z.string().min(1)),
});
export type IncomingEvent = z.infer<typeof eventSchema>;

export interface EventAnswer {
  event_id: string;
  /** done, handed_over: final. waiting: an earlier message is missing. working: not finished yet. */
  status: "done" | "handed_over" | "waiting" | "working";
  reply: string;
  actions: t.ActionTaken[];
  duplicate: boolean;
}

export class EventRefused extends Error {
  readonly httpStatus: number;
  constructor(httpStatus: number, message: string) {
    super(message);
    this.httpStatus = httpStatus;
  }
}

type MessageRow = typeof t.messages.$inferSelect;
const POLL_MS = 150;

/** Work that carries on after its webhook call was answered. Waited for when the process stops. */
const background = new Set<Promise<unknown>>();
function inBackground<T>(work: Promise<T>): Promise<T> {
  const tracked = work.catch((e) => console.error("turn failed:", errorText(e))).finally(() => background.delete(tracked));
  background.add(tracked);
  return work;
}
export const backgroundDone = () => Promise.allSettled(background);

/** Saves the event once, waits for its turn, and returns the reply. */
export async function handleEvent(deps: Deps, event: IncomingEvent): Promise<EventAnswer> {
  const phone = normalisePhone(event.from);
  if (!phone) throw new EventRefused(400, "from is not a Bangladeshi mobile number");
  const customer: Customer = { brand: event.tenant, phone };
  const { message, duplicate } = await save(deps, customer, event);
  return waitForAnswer(deps, customer, message, duplicate);
}

async function save({ db }: Deps, customer: Customer, event: IncomingEvent) {
  return db.transaction(async (tx) => {
    const known = await tx.$count(t.brands, eq(t.brands.id, customer.brand));
    if (!known) throw new EventRefused(400, "unknown tenant");
    await tx.insert(t.conversations).values(customer).onConflictDoNothing();
    const [added] = await tx.insert(t.messages).values({
      ...customer, eventId: event.event_id, seq: event.seq, sentAt: new Date(event.sent_at), text: event.text,
    }).onConflictDoNothing().returning();
    if (added) return { message: added, duplicate: false };

    const [first] = await tx.select().from(t.messages)
      .where(and(eq(t.messages.brand, customer.brand), eq(t.messages.eventId, event.event_id)));
    // The saved reply belongs to the phone that sent the first copy. Nobody else may read it by guessing an ID.
    if (first!.phone !== customer.phone) throw new EventRefused(409, "event_id was already used");
    if (first!.text !== event.text || first!.seq !== event.seq) {
      await tx.insert(t.decisions).values({
        ...customer, eventId: event.event_id, code: "event_id_reused_with_other_content", decidedBy: "code",
        inputs: { text: event.text, seq: event.seq }, result: { effects: [], note: "first reply returned" },
      });
    }
    return { message: first!, duplicate: true };
  });
}

async function waitForAnswer(deps: Deps, customer: Customer, first: MessageRow, duplicate: boolean): Promise<EventAnswer> {
  const { config } = deps;
  const started = Date.now();
  let message = first;
  while (message.status === "received") {
    const waited = Date.now() - started;
    if (waited >= config.EARLIER_MESSAGE_WAIT_MS && (await earlierMissing(deps, message))) {
      return notYet(message, "waiting", duplicate);
    }
    if (waited >= config.WEBHOOK_WAIT_MS) return notYet(message, "working", duplicate);

    // The turn may be for an earlier message. It keeps going even when we stop waiting for it.
    const turn = inBackground(takeTurn(deps, customer)).catch(() => "failed" as const);
    const result = await Promise.race([turn, sleep(config.WEBHOOK_WAIT_MS - waited, "slow" as const)]);
    if (result !== "processed") await sleep(POLL_MS);
    message = (await findMessage(deps, customer, message.eventId))!;
  }
  // A later message may have been waiting for this one.
  void inBackground(takeTurns(deps, customer)).catch(() => {});
  return finalAnswer(message, duplicate);
}

/** True when the customer's next message in order has not reached us at all. */
async function earlierMissing({ db }: Deps, message: MessageRow): Promise<boolean> {
  const { rows } = await db.execute(sql`
    select c.next_seq < min(m.seq) as missing
    from conversations c join messages m using (brand, phone)
    where c.brand = ${message.brand} and c.phone = ${message.phone} and m.status = 'received'
    group by c.next_seq`);
  return rows[0]?.missing === true;
}

async function findMessage({ db }: Deps, customer: Customer, eventId: string): Promise<MessageRow | undefined> {
  const [row] = await db.select().from(t.messages).where(and(
    eq(t.messages.brand, customer.brand), eq(t.messages.eventId, eventId), eq(t.messages.phone, customer.phone)));
  return row;
}

/** The current answer to an event, for a sender that was told to wait. Needs the phone it came from. */
export async function lookUpAnswer(deps: Deps, brand: string, eventId: string, from: string): Promise<EventAnswer | null> {
  const phone = normalisePhone(from);
  const message = phone && (await findMessage(deps, { brand, phone }, eventId));
  if (!message) return null;
  if (message.status !== "received") return finalAnswer(message, true);
  return notYet(message, (await earlierMissing(deps, message)) ? "waiting" : "working", true);
}

function finalAnswer(message: MessageRow, duplicate: boolean): EventAnswer {
  return {
    event_id: message.eventId, status: message.status as "done" | "handed_over",
    reply: message.reply!, actions: message.actions!, duplicate,
  };
}

function notYet(message: MessageRow, status: "waiting" | "working", duplicate: boolean): EventAnswer {
  const key = status === "waiting" ? "waiting_for_earlier" : "still_working";
  return {
    event_id: message.eventId, status, duplicate, actions: [],
    reply: renderReply([{ key }], guessLanguage(message.text)),
  };
}

/** Finds messages left behind by a crash, or waiting for one that never came, and answers them. */
export async function sweepMessages(deps: Deps): Promise<number> {
  const { rows } = await deps.db.execute(sql`
    select distinct m.brand, m.phone from messages m join conversations c using (brand, phone)
    where m.status = 'received' and m.received_at < now() - interval '5 seconds'
      and (c.lease_until is null or c.lease_until < now())`);
  const results = await Promise.allSettled(rows.map((r) => takeTurns(deps, r as unknown as Customer)));
  for (const r of results) if (r.status === "rejected") console.error("sweep failed:", errorText(r.reason));
  return rows.length;
}
