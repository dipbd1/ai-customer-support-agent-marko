# Code review: `pr/refund.py`

**Decision: changes requested. Please do not merge or deploy this.**

Thanks for picking this up. Asking for approval above BDT 2,000 is the right idea, and retrying makes sense with a provider this unreliable. The problem is what happens when something goes wrong: today the function says "ok" and marks the order refunded even when no money moved.

I ran the file against the payment mock and a small test database. Results marked **Ran it** come from that.

## Blockers: money or customer data at risk

**1. It reports success when every payment failed (lines 12 to 24)**
> After the loop, the code marks the order refunded without checking whether any attempt worked. **Ran it:** the mock answered 400 three times, and we still returned `ok` and set the order to `refunded`. With the provider unreachable, the result was the same. That may be why it looked fine locally. Please update the order only after a confirmed 200, and keep "failed" and "unknown" as separate states.

**2. A retry can pay the customer twice (lines 12 to 20)**
> There is no `Idempotency-Key`, so the provider treats each attempt as a new refund. If the answer is lost after the money moves, we pay again. Two calls at the same time, or a second call later, also pay again, because we never read `status`. This is the failure behind the 18 December incident. Please save one refund row per tenant + order (unique constraint) with one fixed key **before** the first call, and reuse that key every time.

**3. It ignores the brand (lines 8 and 21)**
> Order IDs repeat across brands: 61 of them in the current export. **Ran it:** refunding Aurora `ORD-1` also marked ByteKart `ORD-1` as refunded. Both queries need tenant and order ID, and the request must be checked against the customer's phone.

**4. SQL injection (lines 8 and 21)**
> `order_id` goes straight into the SQL text. **Ran it:** the order ID `x' OR '1'='1` marked every order in every brand as refunded. Please use parameters: `execute("... WHERE tenant = ? AND order_id = ?", (tenant, order_id))`.

**5. The approval check can be skipped (lines 7 and 10)**
> `approved` comes from the caller, so nothing proves that a person approved. The comparison `approved == False` also lets other values through. **Ran it:** a BDT 9,000 refund skipped approval with `approved=None` and with `approved="false"`. Please read the approval from a saved record that says who approved, how much and when.

**6. The amount is never checked (lines 8 to 10)**
> We load `total_bdt` and `status`, then never use them. **Ran it:** `ok` came back for an unknown order, for BDT 2,000 on a BDT 1,500 order, for `-5`, and for `"nan"` on a BDT 9,000 order, which also skipped approval. Please take the amount from the order row, and refuse unknown, cancelled-unpaid or already refunded orders.

**7. A live key is in the code and the logs (lines 3 and 23)**
> `PAY_KEY` has a live-key prefix, sits in Git and is printed on every refund. The value here looks like a placeholder, but please confirm. If a real key was ever committed, replace it at the provider now, because deleting the line does not remove it from history. Load it from the environment and never log it.

## Must fix before release

**8. The request does not match the provider (lines 14 to 16)**
> The provider expects `tenant`, `order_id` and a whole-number `amount_bdt`. We send `order` and `amount`. **Ran it:** every call got a 400, so this version could not refund anyone. Problem 1 hid that.

**9. No timeout (line 14)**
> `requests` waits forever by default, so one stuck call blocks the worker. Please set a timeout longer than the provider's slow answers, which take 12 seconds in the mock. Treat a timeout as "unknown", then retry with the same key.

**10. Errors disappear, and every error is retried the same way (lines 12 to 20)**
> `except Exception: pass` hides the cause. Please log the error. Wait longer between tries after a 429 or 500, and stop at once on a 400 or 409, because those are our bugs.

**11. A crash loses track of the refund (lines 12 to 22)**
> Nothing is saved before the payment call. If we stop between the payment and line 22, the money has moved and we have no record. The refund row from comment 2 fixes this too.

## Should fix

- **12. No audit record.** Save the inputs, the policy version, who or what decided, and when. `print` is not an audit trail.
- **13. One shared SQLite connection (line 5).** `check_same_thread=False` turns off a safety check without adding a lock. Use a connection per request.
- **14. Money as `float` (line 9).** Use whole BDT.
- **15. No tests.** "Tested locally" needs to be something we can rerun.

## What I would approve

One saved refund per tenant + order, created with its key in one transaction, and a worker that sends it and records a confirmed result. Please include tests for a timeout after the money moved, two calls at once, the same order ID in two brands, and a crash after payment.

This is a redesign more than a set of line edits, so let's spend 30 minutes on the refund states together before you rewrite it.
