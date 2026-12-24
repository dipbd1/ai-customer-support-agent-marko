import { useState } from "react";
import { api, money, plain, useList, when } from "./api.ts";
import { BrandTag, Fact, ListStatus, State, WithNote } from "./parts.tsx";

interface Refund {
  id: string; brand: string; orderId: string; phone: string; amountBdt: number; state: string; reasons: string[];
  photoRequired: boolean; attempts: number; decidedBy: string | null; decidedAt: string | null; lastError: string | null;
  providerRefundId: string | null; policyVersion: number; createdAt: string;
  order: { item: string; qty: number; status: string | null; orderDate: string | null; payment: string };
  message: { text: string; sentAt: string } | null;
}

export function Approvals() {
  const list = useList<Refund>("/api/refunds");
  const open = list.rows?.filter((r) => r.state === "pending_approval" || r.state === "needs_attention") ?? [];
  const rest = list.rows?.filter((r) => !open.includes(r)) ?? [];
  return (
    <>
      <ListStatus rows={list.rows && open} error={list.error} empty="Nothing is waiting for you." />
      {open.map((r) => <Card key={r.id} refund={r} reload={list.reload} />)}
      {rest.length > 0 && (
        <>
          <h2>Decided</h2>
          <div className="scroll">
            <table>
              <thead><tr><th>Order</th><th>Amount</th><th>State</th><th>Decided by</th><th>When</th><th>Payment attempts</th></tr></thead>
              <tbody>
                {rest.map((r) => (
                  <tr key={r.id}>
                    <td><BrandTag id={r.brand} /> <a href={`#audit/${r.brand}/order/${r.orderId}`}>{r.orderId}</a></td>
                    <td className="number">{money(r.amountBdt)}</td>
                    <td><State value={r.state} /></td>
                    <td>{r.decidedBy === "code" ? "Automatic rule" : r.decidedBy?.replace("user:", "")}</td>
                    <td>{when(r.decidedAt)}</td>
                    <td className="number">{r.attempts}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

function Card({ refund: r, reload }: { refund: Refund; reload: () => Promise<void> }) {
  const [photoSeen, setPhotoSeen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function act(action: string, body: object) {
    setBusy(true);
    setProblem(null);
    try {
      await api("POST", `/api/refunds/${r.id}/${action}`, body);
    } catch (e) {
      // Usually a colleague was faster. The message names them.
      setProblem((e as Error).message);
      await new Promise((resolve) => setTimeout(resolve, 2_500));
    }
    await reload();
    setBusy(false);
  }
  return (
    <article className="card">
      <div className="card-head">
        <span><BrandTag id={r.brand} /> <a href={`#audit/${r.brand}/order/${r.orderId}`}>{r.orderId}</a> <State value={r.state} /></span>
        <strong className="amount">{money(r.amountBdt)}</strong>
      </div>
      {r.message && <blockquote>{r.message.text}</blockquote>}
      <dl>
        <Fact name="Item">{r.order.item} × {r.order.qty}</Fact>
        <Fact name="Order">{plain(r.order.status ?? "unknown")}, ordered {r.order.orderDate}, {r.order.payment}</Fact>
        <Fact name="Customer">{r.phone}</Fact>
        <Fact name="Policy version">{r.policyVersion}</Fact>
      </dl>
      <ul className="reasons">{r.reasons.map((x) => <li key={x}>{plain(x)}</li>)}</ul>
      {r.lastError && <p className="error">{r.lastError}</p>}
      {problem && <p role="alert" className="error">{problem}</p>}
      <fieldset disabled={busy} className="actions">
        {r.state === "pending_approval" ? (
          <>
            {r.photoRequired && (
              <label className="check">
                <input type="checkbox" checked={photoSeen} onChange={(e) => setPhotoSeen(e.target.checked)} /> I have seen a photo of the damage
              </label>
            )}
            <button disabled={r.photoRequired && !photoSeen} onClick={() => act("approve", { photo_seen: photoSeen })}>Approve {money(r.amountBdt)}</button>
            <WithNote danger label="Reject" hint="Why is this refund rejected?" onSend={(note) => act("reject", { note })} />
          </>
        ) : (
          <>
            <WithNote label="Try again" hint="What did you check with the provider? Only retry if this order was not paid." onSend={(note) => act("retry", { note })} />
            <WithNote label="Mark as paid" hint="Where did you find the payment?" onSend={(note) => act("mark-paid", { note })} />
          </>
        )}
      </fieldset>
    </article>
  );
}
