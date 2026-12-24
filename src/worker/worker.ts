import type { Deps } from "../agent/deps.ts";
import { sweepMessages } from "../agent/intake.ts";
import { REFUND_QUEUE, type RefundJob } from "../db/jobs.ts";
import { errorText } from "../log.ts";
import { sendRefund, sweepRefunds, type RefundDeps } from "./refunds.ts";

/** Starts sending refunds and picking up unfinished work. Returns a function that stops it cleanly. */
export async function startWorker(deps: Deps & RefundDeps) {
  await deps.boss.work<RefundJob>(
    REFUND_QUEUE,
    // The provider accepts few connections at once, so only a few refunds are sent side by side.
    { localConcurrency: deps.config.REFUND_CONCURRENCY, pollingIntervalSeconds: 1 },
    async ([job]) => sendRefund(deps, job!.data.refundId),
  );

  let stopped = false;
  let timer: NodeJS.Timeout;
  let current: Promise<void>;
  const sweep = async () => {
    try {
      const [messages, refunds] = [await sweepMessages(deps), await sweepRefunds(deps)];
      if (messages || refunds) console.log(`sweep: ${messages} customers and ${refunds} refunds picked up`);
    } catch (error) {
      console.error("sweep failed:", errorText(error));
    }
    if (!stopped) timer = setTimeout(run, deps.config.SWEEP_INTERVAL_MS);
  };
  const run = () => { current = sweep(); };
  run(); // Once at start, so work left by a crash does not wait for the first interval.

  return async () => {
    stopped = true;
    clearTimeout(timer);
    await current;
    await deps.boss.stop({ timeout: 25_000 });
  };
}
