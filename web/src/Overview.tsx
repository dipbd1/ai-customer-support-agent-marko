import { useList } from "./api.ts";
import { BrandTag, ListStatus } from "./parts.tsx";

interface Stats {
  brand: string; messages: number; unfinished: number; open_handovers: number; pending_approvals: number;
  refunds_needing_attention: number; failed_model_calls: number; model_p95_ms: number | null; cost_usd: number;
}

export function Overview() {
  const { rows, error } = useList<Stats>("/api/stats");
  return (
    <>
      <ListStatus rows={rows} error={error} empty="No brands." />
      {!!rows?.length && (
        <div className="scroll">
          <table>
            <thead><tr><th>Brand</th><th>Messages</th><th>Not answered yet</th><th>Open handovers</th><th>Waiting for approval</th><th>Refunds needing attention</th><th>Failed model calls</th><th>Model time, 95th percentile</th><th>Model cost per message</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.brand}>
                <td><BrandTag id={r.brand} /></td>
                <td className="number">{r.messages}</td><td className="number">{r.unfinished}</td><td className="number">{r.open_handovers}</td>
                <td className="number">{r.pending_approvals}</td><td className="number">{r.refunds_needing_attention}</td><td className="number">{r.failed_model_calls}</td>
                <td className="number">{r.model_p95_ms === null ? "–" : `${(r.model_p95_ms / 1000).toFixed(1)} s`}</td>
                <td className="number">{r.messages ? `USD ${(r.cost_usd / r.messages).toFixed(5)}` : "–"}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}
