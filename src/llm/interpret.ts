import { APIError } from "openai";
import { ZodError } from "zod";
import { interpretationSchema, type Interpretation } from "../core/interpretation.ts";
import type { InterpretInput } from "./prompt.ts";
import type { Provider } from "./providers.ts";

export interface ModelCall {
  provider: string;
  model: string;
  ok: boolean;
  error: string | null;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface Interpreted {
  /** null when no provider gave a usable answer. */
  interpretation: Interpretation | null;
  calls: ModelCall[];
}

/**
 * Asks each provider in turn until one returns valid JSON in time. It never
 * throws: a slow, broken or lying provider only means trying the next one.
 */
export async function interpret(providers: Provider[], input: InterpretInput, timeoutMs: number): Promise<Interpreted> {
  const calls: ModelCall[] = [];
  for (const provider of providers) {
    const started = performance.now();
    const call: ModelCall = {
      provider: provider.name, model: provider.model, ok: false, error: null,
      latencyMs: 0, inputTokens: 0, outputTokens: 0, costUsd: 0,
    };
    calls.push(call);
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const answer = await provider.ask(input, signal);
      call.inputTokens = answer.inputTokens;
      call.outputTokens = answer.outputTokens;
      call.costUsd = (answer.inputTokens * provider.price.input + answer.outputTokens * provider.price.output) / 1e6;
      const interpretation = interpretationSchema.parse(JSON.parse(answer.json));
      call.ok = true;
      return { interpretation, calls };
    } catch (error) {
      call.error = describe(error, signal);
    } finally {
      call.latencyMs = Math.round(performance.now() - started);
    }
  }
  return { interpretation: null, calls };
}

/**
 * Only fixed words and the status code. An error's own message can repeat the
 * request, which holds customer text, so it is never saved.
 */
function describe(error: unknown, signal: AbortSignal): string {
  if (signal.aborted) return "timeout";
  if (error instanceof APIError && error.status) return `HTTP ${error.status}`;
  if (error instanceof ZodError || error instanceof SyntaxError) return "invalid answer";
  return "connection failed";
}
