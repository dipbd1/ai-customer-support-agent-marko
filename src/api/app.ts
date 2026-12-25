import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { sql } from "drizzle-orm";
import { ZodError } from "zod";
import type { Deps } from "../agent/deps.ts";
import { EventRefused, eventSchema, handleEvent, lookUpAnswer } from "../agent/intake.ts";
import { errorText } from "../log.ts";
import { staffRoutes } from "./staff.ts";

const WEB = fileURLToPath(new URL("../../web/dist", import.meta.url));

export function createApp(deps: Deps) {
  const { config, db } = deps;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // Caddy is the one proxy in front of us.
  app.use(express.json({ limit: "32kb" }));
  app.use((_req, res, next) => {
    res.set({
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'",
    });
    next();
  });

  const webhookLimit = rateLimit({
    windowMs: 60_000, limit: config.WEBHOOK_RATE_PER_MINUTE, standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: "Too many messages. Try again in a minute." },
  });
  const keys = readKeys(config.WEBHOOK_KEYS);
  const checkKey = (req: Request, brand: string) => {
    if (keys.size === 0) return;
    const expected = keys.get(brand);
    if (!expected || !sameText(expected, req.get("x-webhook-key") ?? "")) throw new EventRefused(401, "wrong or missing webhook key");
  };

  app.post("/webhook", webhookLimit, async (req, res) => {
    const event = eventSchema.parse(req.body);
    checkKey(req, event.tenant);
    const answer = await handleEvent(deps, event);
    res.status(answer.status === "done" || answer.status === "handed_over" ? 200 : 202).json(answer);
  });

  app.get("/messages/:brand/:eventId", webhookLimit, async (req, res) => {
    const { brand, eventId } = req.params as { brand: string; eventId: string };
    checkKey(req, brand);
    const answer = await lookUpAnswer(deps, brand, eventId, String(req.query.from ?? ""));
    if (!answer) throw new EventRefused(404, "no such message for this phone");
    res.json(answer);
  });

  app.get("/healthz", async (_req, res) => {
    await db.execute(sql`select 1`);
    // The provider's host only. Everyone can open this page, so no key or other setting belongs here.
    const models = deps.providers.map((p) => ({ role: p.role, provider: p.name, model: p.model }));
    res.json({ ok: true, version: process.env.GIT_SHA ?? "dev", models });
  });

  app.use("/api", staffRoutes(deps));
  app.use("/api", (_req, res) => void res.status(404).json({ error: "Not found." }));

  if (existsSync(WEB)) {
    app.use(express.static(WEB));
    app.get("/{*path}", (_req, res) => res.sendFile("index.html", { root: WEB }));
  }

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    if (error instanceof EventRefused) return void res.status(error.httpStatus).json({ error: error.message });
    if (error instanceof ZodError) {
      const problems = error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`);
      return void res.status(400).json({ error: problems.join("; ") });
    }
    const status = (error as { status?: number }).status;
    if (status && status >= 400 && status < 500) return void res.status(status).json({ error: "The request could not be read." });

    // Usually the database. 503 tells the sender to deliver the event again, which is safe.
    console.error("request failed:", errorText(error));
    res.status(503).set("retry-after", "5").json({ error: "We could not save this. Please send it again." });
  });
  return app;
}

function readKeys(setting: string): Map<string, string> {
  return new Map(setting.split(",").filter(Boolean).map((pair) => {
    const [brand, key] = pair.split(":");
    if (!brand || !key) throw new Error("WEBHOOK_KEYS must look like brand:key,brand:key");
    return [brand.trim(), key.trim()];
  }));
}

function sameText(a: string, b: string): boolean {
  const hash = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(hash(a), hash(b));
}
