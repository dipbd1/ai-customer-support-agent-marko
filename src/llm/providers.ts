import OpenAI from "openai";
import type { Config } from "../config.ts";
import { ANSWER_SCHEMA, SYSTEM_PROMPT, userPrompt, type InterpretInput } from "./prompt.ts";

export interface ProviderAnswer {
  json: string;
  inputTokens: number;
  /** Includes hidden reasoning tokens, which are billed as output. */
  outputTokens: number;
}

export interface Provider {
  role: "main" | "fallback";
  /** The host of the base URL, such as "api.groq.com". Saved with every model call. */
  name: string;
  model: string;
  /** USD per million tokens. */
  price: Price;
  /** False when the price is a guess, so the recorded cost is only an estimate. */
  priceKnown: boolean;
  ask(input: InterpretInput, signal: AbortSignal): Promise<ProviderAnswer>;
}

interface Price { input: number; output: number }

/** One provider's part of the settings. */
interface Settings {
  baseUrl: string;
  model: string;
  apiKey: string;
  reasoningEffort: string;
  priceInput: number | undefined;
  priceOutput: number | undefined;
}

// By host and model, because the same model costs something else at another provider.
// Checked 24 December 2026.
// https://aistudio.google.com/docs/pricing and https://console.groq.com/docs/models
const KNOWN: Record<string, { price: Price; reasoningEffort?: string }> = {
  "generativelanguage.googleapis.com gemini-3.1-flash-lite": { price: { input: 0.25, output: 1.5 } },
  "api.groq.com openai/gpt-oss-120b": { price: { input: 0.33, output: 0.71 }, reasoningEffort: "low" },
  "api.groq.com openai/gpt-oss-20b": { price: { input: 0.17, output: 0.36 }, reasoningEffort: "low" },
};
/** Any other model is costed at the higher of the prices above, never at zero. */
const UNKNOWN_PRICE = { input: 0.33, output: 1.5 };

const MAX_OUTPUT_TOKENS = 1_000;

/** Works with every provider that has an OpenAI-compatible API. Nothing in here is special to one of them. */
function createProvider(role: Provider["role"], settings: Settings): Provider {
  const name = new URL(settings.baseUrl).host;
  const known = KNOWN[`${name} ${settings.model}`];
  // The settings win over the table. loadConfig makes sure both prices are set, or neither.
  const ownPrice = settings.priceInput !== undefined && settings.priceOutput !== undefined
    ? { input: settings.priceInput, output: settings.priceOutput }
    : undefined;
  const price = ownPrice ?? known?.price;
  const reasoningEffort = settings.reasoningEffort || known?.reasoningEffort;

  const client = new OpenAI({
    baseURL: settings.baseUrl,
    apiKey: settings.apiKey,
    maxRetries: 0, // The next try is the fallback. Retries here would outlast the customer's turn.
    logLevel: "off", // Its debug logs hold customer text.
  });

  return {
    role, name, model: settings.model, price: price ?? UNKNOWN_PRICE, priceKnown: price !== undefined,
    async ask(input, signal) {
      const answer = await client.chat.completions.create({
        model: settings.model,
        temperature: 0,
        // The newer name is max_completion_tokens, but Ollama's documentation lists only this one.
        max_tokens: MAX_OUTPUT_TOKENS,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userPrompt(input) },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: "interpretation", strict: true, schema: ANSWER_SCHEMA },
        },
        // Sent only when set, because some models refuse it.
        ...(reasoningEffort ? { reasoning_effort: reasoningEffort as OpenAI.ReasoningEffort } : {}),
      }, { signal });

      const inputTokens = answer.usage?.prompt_tokens ?? 0;
      return {
        json: answer.choices?.[0]?.message?.content ?? "",
        inputTokens,
        // Some providers count hidden reasoning only in the total.
        outputTokens: Math.max(answer.usage?.completion_tokens ?? 0, (answer.usage?.total_tokens ?? 0) - inputTokens),
      };
    },
  };
}

/** The main provider first, then the fallback. A provider without a key is left out. */
export function providersFrom(config: Config): Provider[] {
  const main = {
    baseUrl: config.LLM_BASE_URL, model: config.LLM_MODEL, apiKey: config.LLM_API_KEY,
    reasoningEffort: config.LLM_REASONING_EFFORT, priceInput: config.LLM_PRICE_INPUT, priceOutput: config.LLM_PRICE_OUTPUT,
  };
  const fallback = {
    baseUrl: config.LLM_FALLBACK_BASE_URL, model: config.LLM_FALLBACK_MODEL, apiKey: config.LLM_FALLBACK_API_KEY,
    reasoningEffort: config.LLM_FALLBACK_REASONING_EFFORT, priceInput: config.LLM_FALLBACK_PRICE_INPUT, priceOutput: config.LLM_FALLBACK_PRICE_OUTPUT,
  };
  return [
    ...(main.apiKey ? [createProvider("main", main)] : []),
    ...(fallback.apiKey ? [createProvider("fallback", fallback)] : []),
  ];
}
