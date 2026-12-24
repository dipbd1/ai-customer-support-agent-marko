import { Router, type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { and, desc, eq, gt, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Deps } from "../agent/deps.ts";
import { policyAt, policyProblems, policyRulesSchema, policyTextsSchema } from "../core/policy.ts";
import { normalisePhone } from "../core/phone.ts";
import type { RefundState } from "../core/types.ts";
import { queueRefund } from "../db/jobs.ts";
import * as t from "../db/schema.ts";
import { hashPassword, hashToken, newSessionToken, passwordMatches } from "./passwords.ts";

const COOKIE = "session";
const SESSION_HOURS = 12;

interface Staff { id: string; username: string; brands: string[] }
const staffOf = (res: Response) => res.locals.staff as Staff;
const idOf = (req: Request) => z.uuid().parse(req.params.id);

/** Login, approvals, handovers, audit and policies. Every query is limited to the person's own brands. */
export function staffRoutes({ db, boss, config }: Deps): Router {
  const router = Router();
  const secure = config.NODE_ENV === "production";
  const cookieOptions = { httpOnly: true, sameSite: "strict", secure, path: "/" } as const;

  // Checked when the username is unknown, so a wrong name takes as long as a wrong password.
  const noSuchUser = hashPassword(newSessionToken());
  const loginLimit = rateLimit({ windowMs: 15 * 60_000, limit: 20, skipSuccessfulRequests: true, message: { error: "Too many attempts. Try again in 15 minutes." } });

  router.post("/login", loginLimit, async (req, res) => {
    const { username, password } = z.object({ username: z.string().max(100), password: z.string().max(200) }).parse(req.body);
    const [user] = await db.select().from(t.users).where(eq(t.users.username, username));
    const ok = passwordMatches(password, user?.passwordHash ?? noSuchUser);
    if (!user || !ok) return void res.status(401).json({ error: "Wrong username or password." });
    const token = newSessionToken();
    await db.insert(t.sessions).values({ tokenHash: hashToken(token), userId: user.id, expiresAt: new Date(Date.now() + SESSION_HOURS * 3_600_000) });
    res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_HOURS * 3_600_000 });
    res.json({ username: user.username, brands: user.brands });
  });

  router.use(async (req: Request, res: Response, next: NextFunction) => {
    const token = /(?:^|;\s*)session=([0-9a-f]{64})/.exec(req.headers.cookie ?? "")?.[1];
    const [row] = token
      ? await db.select({ id: t.users.id, username: t.users.username, brands: t.users.brands })
          .from(t.sessions).innerJoin(t.users, eq(t.users.id, t.sessions.userId))
          .where(and(eq(t.sessions.tokenHash, hashToken(token)), gt(t.sessions.expiresAt, new Date())))
      : [];
    if (!row) return void res.status(401).json({ error: "Please log in." });
    res.locals.staff = row;
    res.locals.tokenHash = hashToken(token!);
    next();
  });

  router.post("/logout", async (_req, res) => {
    await db.delete(t.sessions).where(eq(t.sessions.tokenHash, res.locals.tokenHash));
    res.clearCookie(COOKIE, cookieOptions).json({ ok: true });
  });

  router.get("/me", (_req, res) => {
    const { username, brands } = staffOf(res);
    res.json({ username, brands });
  });

  // ---- Refunds ----

  router.get("/refunds", async (_req, res) => {
    const rows = await db.select({
      refund: t.refunds, order: t.orders, message: { text: t.messages.text, sentAt: t.messages.sentAt },
    }).from(t.refunds)
      .innerJoin(t.orders, and(eq(t.orders.brand, t.refunds.brand), eq(t.orders.orderId, t.refunds.orderId)))
      .leftJoin(t.messages, and(eq(t.messages.brand, t.refunds.brand), eq(t.messages.eventId, t.refunds.eventId)))
      .where(inArray(t.refunds.brand, staffOf(res).brands))
      .orderBy(sql`case state when 'pending_approval' then 0 when 'needs_attention' then 1 else 2 end`, desc(t.refunds.createdAt))
      .limit(200);
    res.json(rows.map(({ refund: { leaseToken: _, ...refund }, order, message }) => ({ ...refund, order, message })));
  });

  /**
   * Moves a refund on by one person's decision. The state check is part of the
   * update, so when two people click together exactly one update matches. The
   * decision, its audit record and the payment job are saved together.
   */
  async function decideRefund(
    res: Response, id: string,
    change: { from: RefundState; set: Partial<typeof t.refunds.$inferInsert>; code: string; inputs: Record<string, unknown>; send: boolean; extra?: ReturnType<typeof sql> },
  ) {
    const staff = staffOf(res);
    const visible = and(eq(t.refunds.id, id), inArray(t.refunds.brand, staff.brands));
    const won = await db.transaction(async (tx) => {
      const [refund] = await tx.update(t.refunds).set({ ...change.set, updatedAt: new Date() })
        .where(and(visible, eq(t.refunds.state, change.from), change.extra)).returning();
      if (!refund) return null;
      await tx.insert(t.decisions).values({
        brand: refund.brand, phone: refund.phone, orderId: refund.orderId, refundId: refund.id, eventId: refund.eventId,
        code: change.code, decidedBy: `user:${staff.username}`, policyVersion: refund.policyVersion,
        inputs: { amount_bdt: refund.amountBdt, reasons: refund.reasons, photo_required: refund.photoRequired, ...change.inputs },
        result: { state: refund.state },
      });
      if (change.send) await queueRefund(boss, tx, refund.id);
      return refund;
    });
    if (won) return void res.json({ id: won.id, state: won.state, decided_by: won.decidedBy });

    const [now] = await db.select().from(t.refunds).where(visible);
    if (!now) return void res.status(404).json({ error: "Refund not found." });
    if (now.state === change.from) return void res.status(422).json({ error: "Tick \"photo seen\" before approving this refund." });
    res.status(409).json({
      error: now.decidedBy ? `Already decided by ${now.decidedBy.replace("user:", "")}.` : "This refund has already moved on.",
      state: now.state, decided_by: now.decidedBy,
    });
  }

  router.post("/refunds/:id/approve", async (req, res) => {
    const { photo_seen } = z.object({ photo_seen: z.boolean().default(false) }).parse(req.body ?? {});
    await decideRefund(res, idOf(req), {
      from: "pending_approval", code: "refund_approved", inputs: { photo_seen }, send: true,
      set: { state: "approved", decidedBy: `user:${staffOf(res).username}`, decidedAt: new Date(), photoSeen: photo_seen, nextAttemptAt: new Date() },
      extra: photo_seen ? undefined : sql`not photo_required`,
    });
  });

  router.post("/refunds/:id/reject", async (req, res) => {
    const { note } = z.object({ note: z.string().trim().min(1).max(500) }).parse(req.body);
    await decideRefund(res, idOf(req), {
      from: "pending_approval", code: "refund_rejected", inputs: { note }, send: false,
      set: { state: "rejected", decidedBy: `user:${staffOf(res).username}`, decidedAt: new Date() },
    });
  });

  /** Only after the person has checked with the provider that this order was not paid. The same key is used again. */
  router.post("/refunds/:id/retry", async (req, res) => {
    const { note } = z.object({ note: z.string().trim().min(1).max(500) }).parse(req.body);
    await decideRefund(res, idOf(req), {
      from: "needs_attention", code: "refund_retry_allowed", inputs: { note }, send: true,
      set: { state: "unknown", attempts: 0, retryCleared: true, nextAttemptAt: new Date() },
    });
  });

  /** The person found the payment at the provider, so nothing more must be sent. */
  router.post("/refunds/:id/mark-paid", async (req, res) => {
    const { note } = z.object({ note: z.string().trim().min(1).max(500) }).parse(req.body);
    await decideRefund(res, idOf(req), {
      from: "needs_attention", code: "refund_marked_paid", inputs: { note }, send: false, set: { state: "succeeded" },
    });
  });

  // ---- Handovers ----

  router.get("/handovers", async (_req, res) => {
    const rows = await db.select({ handover: t.handovers, text: t.messages.text }).from(t.handovers)
      .leftJoin(t.messages, and(eq(t.messages.brand, t.handovers.brand), eq(t.messages.eventId, t.handovers.lastEventId)))
      .where(inArray(t.handovers.brand, staffOf(res).brands))
      .orderBy(sql`closed_at is not null`, desc(t.handovers.createdAt)).limit(200);
    res.json(rows.map(({ handover, text }) => ({ ...handover, text })));
  });

  router.post("/handovers/:id/close", async (req, res) => {
    const { note } = z.object({ note: z.string().trim().min(1).max(500) }).parse(req.body);
    const staff = staffOf(res);
    const visible = and(eq(t.handovers.id, idOf(req)), inArray(t.handovers.brand, staff.brands));
    const closed = await db.transaction(async (tx) => {
      const [row] = await tx.update(t.handovers)
        .set({ closedBy: staff.username, closedAt: new Date(), closeNote: note })
        .where(and(visible, isNull(t.handovers.closedAt))).returning();
      if (row) {
        await tx.insert(t.decisions).values({
          brand: row.brand, phone: row.phone, orderId: row.orderId, eventId: row.eventId, code: "handover_closed",
          decidedBy: `user:${staff.username}`, inputs: { reason: row.reason, note }, result: { closed: true },
        });
      }
      return row;
    });
    if (closed) return void res.json({ ok: true });
    const [now] = await db.select().from(t.handovers).where(visible);
    if (!now) return void res.status(404).json({ error: "Handover not found." });
    res.status(409).json({ error: `Already closed by ${now.closedBy}.` });
  });

  // ---- Audit ----

  router.get("/messages", async (req, res) => {
    const search = String(req.query.q ?? "").trim().slice(0, 100);
    const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
    const rows = await db.select().from(t.messages).where(and(
      inArray(t.messages.brand, staffOf(res).brands),
      search ? or(ilike(t.messages.text, like), ilike(t.messages.eventId, like), ilike(t.messages.phone, like)) : undefined,
    )).orderBy(desc(t.messages.receivedAt)).limit(100);
    res.json(rows);
  });

  /** Everything that was decided for one message or one order, oldest first. */
  router.get("/audit", async (req, res) => {
    const query = z.object({ brand: z.string(), event_id: z.string().optional(), order_id: z.string().optional() })
      .refine((q) => q.event_id || q.order_id, "event_id or order_id is needed").parse(req.query);
    if (!staffOf(res).brands.includes(query.brand)) return void res.status(404).json({ error: "Not found." });
    const about = <T extends { brand: any; eventId: any; orderId?: any }>(table: T) => and(
      eq(table.brand, query.brand),
      query.event_id ? eq(table.eventId, query.event_id) : undefined,
      query.order_id && table.orderId ? eq(table.orderId, query.order_id) : undefined,
    );
    const decisions = await db.select().from(t.decisions).where(about(t.decisions)).orderBy(t.decisions.id).limit(500);
    const calls = query.event_id
      ? await db.select().from(t.modelCalls).where(about(t.modelCalls)).orderBy(t.modelCalls.id).limit(50)
      : [];
    res.json({ decisions, model_calls: calls });
  });

  /** For the test message page: the number this customer's next message should have. */
  router.get("/next-seq", async (req, res) => {
    const { brand, phone } = z.object({ brand: z.string(), phone: z.string() }).parse(req.query);
    const { rows } = await db.execute(sql`
      select greatest(c.next_seq, (select coalesce(max(seq), 0) + 1 from messages m where m.brand = c.brand and m.phone = c.phone)) as seq
      from conversations c where c.brand = ${brand} and c.phone = ${normalisePhone(phone)} and c.brand in ${staffOf(res).brands}`);
    res.json({ seq: rows[0]?.seq ?? 1 });
  });

  router.get("/stats", async (_req, res) => {
    const { rows } = await db.execute(sql`
      select b.id as brand,
        (select count(*)::int from messages m where m.brand = b.id) as messages,
        (select count(*)::int from messages m where m.brand = b.id and status = 'received') as unfinished,
        (select count(*)::int from handovers h where h.brand = b.id and closed_at is null) as open_handovers,
        (select count(*)::int from refunds r where r.brand = b.id and state = 'pending_approval') as pending_approvals,
        (select count(*)::int from refunds r where r.brand = b.id and state = 'needs_attention') as refunds_needing_attention,
        (select count(*)::int from model_calls c where c.brand = b.id and not ok) as failed_model_calls,
        (select round(percentile_cont(0.95) within group (order by latency_ms))::int from model_calls c where c.brand = b.id and ok) as model_p95_ms,
        (select coalesce(sum(cost_usd), 0)::float from model_calls c where c.brand = b.id) as cost_usd
      from brands b where b.id in ${staffOf(res).brands} order by b.id`);
    res.json(rows);
  });

  // ---- Policies ----

  router.get("/policies", async (_req, res) => {
    const rows = await db.select().from(t.policies).where(inArray(t.policies.brand, staffOf(res).brands))
      .orderBy(t.policies.brand, desc(t.policies.version));
    const inForce = new Map(staffOf(res).brands.map((b) => [b, policyAt(rows.filter((r) => r.brand === b), new Date())?.version]));
    res.json(rows.map((r) => ({ ...r, inForce: inForce.get(r.brand) === r.version })));
  });

  /** Adds a version. Existing versions are never changed, so an old decision can always be explained. */
  router.post("/policies", async (req, res) => {
    const staff = staffOf(res);
    const body = z.object({
      brand: z.string(), effective_from: z.iso.datetime({ offset: true }),
      rules: policyRulesSchema, texts: policyTextsSchema,
    }).parse(req.body);
    if (!staff.brands.includes(body.brand)) return void res.status(404).json({ error: "Brand not found." });
    const problems = policyProblems(body.rules, body.texts);
    if (problems.length) return void res.status(400).json({ error: problems.join(". ") });

    const version = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`policy:${body.brand}`}))`);
      const [last] = await tx.select({ version: t.policies.version }).from(t.policies)
        .where(eq(t.policies.brand, body.brand)).orderBy(desc(t.policies.version)).limit(1);
      const next = (last?.version ?? 0) + 1;
      await tx.insert(t.policies).values({
        brand: body.brand, version: next, effectiveFrom: new Date(body.effective_from),
        rules: body.rules, texts: body.texts, createdBy: staff.username,
      });
      await tx.insert(t.decisions).values({
        brand: body.brand, code: "policy_added", decidedBy: `user:${staff.username}`, policyVersion: next,
        inputs: { effective_from: body.effective_from, rules: body.rules }, result: { version: next },
      });
      return next;
    });
    res.status(201).json({ brand: body.brand, version });
  });

  return router;
}
