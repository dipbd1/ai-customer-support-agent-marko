import { useState } from "react";
import { api, plain, useList, when } from "./api.ts";
import { BrandTag, ListStatus, WithNote } from "./parts.tsx";

interface Handover {
  id: string; brand: string; phone: string; reason: string; orderId: string | null; eventId: string; createdAt: string;
  timesAsked: number; closedBy: string | null; closedAt: string | null; closeNote: string | null; text: string | null;
}

export function Handovers() {
  const list = useList<Handover>("/api/handovers");
  const [problem, setProblem] = useState<string | null>(null);
  const close = async (id: string, note: string) => {
    await api("POST", `/api/handovers/${id}/close`, { note }).then(() => setProblem(null), (e) => setProblem(e.message));
    await list.reload();
  };
  const open = list.rows?.filter((h) => !h.closedAt) ?? [];
  const closed = list.rows?.filter((h) => h.closedAt) ?? [];
  return (
    <>
      {problem && <p role="alert" className="error">{problem}</p>}
      <ListStatus rows={list.rows && open} error={list.error} empty="No customer is waiting for a person." />
      {open.map((h) => (
        <article className="card" key={h.id}>
          <div className="card-head">
            <span><BrandTag id={h.brand} /> <strong>{plain(h.reason)}</strong> {h.orderId}</span>
            <span className="muted">{when(h.createdAt)}{h.timesAsked > 1 && `, asked ${h.timesAsked} times`}</span>
          </div>
          <blockquote>{h.text}</blockquote>
          <div className="actions">
            <span>{h.phone}</span>
            <a href={`#audit/${h.brand}/event/${encodeURIComponent(h.eventId)}`}>Why was this handed over?</a>
            <WithNote label="Close" hint="What did you do for the customer?" onSend={(note) => close(h.id, note)} />
          </div>
        </article>
      ))}
      {closed.length > 0 && (
        <>
          <h2>Closed</h2>
          <ul className="plain">{closed.map((h) => <li key={h.id}><BrandTag id={h.brand} /> {plain(h.reason)} {h.orderId}. {h.closedBy}, {when(h.closedAt)}: {h.closeNote}</li>)}</ul>
        </>
      )}
    </>
  );
}
