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
    try {
      const answer = await provider.ask(input, AbortSignal.timeout(timeoutMs));
      call.inputTokens = answer.inputTokens;
      call.outputTokens = answer.outputTokens;
      call.costUsd = (answer.inputTokens * provider.price.input + answer.outputTokens * provider.price.output) / 1e6;
      const interpretation = interpretationSchema.parse(JSON.parse(answer.json));
      call.ok = true;
      return { interpretation, calls };
    } catch (error) {
      call.error = describe(error);
    } finally {
      call.latencyMs = Math.round(performance.now() - started);
    }
  }
  return { interpretation: null, calls };
}

function describe(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";
  if (error.name === "TimeoutError") return "timeout";
  if (error.name === "ZodError" || error instanceof SyntaxError) return "invalid answer";
  return error.message.slice(0, 200);
}
