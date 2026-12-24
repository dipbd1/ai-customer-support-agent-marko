import { useEffect, useState } from "react";
import { api, plain, useList, when } from "./api.ts";
import { BrandTag, ListStatus, State } from "./parts.tsx";

interface Message { brand: string; eventId: string; phone: string; seq: number; text: string; reply: string | null; status: string; receivedAt: string }
interface Decision { id: number; at: string; code: string; decidedBy: string; policyVersion: number | null; orderId: string | null; eventId: string | null; inputs: object; result: object }
interface ModelCall { id: number; provider: string; model: string; ok: boolean; error: string | null; latencyMs: number; costUsd: number }

/** The address holds what is open (#audit/aurora/event/e01), so a record can be linked to. */
function opened() {
  const [, brand, kind, id] = location.hash.slice(1).split("/");
  return brand && id ? { brand, kind: kind as "event" | "order", id: decodeURIComponent(id) } : null;
}

export function Audit() {
  const [record, setRecord] = useState(opened);
  const [search, setSearch] = useState("");
  useEffect(() => {
    const update = () => setRecord(opened());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  const list = useList<Message>(`/api/messages?q=${encodeURIComponent(search)}`);
  if (record) return <Record {...record} />;
  return (
    <>
      <label className="search">Search messages, event IDs or phone numbers<input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      <ListStatus rows={list.rows} error={list.error} empty="No messages found." />
      {!!list.rows?.length && (
        <div className="scroll">
          <table>
            <thead><tr><th>Event</th><th>Customer wrote</th><th>We replied</th><th>Result</th><th>Received</th></tr></thead>
            <tbody>
              {list.rows.map((m) => (
                <tr key={`${m.brand}/${m.eventId}`}>
                  <td><BrandTag id={m.brand} /> <a href={`#audit/${m.brand}/event/${encodeURIComponent(m.eventId)}`}>{m.eventId}</a></td>
                  <td className="wide">{m.text}</td><td className="wide">{m.reply}</td>
                  <td><State value={m.status} /></td><td>{when(m.receivedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Record({ brand, kind, id }: { brand: string; kind: "event" | "order"; id: string }) {
  const [data, setData] = useState<{ decisions: Decision[]; model_calls: ModelCall[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api("GET", `/api/audit?brand=${encodeURIComponent(brand)}&${kind}_id=${encodeURIComponent(id)}`).then(setData, (e) => setError(e.message));
  }, [brand, kind, id]);
  return (
    <>
      <p><a href="#audit">All messages</a></p>
      <h2><BrandTag id={brand} /> {id}</h2>
      <ListStatus rows={data && data.decisions} error={error} empty="Nothing was decided for this yet." />
      <ol className="timeline">
        {data?.decisions.map((d) => (
          <li key={d.id}>
            <div className="card-head">
              <strong>{plain(d.code)}</strong>
              <span className="muted">{when(d.at)}</span>
            </div>
            <p>
              Decided by <strong>{d.decidedBy === "code" ? "the rules in code" : d.decidedBy === "payment_provider" ? "the payment provider's answer" : d.decidedBy.replace("user:", "")}</strong>
              {d.policyVersion && <>, policy version {d.policyVersion}</>}{d.orderId && <>, {d.orderId}</>}
            </p>
            <details><summary>Inputs and result</summary><pre>{JSON.stringify({ inputs: d.inputs, result: d.result }, null, 2)}</pre></details>
          </li>
        ))}
      </ol>
      {!!data?.model_calls.length && (
        <>
          <h2>Model calls</h2>
          <ul className="plain">{data.model_calls.map((c) => (
            <li key={c.id}>{c.model}: {c.ok ? "answered" : `failed (${c.error})`} in {(c.latencyMs / 1000).toFixed(1)} s, USD {c.costUsd.toFixed(5)}</li>
          ))}</ul>
        </>
      )}
    </>
  );
}
