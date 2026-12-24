import { useState, type FormEvent } from "react";
import { api, brandName } from "./api.ts";
import type { Me } from "./main.tsx";
import { State } from "./parts.tsx";

interface Line { text: string; status?: string; reply?: string; actions?: { type: string }[]; eventId?: string; brand: string }

/** Sends real events to the webhook, as a messaging channel would. Only useful while the webhook is open. */
export function TryIt({ me }: { me: Me }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const [seq, setSeq] = useState(1);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = Object.fromEntries(new FormData(element)) as Record<string, string>;
    const eventId = `web-${crypto.randomUUID().slice(0, 8)}`;
    setBusy(true);
    try {
      const answer = await api("POST", "/webhook", {
        event_id: eventId, tenant: form.brand, from: form.phone, seq, sent_at: new Date().toISOString(), text: form.text,
      });
      setLines((l) => [...l, { text: form.text!, brand: form.brand!, eventId, ...answer }]);
      setSeq(seq + 1);
      (element.elements.namedItem("text") as HTMLInputElement).value = "";
    } catch (e) {
      setLines((l) => [...l, { text: form.text!, brand: form.brand!, reply: (e as Error).message, status: "error" }]);
    }
    setBusy(false);
  }
  return (
    <>
      <form onSubmit={submit} className="card stack">
        <div className="row">
          <label>Brand<select name="brand">{me.brands.map((b) => <option key={b} value={b}>{brandName(b)}</option>)}</select></label>
          <label>Customer phone<input name="phone" defaultValue="+8801711000001" required /></label>
          <label>Message number (seq)<input type="number" min={1} value={seq} onChange={(e) => setSeq(Number(e.target.value))} required /></label>
        </div>
        <label>Message<input name="text" required maxLength={4000} autoComplete="off" /></label>
        <div className="actions"><button disabled={busy}>{busy ? "Waiting for the reply…" : "Send"}</button>
          <span className="muted">Numbers start at 1 for each customer and brand. A repeated number counts as late.</span></div>
      </form>
      <div aria-live="polite">
        {lines.map((l, i) => (
          <article className="card" key={i}>
            <blockquote>{l.text}</blockquote>
            <p className="reply">{l.reply}</p>
            <div className="actions">{l.status && <State value={l.status} />}
              {l.eventId && <a href={`#audit/${l.brand}/event/${l.eventId}`}>See how this was decided</a>}</div>
          </article>
        )).reverse()}
      </div>
    </>
  );
}
