# Architecture: growing to 200 brands and 1 million messages a day

**The rule that does not change:** the model reads the message, plain code decides, and the database stops anything happening twice. Growth changes the plumbing around that rule, not the rule.

**Size.** 1 million messages a day is about 12 a second. I plan for peaks of five times that, 60 a second. A message took 1.2 seconds in our [evaluation](../reports/evaluation.md) with the real model, so about 70 are in progress at peak. The peak factor is an estimate.

```mermaid
flowchart LR
  C["Customer message<br/>200 brands"] -->|"brand's key"| W["Webhook API<br/>save, answer 202"]
  W --> DB[("PostgreSQL<br/>row-level security,<br/>unique keys, audit")]
  DB -->|"new message"| Q["Ordered queue<br/>one group per<br/>brand + phone"]
  Q --> M["Message workers<br/>code decides"]
  M <--> L["Model gateway<br/>Gemini, then Groq,<br/>then a human"]
  M -->|"decision, reply and refund job,<br/>saved in one transaction"| DB
  DB -->|"approved refund"| R["Refund workers<br/>one fixed key<br/>per refund"]
  R <--> P["Payment provider"]
  DB -->|"saved reply"| S["Reply sender"]
  S --> C2["Customer reply"]
  A["Staff pages:<br/>approval, policy, audit"] <--> DB
```

## What changes from the MVP

| Area | MVP | At scale | Why |
|---|---|---|---|
| Reply | Returned by the webhook | Webhook saves and answers 202; the reply is sent afterwards | A slow model must not hold hundreds of open requests |
| Message queue | Leases in Postgres | Ordered queue, for example Amazon SQS FIFO | Workers can be added without loading the database |
| Busy brands | No limit | A rate and worker limit per brand | One brand's sale must not slow the other 199 |
| Storage | One database, plain tables | Message tables split by month, old audit records archived | About 5 GB a day, at an estimated 5 KB per message |

## Data isolation

- **Who is asking** comes from the signed webhook (brand) and the sender's phone, never from the message text.
- **Every query** is limited to brand + phone. Row-level security repeats that limit inside Postgres, on every table that holds brand data, so a forgotten filter returns nothing instead of another brand's order.
- **The model** receives only this customer's orders for this brand. It cannot leak what it was never given.
- **Staff** see only the brands assigned to them. Policies, cache entries, refund keys and limits all include the brand.

## Queues and ordering

- **Order:** the queue delivers one message at a time per customer, but only in arrival order. We still compare `seq` with the next number expected for that customer, so a late message waits or goes to a human.
- **Duplicates:** SQS remembers a duplicate for only five minutes. The permanent guard is the unique `brand + event_id` in Postgres.
- **Slow workers:** each worker holds a lease with a token. If the lease expires and another worker takes over, the first worker's save is refused.
- **No lost messages:** the message and its queue entry are saved together (an outbox), then sent to the queue. A message that keeps failing goes to a human, not into a silent retry loop.
- **Refunds** keep their own queue. One row per brand + order and one fixed payment key make a retry harmless. A payment timeout means "unknown", never "failed".

## Model choice and monthly cost

One small model reads every message and returns structured data. The main model passed all 54 evaluation cases, and its cost below is **measured** there. The backup's cost is an **estimate**, at 1,200 input and 150 output tokens per message.

| Option | Per 1M tokens, in / out | Per message | Per month, 30M messages |
|---|---|---|---|
| Client's limit | | $0.005 | $150,000 |
| **Gemini 3.1 Flash-Lite** (main) | $0.25 / $1.50 | $0.00049 (measured) | **$14,700** |
| GPT-OSS 120B on Groq (backup) | $0.33 / $0.71 | $0.0005 (estimate) | $15,075 |

- **The backup is for outages, not savings.** Groq's standard limit of 250,000 tokens a minute covers about 185 messages a minute (estimate), against 3,600 at peak. A higher limit must be agreed before launch; until then most messages in a peak outage go to a human.
- **Hosting is not priced yet.** In our [load test](../reports/load-test.md) on the live server (2 CPUs, 2 GB of memory), 50 messages at once were all answered within 4.8 seconds with the real model. A longer test must show how many messages one worker handles.
- **To spend less:** answer simple messages, such as a bare order ID, with fixed rules and no model call.

Prices: [Google](https://aistudio.google.com/docs/pricing) and [Groq](https://console.groq.com/docs/models), checked 24 December 2026.

## Monitoring

- **Wake someone up:** any order refunded twice, any order loaded whose brand or phone does not match the message, a refund "unknown" for over 15 minutes, or our refunds not matching the provider's list.
- **Look the same day:** oldest waiting message, model errors, cost per brand, share of messages sent to humans, and approvals waiting too long.
- **Trace:** one ID follows a message through model call, decision, refund and reply.

## Rollback

- Release to a few small brands first, then to all. The evaluation must pass before each step.
- Code, prompt, model and policy have separate versions, so each can go back alone. Code goes back by redeploying the previous image.
- Database changes only add things. Old columns are removed in a later release, so the previous code still runs.
- One switch per brand sends every action to a human while we investigate.

## The two choices I am least sure about

1. **One shared database for all brands.** It is cheaper and simpler than 200 databases, but a mistake reaches further and one very large brand could crowd the rest. I would move a brand to its own database if its size or contract required it.
2. **Approved reply text instead of model-written replies.** It cannot invent a policy, which suits three brands. For 200, writing and checking text in three languages may become the bottleneck. I would test model-written, checked replies on real conversations before deciding.
