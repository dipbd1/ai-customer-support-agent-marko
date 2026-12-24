import { z } from "zod";

const recordSchema = z.object({
  tenant: z.string(), order_id: z.string(), amount_bdt: z.number(), refund_id: z.string(),
});
export type ProviderRefund = z.infer<typeof recordSchema>;

export type PaymentResult =
  | { kind: "paid"; refundId: string }
  /** The provider said nothing was refunded (429 or 500). Safe to try again. */
  | { kind: "not_paid"; error: string }
  /** No clear answer. The money may have moved. Never treat this as a failure. */
  | { kind: "unknown"; error: string }
  /** The provider refused the request itself (400, 409). Trying again cannot help. */
  | { kind: "refused"; error: string };

export class PaymentProvider {
  readonly #url: string;
  readonly #timeoutMs: number;
  constructor(url: string, timeoutMs: number) {
    this.#url = url;
    this.#timeoutMs = timeoutMs;
  }

  async refund(request: { brand: string; orderId: string; amountBdt: number; key: string }): Promise<PaymentResult> {
    let response: Response;
    try {
      response = await fetch(`${this.#url}/refund`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": request.key },
        body: JSON.stringify({ tenant: request.brand, order_id: request.orderId, amount_bdt: request.amountBdt }),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
      if (response.status === 200) {
        const record = recordSchema.parse(await response.json());
        const same = record.tenant === request.brand && record.order_id === request.orderId && record.amount_bdt === request.amountBdt;
        return same ? { kind: "paid", refundId: record.refund_id } : { kind: "unknown", error: "answer describes another refund" };
      }
    } catch (error) {
      return { kind: "unknown", error: error instanceof Error ? error.name : "no answer" };
    }
    const error = `HTTP ${response.status}`;
    await response.body?.cancel();
    if (response.status === 429 || response.status === 500) return { kind: "not_paid", error };
    if (response.status >= 400 && response.status < 500) return { kind: "refused", error };
    return { kind: "unknown", error };
  }

  /** What the provider has on record. Throws when it cannot be asked. */
  async find(brand: string, orderId: string): Promise<ProviderRefund[]> {
    const query = new URLSearchParams({ tenant: brand, order_id: orderId });
    const response = await fetch(`${this.#url}/refunds?${query}`, { signal: AbortSignal.timeout(this.#timeoutMs) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return z.object({ refunds: z.array(recordSchema) }).parse(await response.json()).refunds;
  }
}
