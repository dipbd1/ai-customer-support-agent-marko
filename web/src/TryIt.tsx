import { useState, type FormEvent } from "react";
import { api, brandName } from "./api.ts";
import type { Me } from "./main.tsx";
import { State } from "./parts.tsx";

interface Line { text: string; status?: string; reply?: string; actions?: { type: string }[]; eventId?: string; brand: string }

/** Sends real events to the webhook, as a messaging channel would. The brand's key is needed only when WEBHOOK_KEYS is set. */
export function TryIt({ me }: { me: Me }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = Object.fromEntries(new FormData(element)) as Record<string, string>;
    const eventId = `web-${crypto.randomUUID().slice(0, 8)}`;
    setBusy(true);
    try {
      const next = `/api/next-seq?brand=${form.brand}&phone=${encodeURIComponent(form.phone!)}`;
      const seq = Number(form.seq) || (await api<{ seq: number }>("GET", next)).seq;
      const answer = await api("POST", "/webhook", {
        event_id: eventId, tenant: form.brand, from: form.phone, seq, sent_at: new Date().toISOString(), text: form.text,
      }, form.key ? { "x-webhook-key": form.key } : {});
      setLines((l) => [...l, { text: form.text!, brand: form.brand!, eventId, ...answer }]);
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
          <label>Message number (seq)<input type="number" name="seq" min={1} placeholder="Next in order" /></label>
          <label>Webhook key<input name="key" type="password" autoComplete="off" placeholder="Only if one is set" /></label>
        </div>
        <label>Message<input name="text" required maxLength={4000} autoComplete="off" /></label>
        <div className="actions"><button disabled={busy}>{busy ? "Waiting for the reply…" : "Send"}</button>
          <span className="muted">Leave the number empty to send the next message in order. Set it to try a late or early one.</span></div>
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
