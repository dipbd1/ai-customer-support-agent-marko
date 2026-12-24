import { useState, type ReactNode } from "react";
import { brandName, plain } from "./api.ts";

const TONE: Record<string, string> = {
  pending_approval: "warn", needs_attention: "bad", rejected: "bad", succeeded: "good", handed_over: "warn", done: "good",
};
export const State = ({ value }: { value: string }) => <span className={`state ${TONE[value] ?? ""}`}>{plain(value)}</span>;

export const BrandTag = ({ id }: { id: string }) => <span className="brand-tag">{brandName(id)}</span>;

export function ListStatus({ rows, error, empty }: { rows: unknown[] | null; error: string | null; empty: string }) {
  if (error) return <p role="alert" className="error">{error}</p>;
  if (!rows) return <p className="muted">Loading…</p>;
  if (rows.length === 0) return <p className="muted">{empty}</p>;
  return null;
}

/** A button that asks for a written reason before it does anything. */
export function WithNote({ label, hint, danger, onSend }: { label: string; hint: string; danger?: boolean; onSend: (note: string) => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  if (!open) return <button className={danger ? "secondary danger" : "secondary"} onClick={() => setOpen(true)}>{label}</button>;
  return (
    <form className="note" onSubmit={(e) => { e.preventDefault(); onSend(note); setOpen(false); setNote(""); }}>
      <label>{hint}<input value={note} onChange={(e) => setNote(e.target.value)} required maxLength={500} autoFocus /></label>
      <button className={danger ? "danger" : ""}>{label}</button>
      <button type="button" className="quiet" onClick={() => setOpen(false)}>Back</button>
    </form>
  );
}

export const Fact = ({ name, children }: { name: string; children: ReactNode }) => <div><dt>{name}</dt><dd>{children}</dd></div>;
