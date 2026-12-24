import { afterEach, beforeEach, expect, test } from "vitest";
import { intent, reading, startModelStub, type ModelStub } from "../eval/model-stub.ts";
import { loadConfig } from "../src/config.ts";
import { interpret } from "../src/llm/interpret.ts";
import { providersFrom } from "../src/llm/providers.ts";

let stub: ModelStub;
beforeEach(async () => { stub = await startModelStub(); });
afterEach(() => stub.close());

const input = { text: "hi", orders: [], previous: null };
const providers = (env: Record<string, string>) => providersFrom(loadConfig(env));

test("only keys are needed: Gemini first, then Groq, both with known prices", () => {
  const found = providers({ LLM_API_KEY: "a", LLM_FALLBACK_API_KEY: "b" });
  expect(found).toMatchObject([
    { role: "main", name: "generativelanguage.googleapis.com", model: "gemini-3.1-flash-lite", price: { input: 0.25, output: 1.5 }, priceKnown: true },
    { role: "fallback", name: "api.groq.com", model: "openai/gpt-oss-120b", price: { input: 0.33, output: 0.71 }, priceKnown: true },
  ]);
  expect(providers({ LLM_FALLBACK_API_KEY: "b" }).map((p) => p.role)).toEqual(["fallback"]);
  expect(providers({})).toEqual([]);
});

test("a blank setting means the default, not zero", () => {
  const config = loadConfig({ LLM_BASE_URL: "", LLM_MODEL: "", LLM_PRICE_INPUT: "", LLM_PRICE_OUTPUT: "", MODEL_TIMEOUT_MS: "" });
  expect(config).toEqual(loadConfig({}));
  expect(config.LLM_PRICE_INPUT).toBeUndefined();
});

test("wrong settings stop the start", () => {
  expect(() => loadConfig({ LLM_BASE_URL: "localhost:11434/v1" })).toThrow();
  expect(() => loadConfig({ LLM_PRICE_INPUT: "1" })).toThrow(/LLM_PRICE_OUTPUT/);
  expect(() => loadConfig({ LLM_FALLBACK_PRICE_OUTPUT: "1" })).toThrow(/LLM_FALLBACK_PRICE_INPUT/);
  expect(() => loadConfig({ LLM_PRICE_INPUT: "-1", LLM_PRICE_OUTPUT: "1" })).toThrow();
});

test("a known model at another provider has no known price, and a price of 0 counts as set", () => {
  const elsewhere = { LLM_API_KEY: "a", LLM_BASE_URL: "https://openrouter.ai/api/v1", LLM_MODEL: "openai/gpt-oss-120b" };
  expect(providers(elsewhere)[0]).toMatchObject({ priceKnown: false, price: { input: 0.33, output: 1.5 } });
  expect(providers({ ...elsewhere, LLM_PRICE_INPUT: "0", LLM_PRICE_OUTPUT: "0" })[0]).toMatchObject({ priceKnown: true, price: { input: 0, output: 0 } });
});

test("hidden reasoning is costed, and reasoning effort is sent only when set", async () => {
  stub.teach("hi", reading("en", intent("greeting")));
  const env = { LLM_API_KEY: "a", LLM_BASE_URL: `${stub.url}/v1`, LLM_PRICE_INPUT: "1", LLM_PRICE_OUTPUT: "2" };
  const plain = (await interpret(providers(env), input, 2_000)).calls[0]!;
  expect(plain.ok).toBe(true);
  expect(stub.lastRequest()).not.toHaveProperty("reasoning_effort");

  stub.setHiddenTokens(500);
  const thinking = (await interpret(providers({ ...env, LLM_REASONING_EFFORT: "low" }), input, 2_000)).calls[0]!;
  expect(stub.lastRequest().reasoning_effort).toBe("low");
  expect(thinking.outputTokens).toBe(plain.outputTokens + 500);
  expect(thinking.costUsd).toBeCloseTo((thinking.inputTokens + thinking.outputTokens * 2) / 1e6, 10);
});

test("a failing provider is asked once, and an unreachable one is a failed connection", async () => {
  stub.modes.main = "http_500";
  const answer = await interpret(providers({
    LLM_API_KEY: "a", LLM_BASE_URL: `${stub.url}/v1`, LLM_FALLBACK_API_KEY: "b", LLM_FALLBACK_BASE_URL: "http://localhost:1/v1",
  }), input, 2_000);
  expect(answer.interpretation).toBeNull();
  expect(answer.calls.map((c) => c.error)).toEqual(["HTTP 500", "connection failed"]);
  expect(stub.requests.main).toBe(1);
});
