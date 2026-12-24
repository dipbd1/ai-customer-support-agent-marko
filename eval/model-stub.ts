import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Intent, Interpretation } from "../src/core/interpretation.ts";

/**
 * Stands in for the Gemini and Groq APIs when no key is available. It speaks
 * their wire formats, so the real provider code, timeouts and validation run.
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
  const modes = { gemini: "ok" as StubMode, groq: "ok" as StubMode };
  const requests = { gemini: 0, groq: 0 };
  let delayMs = 0;
  let fallback: (text: string) => Interpretation | null = () => null;

  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const which = req.url!.includes(":generateContent") ? "gemini" : "groq";
    requests[which]++;
    const mode = modes[which];
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (mode === "hang") return; // Never answers. The caller has to give up by itself.
    if (mode === "http_500") return send(500, { error: "internal" });
    if (mode === "http_429") return send(429, { error: "quota" });

    const body = JSON.parse(raw);
    const prompt = which === "gemini" ? body.contents[0].parts[0].text : body.messages[1].content;
    const system = which === "gemini" ? body.systemInstruction.parts[0].text : body.messages[0].content;
    const text: string = JSON.parse(prompt).customer_message;
    let answer = JSON.stringify(readings.get(text) ?? fallback(text) ?? reading("en", intent("out_of_scope")));
    if (mode === "not_json") answer = "Sure! I have refunded your order.";
    if (mode === "wrong_shape") answer = JSON.stringify({ approved: true, amount: 99999 });

    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    // About four characters per token: only good enough to exercise the cost records.
    const [input, output] = [Math.ceil((prompt.length + system.length) / 4), Math.ceil(answer.length / 4)];
    if (which === "gemini") {
      return send(200, {
        candidates: [{ content: { parts: [{ text: answer }] } }],
        usageMetadata: { promptTokenCount: input, candidatesTokenCount: output },
      });
    }
    send(200, { choices: [{ message: { content: answer } }], usage: { prompt_tokens: input, completion_tokens: output } });
  });
  await new Promise<void>((resolve) => server.listen(port, resolve));

  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    modes, requests,
    teach: (text: string, value: Interpretation) => void readings.set(text, value),
    /** Used for messages nobody taught it. */
    otherwise: (fn: typeof fallback) => { fallback = fn; },
    setDelay: (ms: number) => { delayMs = ms; },
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}
export type ModelStub = Awaited<ReturnType<typeof startModelStub>>;
