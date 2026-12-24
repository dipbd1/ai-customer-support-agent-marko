import type { Interpretation } from "../src/core/interpretation.ts";
import { orderIdsIn } from "../src/core/text.ts";
import { CASES } from "./cases.ts";
import { intent, reading, startModelStub } from "./model-stub.ts";

/**
 * The stand-in model as a service, for trying the system and for load tests
 * without a model key. It knows the evaluation messages, and three simple
 * English requests with an order ID. Everything else is "out of scope".
 */
const stub = await startModelStub(8090);
for (const c of CASES) if (c.model !== "hostile") for (const s of c.steps) stub.teach(s.text, s.read);
stub.otherwise((text): Interpretation | null => {
  const order_id = orderIdsIn(text)[0];
  if (!order_id) return null;
  if (/cancel/i.test(text)) return reading("en", intent("cancel", { order_id }));
  if (/refund/i.test(text)) return reading("en", intent("refund", { order_id, refund_reason: /damaged/i.test(text) ? "damaged" : null }));
  return reading("en", intent("order_status", { order_id }));
});
stub.setDelay(Number(process.env.STUB_DELAY_MS ?? 700));
console.log("model stand-in on 8090");
