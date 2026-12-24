import { z } from "zod";

/** Every setting comes from the environment. The process refuses to start when one is wrong. */
const schema = z.object({
  DATABASE_URL: z.string().default("postgres://agent_app:agent_app@localhost:5432/support_agent"),
  /** Owner login. Used only by the setup and reset commands. */
  DATABASE_ADMIN_URL: z.string().default("postgres://postgres:postgres@localhost:5432/support_agent"),
  PORT: z.coerce.number().int().default(8080),
  NODE_ENV: z.string().default("development"),

  PAYMENTS_URL: z.string().default("http://localhost:9000"),
  /** Longer than the provider's slowest answer (12 s), so most late answers are still heard. */
  PAYMENT_TIMEOUT_MS: z.coerce.number().int().default(15_000),
  /** How long one worker owns a refund. Must be longer than two lookups plus a payment call. */
  REFUND_LEASE_MS: z.coerce.number().int().default(60_000),
  REFUND_MAX_ATTEMPTS: z.coerce.number().int().default(10),
  REFUND_RETRY_BASE_MS: z.coerce.number().int().default(2_000),
  REFUND_CONCURRENCY: z.coerce.number().int().default(5),

  GEMINI_API_KEY: z.string().default(""),
  GEMINI_MODEL: z.string().default("gemini-3.1-flash-lite"),
  GEMINI_BASE_URL: z.string().default("https://generativelanguage.googleapis.com"),
  GROQ_API_KEY: z.string().default(""),
  GROQ_MODEL: z.string().default("openai/gpt-oss-120b"),
  GROQ_BASE_URL: z.string().default("https://api.groq.com"),
  MODEL_TIMEOUT_MS: z.coerce.number().int().default(6_000),

  /**
   * One worker owns a customer for this long. Longer than both model timeouts
   * together, but shorter than WEBHOOK_WAIT_MS: after a crash, the repeated
   * event can then take over and answer in the same call.
   */
  TURN_LEASE_MS: z.coerce.number().int().default(20_000),
  /** How long the webhook waits for an earlier message before saying so. */
  EARLIER_MESSAGE_WAIT_MS: z.coerce.number().int().default(3_000),
  /** After this, a missing earlier message is given up on and actions go to a person. */
  GAP_TIMEOUT_MS: z.coerce.number().int().default(60_000),
  /** The webhook answers "still working" after this. The work itself carries on. */
  WEBHOOK_WAIT_MS: z.coerce.number().int().default(25_000),
  SWEEP_INTERVAL_MS: z.coerce.number().int().default(15_000),

  /** Empty: the demo webhook is open. Otherwise "aurora:key1,bytekart:key2,...". */
  WEBHOOK_KEYS: z.string().default(""),
  WEBHOOK_RATE_PER_MINUTE: z.coerce.number().int().default(600),
  /** Password given to the demo approvers when they are first created. */
  STAFF_PASSWORD: z.string().default(""),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const config = schema.parse(env);
  if (config.TURN_LEASE_MS <= 2 * config.MODEL_TIMEOUT_MS) {
    throw new Error("TURN_LEASE_MS must be longer than two model timeouts");
  }
  if (config.REFUND_LEASE_MS <= 3 * config.PAYMENT_TIMEOUT_MS) {
    throw new Error("REFUND_LEASE_MS must be longer than two lookups and a payment call");
  }
  return config;
}
