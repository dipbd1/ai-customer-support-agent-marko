import type { Config } from "../config.ts";
import { ANSWER_SCHEMA, SYSTEM_PROMPT, userPrompt, type InterpretInput } from "./prompt.ts";

export interface ProviderAnswer {
  json: string;
  inputTokens: number;
  /** Includes hidden reasoning tokens, which are billed as output. */
  outputTokens: number;
}

export interface Provider {
  name: "gemini" | "groq";
  model: string;
  /** USD per million tokens. */
  price: { input: number; output: number };
  ask(input: InterpretInput, signal: AbortSignal): Promise<ProviderAnswer>;
}

// Checked 24 December 2026. Unknown models are costed at the higher of these, never at zero.
// https://aistudio.google.com/docs/pricing and https://console.groq.com/docs/models
const PRICES: Record<string, { input: number; output: number }> = {
  "gemini-3.1-flash-lite": { input: 0.25, output: 1.5 },
  "openai/gpt-oss-120b": { input: 0.33, output: 0.71 },
  "openai/gpt-oss-20b": { input: 0.17, output: 0.36 },
};
const UNKNOWN_PRICE = { input: 0.33, output: 1.5 };

const MAX_OUTPUT_TOKENS = 1_000;

async function post(url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal): Promise<any> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal,
  });
  // The body can repeat the request, which holds customer text, so only the code is kept.
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function gemini(config: Config): Provider {
  const model = config.GEMINI_MODEL;
  return {
    name: "gemini",
    model,
    price: PRICES[model] ?? UNKNOWN_PRICE,
    async ask(input, signal) {
      const data = await post(
        `${config.GEMINI_BASE_URL}/v1beta/models/${model}:generateContent`,
        { "x-goog-api-key": config.GEMINI_API_KEY },
        {
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: "user", parts: [{ text: userPrompt(input) }] }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            responseMimeType: "application/json",
            responseJsonSchema: ANSWER_SCHEMA,
          },
        },
        signal,
      );
      const parts: { text?: string; thought?: boolean }[] = data.candidates?.[0]?.content?.parts ?? [];
      const usage = data.usageMetadata ?? {};
      return {
        json: parts.filter((p) => !p.thought).map((p) => p.text ?? "").join(""),
        inputTokens: usage.promptTokenCount ?? 0,
        outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
      };
    },
  };
}

function groq(config: Config): Provider {
  const model = config.GROQ_MODEL;
  return {
    name: "groq",
    model,
    price: PRICES[model] ?? UNKNOWN_PRICE,
    async ask(input, signal) {
      const data = await post(
        `${config.GROQ_BASE_URL}/openai/v1/chat/completions`,
        { authorization: `Bearer ${config.GROQ_API_KEY}` },
        {
          model,
          temperature: 0,
          max_completion_tokens: MAX_OUTPUT_TOKENS,
          reasoning_effort: "low",
          include_reasoning: false,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userPrompt(input) },
          ],
          response_format: {
            type: "json_schema",
            json_schema: { name: "interpretation", strict: true, schema: ANSWER_SCHEMA },
          },
        },
        signal,
      );
      return {
        json: data.choices?.[0]?.message?.content ?? "",
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0,
      };
    },
  };
}

/** The main provider first, then the backup. A provider without a key is left out. */
export function providersFrom(config: Config): Provider[] {
  return [
    ...(config.GEMINI_API_KEY ? [gemini(config)] : []),
    ...(config.GROQ_API_KEY ? [groq(config)] : []),
  ];
}
