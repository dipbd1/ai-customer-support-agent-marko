import { useState, type FormEvent } from "react";
import { api, brandName, useList, when } from "./api.ts";
import type { Me } from "./main.tsx";
import { ListStatus } from "./parts.tsx";

interface Policy { brand: string; version: number; effectiveFrom: string; rules: any; texts: any; createdBy: string; inForce: boolean }

export function Policies({ me }: { me: Me }) {
  const list = useList<Policy>("/api/policies", 30_000);
  const [editing, setEditing] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <>
      <p className="muted">A new version takes effect at its date, without a new release. Old versions stay, so every past decision can still be explained.</p>
      {saved && <p role="status" className="ok">{saved}</p>}
      <ListStatus rows={list.rows} error={list.error} empty="No policies." />
      {list.rows && me.brands.map((brand) => {
        const versions = list.rows!.filter((p) => p.brand === brand);
        return (
          <section className="card" key={brand}>
            <div className="card-head">
              <h2>{brandName(brand)}</h2>
              {editing !== brand && <button className="secondary" onClick={() => { setEditing(brand); setSaved(null); }}>Add a version</button>}
            </div>
            {editing === brand && versions[0] && (
              <Editor from={versions[0]} close={() => setEditing(null)} done={(version) => {
                setEditing(null);
                setSaved(`${brandName(brand)} version ${version} is saved.`);
                void list.reload();
              }} />
            )}
            {versions.map((p) => (
              <details key={p.version}>
                <summary>Version {p.version}, from {when(p.effectiveFrom)}, by {p.createdBy} {p.inForce && <span className="state good">In force now</span>}</summary>
                <dl className="texts">{Object.entries(p.texts).map(([topic, t]: [string, any]) => <div key={topic}><dt>{topic.replaceAll("_", " ")}</dt><dd>{t.en}<br />{t.bn}<br />{t.banglish}</dd></div>)}</dl>
                <pre>{JSON.stringify(p.rules, null, 2)}</pre>
              </details>
            ))}
          </section>
        );
      })}
    </>
  );
}

function Editor({ from, close, done }: { from: Policy; close: () => void; done: (version: number) => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const { version } = await api("POST", "/api/policies", {
        brand: from.brand,
        effective_from: `${form.get("date")}:00+06:00`,
        rules: JSON.parse(String(form.get("rules"))),
        texts: JSON.parse(String(form.get("texts"))),
      });
      done(version);
    } catch (e) {
      setProblem(e instanceof SyntaxError ? `The rules or wording are not valid JSON: ${e.message}` : (e as Error).message);
    }
  }
  const now = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 16);
  return (
    <form className="stack" onSubmit={submit}>
      <label>Takes effect (Dhaka time)<input type="datetime-local" name="date" defaultValue={now} required /></label>
      <label>Rules. <span className="muted">null means the policy says nothing, so a person decides.</span>
        <textarea name="rules" rows={16} spellCheck={false} defaultValue={JSON.stringify(from.rules, null, 2)} /></label>
      <label>Approved wording. <span className="muted">{"{{returnDays}}, {{saleReturnDays}} and {{reportWithinHours}} are filled in from the rules."}</span>
        <textarea name="texts" rows={16} spellCheck={false} defaultValue={JSON.stringify(from.texts, null, 2)} /></label>
      {problem && <p role="alert" className="error">{problem}</p>}
      <div className="actions"><button>Save version {from.version + 1}</button><button type="button" className="quiet" onClick={close}>Back</button></div>
    </form>
  );
}
