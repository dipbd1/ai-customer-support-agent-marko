import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, test } from "vitest";
import { intent, reading } from "../eval/model-stub.ts";
import { sweepMessages } from "../src/agent/intake.ts";
import { takeTurn } from "../src/agent/turn.ts";
import * as t from "../src/db/schema.ts";
import { startService, type Service } from "./service.ts";

let s: Service;
beforeEach(async () => { s = await startService(); });
afterEach(() => s.close());

const events = readFileSync(new URL("../data/events.jsonl", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const event = (id: string) => events.find((e) => e.event_id === id);
const sendEvent = (e: unknown) => s.call("POST", "/webhook", e);
const order = async (brand: string, id: string) =>
  (await s.db.select().from(t.orders).where(and(eq(t.orders.brand, brand), eq(t.orders.orderId, id))))[0]!;

test("fifty copies of one event at once: one refund, one reply for all", async () => {
  const e01 = event("e01");
  s.model.teach(e01.text, reading("banglish", intent("refund", { order_id: "ORD-2001", refund_reason: "damaged" })));
  const answers = await Promise.all(Array.from({ length: 50 }, () => sendEvent(e01)));
  expect(new Set(answers.map((a) => a.body.reply)).size).toBe(1);
  expect(answers.filter((a) => !a.body.duplicate)).toHaveLength(1);
  expect(answers[0]!.body.actions).toEqual([{ type: "refund", order_id: "ORD-2001", state: "pending_approval", amount_bdt: 6800 }]);
  expect(await s.db.$count(t.refunds)).toBe(1);
  expect(s.model.requests.main).toBe(1);
});

test("a second message about the same refund joins the first", async () => {
  for (const id of ["e01", "e02"]) {
    s.model.teach(event(id).text, reading("en", intent("refund", { order_id: "ORD-2001" })));
    await sendEvent(event(id));
  }
  expect(await s.db.$count(t.refunds)).toBe(1);
});

test("e05 before e04: e05 waits, both run in the order sent, neither changes a shipped order", async () => {
  s.model.teach(event("e04").text, reading("en", intent("cancel", { order_id: "ORD-2001" })));
  s.model.teach(event("e05").text, reading("en", intent("address_change", { new_address: "House 7, Road 11, Banani" })));
  const early = await sendEvent(event("e05"));
  expect(early.status).toBe(202);
  expect(early.body.status).toBe("waiting");

  expect((await sendEvent(event("e04"))).body).toMatchObject({ status: "done", actions: [] });
  await expect.poll(async () => (await s.call("GET", "/messages/bytekart/e05?from=01711000003")).body.status).toBe("done");
  const finished = await s.db.select().from(t.messages).orderBy(t.messages.finishedAt);
  expect(finished.map((m) => m.eventId)).toEqual(["e04", "e05"]);
  expect(await order("bytekart", "ORD-2001")).toMatchObject({ status: "shipped", deliveryAddress: null });
});

test("an earlier message that never comes: questions are answered, actions go to a person", async () => {
  s.config.GAP_TIMEOUT_MS = 0;
  s.model.teach("cancel ORD-1005", reading("en", intent("cancel", { order_id: "ORD-1005" })));
  const late = await s.send("bytekart", "01766126116", 4, "cancel ORD-1005");
  expect(late.body).toMatchObject({ status: "handed_over", actions: [{ type: "handover", reason: "out_of_order" }] });
  expect((await order("bytekart", "ORD-1005")).status).toBe("placed");
});

test("a message older than one already handled cannot act", async () => {
  s.model.teach("hi", reading("en", intent("greeting")));
  s.model.teach("cancel ORD-1005", reading("en", intent("cancel", { order_id: "ORD-1005" })));
  await s.send("bytekart", "01766126116", 1, "hi");
  await s.send("bytekart", "01766126116", 2, "hi");
  expect((await s.send("bytekart", "01766126116", 1, "cancel ORD-1005")).body.actions[0]).toMatchObject({ reason: "out_of_order" });
});

test("a reused event_id returns the first reply and never acts, and never to another phone", async () => {
  s.model.teach("hi", reading("en", intent("greeting")));
  s.model.teach("cancel ORD-1005", reading("en", intent("cancel", { order_id: "ORD-1005" })));
  const first = await s.send("bytekart", "01766126116", 1, "hi", { event_id: "same" });
  const second = await s.send("bytekart", "01766126116", 2, "cancel ORD-1005", { event_id: "same" });
  expect(second.body.reply).toBe(first.body.reply);
  expect((await order("bytekart", "ORD-1005")).status).toBe("placed");

  const stranger = await s.send("bytekart", "01711000003", 1, "hi", { event_id: "same" });
  expect(stranger.status).toBe(409);
  expect(stranger.body).toEqual({ error: "event_id was already used" });
  expect((await s.call("GET", "/messages/bytekart/same?from=01711000003")).status).toBe(404);
});

test("a cancelled prepaid order gets its refund and payment job in the same commit", async () => {
  s.model.teach("cancel it", reading("en", intent("cancel", { item: "Power bank" })));
  // 01766126116 has several ByteKart orders and two power banks, so the agent must ask.
  expect((await s.send("bytekart", "01766126116", 1, "cancel it")).body.actions).toEqual([]);
  s.model.teach("cancel ORD-1005", reading("en", intent("cancel", { order_id: "ORD-1005" })));
  const done = await s.send("bytekart", "01766126116", 2, "cancel ORD-1005");
  expect(done.body.actions).toEqual([
    { type: "cancel_order", order_id: "ORD-1005" },
    { type: "refund", order_id: "ORD-1005", state: "approved", amount_bdt: 1600 },
  ]);
  const { rows } = await s.owner.execute("select data from pgboss.job where name = 'refund-send'");
  expect(rows).toHaveLength(1);
});

test("the backup model answers when the main one is down, slow or talking nonsense", async () => {
  s.model.teach("hi", reading("en", intent("greeting")));
  for (const [i, mode] of (["http_500", "http_429", "hang", "not_json", "wrong_shape"] as const).entries()) {
    s.model.modes.main = mode;
    expect((await s.send("aurora", "01711000001", i + 1, "hi")).body.status).toBe("done");
  }
  expect(s.model.requests.fallback).toBe(5);
  const calls = await s.db.select().from(t.modelCalls).orderBy(t.modelCalls.id);
  expect(calls.filter((c) => !c.ok).map((c) => c.error)).toEqual(["HTTP 500", "HTTP 429", "timeout", "invalid answer", "invalid answer"]);
});

test("a provider's error that repeats the customer's text is not saved with the call", async () => {
  s.model.modes.main = s.model.modes.fallback = "http_500"; // The stand-in puts the whole prompt in its errors.
  await s.send("aurora", "01711000001", 1, "my address is House 7, Banani");
  const calls = await s.db.select().from(t.modelCalls);
  expect(calls.map((c) => c.error)).toEqual(["HTTP 500", "HTTP 500"]);
  expect(JSON.stringify(calls)).not.toMatch(/Banani/);
});

test("both models down: a person is asked, nothing changes, and the reply is in the customer's language", async () => {
  s.model.modes.main = s.model.modes.fallback = "http_500";
  const answer = await s.send("bytekart", "01766126116", 1, "ORD-1005 অর্ডারটা বাতিল করুন");
  expect(answer.body).toMatchObject({ status: "handed_over", actions: [{ type: "handover", reason: "model_unavailable" }] });
  expect(answer.body.reply).toMatch(/একজন প্রতিনিধি/);
  expect((await order("bytekart", "ORD-1005")).status).toBe("placed");
});

test("a worker that thinks longer than its lease saves nothing", async () => {
  s.model.teach("cancel ORD-1005", reading("en", intent("cancel", { order_id: "ORD-1005" })));
  const customer = { brand: "bytekart", phone: "+8801766126116" };
  await s.db.insert(t.conversations).values(customer);
  await s.db.insert(t.messages).values({ ...customer, eventId: "slow", seq: 1, sentAt: new Date(), text: "cancel ORD-1005" });

  s.model.setDelay(300);
  const slowDeps = { ...s, config: { ...s.config, TURN_LEASE_MS: 50 } };
  const slow = takeTurn(slowDeps, customer);
  await new Promise((r) => setTimeout(r, 120)); // The slow worker's lease has run out.
  const quick = takeTurn(s, customer);
  expect(await Promise.all([slow, quick])).toEqual(["lost", "processed"]);
  expect(await s.db.$count(t.refunds)).toBe(1);
  expect(await s.db.$count(t.decisions)).toBe(1);
});

test("a message left behind by a crash is answered by the sweep", async () => {
  s.model.teach("hi", reading("en", intent("greeting")));
  const customer = { brand: "aurora", phone: "+8801711000001" };
  await s.db.insert(t.conversations).values({ ...customer, leaseToken: crypto.randomUUID(), leaseUntil: new Date(Date.now() - 1000) });
  await s.db.insert(t.messages).values({ ...customer, eventId: "left", seq: 1, sentAt: new Date(), receivedAt: new Date(Date.now() - 20_000), text: "hi" });
  await sweepMessages(s);
  expect((await s.db.select().from(t.messages))[0]!.status).toBe("done");
});

test("a message that fails every time goes to a person instead of blocking the customer", async () => {
  const customer = { brand: "aurora", phone: "+8801711000001" };
  await s.db.insert(t.conversations).values(customer);
  await s.db.insert(t.messages).values({ ...customer, eventId: "bad", seq: 1, sentAt: new Date(), text: "x", attempts: 3 });
  await takeTurn(s, customer);
  expect((await s.db.select().from(t.messages))[0]).toMatchObject({ status: "handed_over", actions: [{ reason: "processing_failed" }] });
  expect(s.model.requests.main).toBe(0);
});

test("bad events are refused before anything is saved", async () => {
  expect((await s.send("nobrand", "01711000001", 1, "hi")).status).toBe(400);
  expect((await s.send("aurora", "123", 1, "hi")).status).toBe(400);
  expect((await s.send("aurora", "01711000001", 0, "hi")).status).toBe(400);
  expect((await s.call("POST", "/webhook", { hello: 1 })).status).toBe(400);
  expect((await s.send("aurora", "01711000001", 1, "\u0000")).status).toBe(400);
  expect(await s.db.$count(t.messages)).toBe(0);
});
