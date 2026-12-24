import { z } from "zod";

const httpUrl = z.url({ protocol: /^https?$/ });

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

  /** The main model: any provider with an OpenAI-compatible API. Without a key it is not used. */
  LLM_BASE_URL: httpUrl.default("https://generativelanguage.googleapis.com/v1beta/openai"),
  LLM_MODEL: z.string().default("gemini-3.1-flash-lite"),
  LLM_API_KEY: z.string().default(""),
  /** Sent only when set. Empty also means: use the known value for this model, if there is one. */
  LLM_REASONING_EFFORT: z.string().default(""),
  /** USD per million tokens. 0 is a real price, for a model on your own machine. */
  LLM_PRICE_INPUT: z.coerce.number().min(0).optional(),
  LLM_PRICE_OUTPUT: z.coerce.number().min(0).optional(),
  /** The same settings for the model that is asked when the main one fails. */
  LLM_FALLBACK_BASE_URL: httpUrl.default("https://api.groq.com/openai/v1"),
  LLM_FALLBACK_MODEL: z.string().default("openai/gpt-oss-120b"),
  LLM_FALLBACK_API_KEY: z.string().default(""),
  LLM_FALLBACK_REASONING_EFFORT: z.string().default(""),
  LLM_FALLBACK_PRICE_INPUT: z.coerce.number().min(0).optional(),
  LLM_FALLBACK_PRICE_OUTPUT: z.coerce.number().min(0).optional(),
  /** One attempt at one model may take this long. */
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
  // A blank line in .env means "use the default", so blanks are dropped first. Otherwise a blank number would become 0.
  const config = schema.parse(Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "")));
  for (const name of ["LLM", "LLM_FALLBACK"] as const) {
    if ((config[`${name}_PRICE_INPUT`] === undefined) !== (config[`${name}_PRICE_OUTPUT`] === undefined)) {
      throw new Error(`Set both ${name}_PRICE_INPUT and ${name}_PRICE_OUTPUT, or neither`);
    }
  }
  if (config.TURN_LEASE_MS <= 2 * config.MODEL_TIMEOUT_MS) {
    throw new Error("TURN_LEASE_MS must be longer than two model timeouts");
  }
  if (config.REFUND_LEASE_MS <= 3 * config.PAYMENT_TIMEOUT_MS) {
    throw new Error("REFUND_LEASE_MS must be longer than two lookups and a payment call");
  }
  return config;
}
