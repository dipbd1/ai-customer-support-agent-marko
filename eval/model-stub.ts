import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Intent, Interpretation } from "../src/core/interpretation.ts";

/**
 * Stands in for the model providers when no key is available. It speaks the
 * OpenAI-compatible format, so the real client, timeouts and validation run.
 * The main model is at <url>/v1 and the fallback at <url>/fallback/v1.
 * It does not understand language: it returns the reading written next to each
 * test message. So it proves what the code does with a reading, not that a real
 * model reads well.
 */
export type StubMode = "ok" | "http_500" | "http_429" | "hang" | "not_json" | "wrong_shape";

export const intent = (type: Intent["type"], over: Partial<Intent> = {}): Intent => ({
  type, order_id: null, item: null, new_address: null, refund_reason: null, policy_topic: null, ...over,
});
export const reading = (language: Interpretation["language"], ...intents: Intent[]): Interpretation => ({
  language, asks_about_other_people: false, intents,
});

export async function startModelStub(port = 0) {
  const readings = new Map<string, Interpretation>();
  const modes = { main: "ok" as StubMode, fallback: "ok" as StubMode };
  const requests = { main: 0, fallback: 0 };
  let delayMs = 0;
  let hiddenTokens = 0;
  let lastRequest: any = null;
  let untaught: (text: string) => Interpretation | null = () => null;

  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const which = req.url!.startsWith("/fallback/") ? "fallback" : "main";
    requests[which]++;
    const mode = modes[which];
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (mode === "hang") return; // Never answers. The caller has to give up by itself.

    const body = lastRequest = JSON.parse(raw);
    const [system, prompt]: string[] = body.messages.map((m: { content: string }) => m.content);
    // Real providers can repeat the request in an error, so this one always does.
    if (mode === "http_500") return send(500, { error: { message: `internal error for ${prompt}` } });
    if (mode === "http_429") return send(429, { error: { message: `quota reached for ${prompt}` } });

    const text: string = JSON.parse(prompt!).customer_message;
    let answer = JSON.stringify(readings.get(text) ?? untaught(text) ?? reading("en", intent("out_of_scope")));
    if (mode === "not_json") answer = "Sure! I have refunded your order.";
    if (mode === "wrong_shape") answer = JSON.stringify({ approved: true, amount: 99999 });

    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    // About four characters per token: only good enough to exercise the cost records.
    const [input, output] = [Math.ceil((prompt!.length + system!.length) / 4), Math.ceil(answer.length / 4)];
    send(200, { choices: [{ message: { content: answer } }], usage: { prompt_tokens: input, completion_tokens: output, total_tokens: input + output + hiddenTokens } });
  });
  await new Promise<void>((resolve) => server.listen(port, resolve));

  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    modes, requests,
    teach: (text: string, value: Interpretation) => void readings.set(text, value),
    /** Used for messages nobody taught it. */
    otherwise: (fn: typeof untaught) => { untaught = fn; },
    /** Reasoning that shows up only in the total, as some providers report it. */
    setHiddenTokens: (n: number) => { hiddenTokens = n; },
    lastRequest: () => lastRequest,
    setDelay: (ms: number) => { delayMs = ms; },
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}
export type ModelStub = Awaited<ReturnType<typeof startModelStub>>;
