import type { AddressInfo } from "node:net";
import { createApp } from "../src/api/app.ts";
import { backgroundDone } from "../src/agent/intake.ts";
import { loadConfig, type Config } from "../src/config.ts";
import { createBoss } from "../src/db/jobs.ts";
import { providersFrom } from "../src/llm/providers.ts";
import { PaymentProvider } from "../src/payments/provider.ts";
import { startModelStub } from "../eval/model-stub.ts";
import { freshDatabase } from "../test-support/database.ts";
import { startFakePayments } from "./fake-payments.ts";

/** The whole service on a fresh database, with short timeouts and test doubles for the two outside systems. */
export async function startService(settings: Partial<Record<keyof Config, string>> = {}) {
  const [database, model, payments] = await Promise.all([freshDatabase(), startModelStub(), startFakePayments()]);
  const config = loadConfig({
    DATABASE_URL: database.appUrl, PAYMENTS_URL: payments.url, PAYMENT_TIMEOUT_MS: "300", REFUND_LEASE_MS: "1000",
    REFUND_RETRY_BASE_MS: "1", LLM_API_KEY: "test", LLM_BASE_URL: `${model.url}/v1`,
    LLM_FALLBACK_API_KEY: "test", LLM_FALLBACK_BASE_URL: `${model.url}/fallback/v1`,
    MODEL_TIMEOUT_MS: "400", TURN_LEASE_MS: "1500", EARLIER_MESSAGE_WAIT_MS: "200", WEBHOOK_WAIT_MS: "5000", ...settings,
  });
  const boss = createBoss(database.appUrl, { worker: false });
  await boss.start();
  const deps = {
    config, db: database.db, boss, providers: providersFrom(config),
    payments: new PaymentProvider(config.PAYMENTS_URL, config.PAYMENT_TIMEOUT_MS),
  };
  const server = createApp(deps).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;

  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(url + path, {
      method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, headers: response.headers, body: await response.json() as any };
  };
  let counter = 0;
  return {
    ...deps, url, model, fakePayments: payments, owner: database.owner, call,
    /** Sends one message. seq has to be right, as it would be from a real channel. */
    send: (tenant: string, from: string, seq: number, text: string, over: Record<string, unknown> = {}) =>
      call("POST", "/webhook", { event_id: `t${++counter}`, tenant, from, seq, sent_at: "2026-12-21T10:00:00+06:00", text, ...over }),
    login: async (username: string) => {
      const { headers } = await call("POST", "/api/login", { username, password: "test-password" });
      return { cookie: headers.getSetCookie()[0]!.split(";")[0]! };
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await backgroundDone();
      await boss.stop({ graceful: false });
      await Promise.all([database.close(), model.close(), payments.close()]);
    },
  };
}
export type Service = Awaited<ReturnType<typeof startService>>;
