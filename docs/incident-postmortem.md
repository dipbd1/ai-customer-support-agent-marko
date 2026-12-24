# Incident postmortem: orders refunded twice

**18 December 2026, 02:00 to 02:28 (Bangladesh time)**

**Summary.** The old system refunded **12 of 60 orders twice** and overpaid **BDT 16,510**. Two separate faults caused it. Both did damage because nothing made a repeated refund for the same order harmless. Finance found the problem; no alert did. It can happen again until the fixes below are in place.

## Orders refunded twice

| Cause | Orders (extra amount paid, BDT) | Total |
|---|---|---|
| **A. Retry after a timeout** | ORD-3004 (820), 3013 (1,600), 3022 (1,450), 3031 (1,900), 3040 (820), 3049 (820), 3058 (1,450) | 7 orders, 8,860 |
| **B. Same message handled by two workers** | ORD-3007 (1,900), 3020 (1,600), 3033 (1,900), 3046 (1,600), 3059 (650) | 5 orders, 7,650 |
| **Total** | **12 orders** | **16,510** |

## Root causes

**A. A timeout was treated as a failure.** Our client gave up after 5 seconds. The provider answers slow requests after about 8 seconds, and completes them. For ORD-3004, the first request went out at 02:02:41 and timed out at 02:02:46. We sent a second at 02:02:47, and both were paid.

**B. The queue gave the same message to a second worker.** A message was hidden from other workers for 30 seconds, but the model took 41 seconds on five messages. For ORD-3007, worker 1 took the message at 02:04:08 and worker 2 received it at 02:04:41. Worker 2 paid at 02:04:45, then worker 1 finished and paid at 02:04:52.

**C. Nothing stopped a second refund (shared by A and B).** No fixed payment key was logged, both payments went through, and nothing checked for an earlier refund. A and B will always happen sometimes. This gap turned them into lost money.

**Why we did not notice.** Every refund ended with status 200, so the log looked healthy. No one compared refunds with orders. All refunds were under BDT 2,000, so an approval limit would not have caught them.

## Immediate fix

1. Pause automatic refunds and send them to a person. Turn off payment retries.
2. Get the provider's refund list for that night and confirm all 12 orders. Check earlier nights for the same two patterns.
3. Before restarting, send one fixed key per refund on every attempt, and make the queue's hiding time longer than the slowest model call.
4. The client decides whether to recover the money. We suggest not taking it back from customers without telling them first.

**Longer timeouts alone are not a fix.** A slower answer or a crash would bring both faults back. Nor is asking the provider "was this paid?" right after a timeout: at 5 seconds, a payment that completes at 8 may not show yet.

## The change that stops it happening again

| Change | Stops |
|---|---|
| One refund row per brand + order, enforced by the database, saved before any payment call | A second refund from any cause |
| One fixed payment key per refund. A timeout is recorded as "unknown" and retried with the same key | A: the provider returns the first refund instead of paying again |
| A worker's save is refused if its hold on the message has expired | B: two workers acting on one message |
| Daily comparison with the provider's refunds, with an alert on any repeat | Finding out from Finance |

**Proof before release:** tests for a payment that completes after our timeout, a model call longer than the worker's hold, and a worker killed mid-refund. Each must end with exactly one refund.

**What we are not certain of.** For the seven timeouts, the log shows only the second payment succeeding. The first is inferred from the provider's description and Finance's report. The log also has no brand, and order IDs repeat between brands. The provider's list (step 2) settles both.
