# Team plan: two junior engineers, two weeks

**Goal:** take the MVP from a demo to a supervised pilot with one brand. At the end, real messages are answered, and a person still approves every refund.

**How the work is split.** I keep the parts where a mistake moves money or leaks data: refund states, payment retries, brand isolation and message ordering. The juniors own complete features around them, each with a clear finish line.

| | Junior A: data and answers | Junior B: people and operations | Lead |
|---|---|---|---|
| **Days 1 to 2** | Run the system, break it on purpose, add 5 evaluation cases | Run the system, kill the worker mid-refund, write down what happened | Pair with each of them; agree the pilot brand and its missing data with the client |
| **Days 3 to 5** | Import delivery dates into the order loader; extend the cleaning report | Approval page: search, filters, reason for each refund, clear "already decided" message | Require a signed key per brand; review every table for brand isolation |
| **Days 6 to 8** | Grow the evaluation to 100 cases from anonymised real messages in all three languages | Dashboard and alerts: unknown refunds, waiting approvals, cost, model errors | Daily check of our refunds against the provider's list |
| **Day 9** | Bangla and Banglish reply text, checked by the support team | Practise a rollback and a restore from backup, then write the steps | Failure drill: provider down, model down, worker killed |
| **Day 10** | Fix what the drill found | Fix what the drill found | Go or no-go review with the client |

**If we fall behind,** the dashboard's design and the extra reply wording go first. The daily refund check, the alerts and the failure drill stay.

## What we will not build

- **Automatic refunds above BDT 2,000.** A person always approves them.
- **Free model-written replies.** Approved text cannot invent a policy.
- **Partial refunds and exchanges.** The policies do not define them well enough yet.
- **Voice messages and photo checking.** Useful later, but neither makes the pilot safer.
- **The 200-brand design.** No new queue or split database until the pilot shows we need it.

## How I will check their work

1. **Before coding:** a half-page note on what changes and what could go wrong. We agree on it together, which catches most mistakes cheaply.
2. **Small pull requests:** about 300 changed lines at most, each with a test that fails without the change. I review within half a day.
3. **Automatic gate:** tests and the evaluation must pass before a merge. Every safety case must pass, whatever the overall score.
4. **Protected code:** changes to refunds, brand isolation or the database need my approval. Juniors may propose them, and we write them together.
5. **They explain it:** each junior demonstrates the feature, shows one failure case and answers questions on it. If they cannot explain a part, including code written with an AI tool, it is not finished.
6. **Cross-review:** each reviews the other's work first, so both know the whole system.

A 15-minute talk each morning covers what is blocked. Anyone stuck for more than an hour asks.
