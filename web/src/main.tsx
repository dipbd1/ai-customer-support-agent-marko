import { StrictMode, useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api.ts";
import { Approvals } from "./Approvals.tsx";
import { Audit } from "./Audit.tsx";
import { Handovers } from "./Handovers.tsx";
import { Overview } from "./Overview.tsx";
import { Policies } from "./Policies.tsx";
import { TryIt } from "./TryIt.tsx";
import "./style.css";

export interface Me { username: string; brands: string[] }

const PAGES = [
  { id: "approvals", label: "Approvals", page: Approvals },
  { id: "handovers", label: "Handovers", page: Handovers },
  { id: "audit", label: "Audit", page: Audit },
  { id: "policies", label: "Policies", page: Policies },
  { id: "overview", label: "Overview", page: Overview },
  { id: "try", label: "Send a test message", page: TryIt },
] as const;

function App() {
  const [me, setMe] = useState<Me | null | "loading">("loading");
  const [hash, setHash] = useState(location.hash.slice(1));

  useEffect(() => {
    api<Me>("GET", "/api/me").then(setMe, () => setMe(null));
    const onHash = () => setHash(location.hash.slice(1));
    const onLoggedOut = () => setMe(null);
    window.addEventListener("hashchange", onHash);
    window.addEventListener("logged-out", onLoggedOut);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("logged-out", onLoggedOut);
    };
  }, []);

  if (me === "loading") return null;
  if (!me) return <Login onLogin={setMe} />;
  const current = PAGES.find((p) => hash.startsWith(p.id)) ?? PAGES[0];
  const Page = current.page;
  return (
    <>
      <header>
        <strong className="brand">Support desk</strong>
        <nav aria-label="Pages">
          {PAGES.map((p) => (
            <a key={p.id} href={`#${p.id}`} aria-current={p === current ? "page" : undefined}>{p.label}</a>
          ))}
        </nav>
        <span className="who">
          {me.username}
          <button className="quiet" onClick={() => api("POST", "/api/logout").finally(() => setMe(null))}>Log out</button>
        </span>
      </header>
      <main>
        <h1>{current.label}</h1>
        <Page me={me} />
      </main>
    </>
  );
}

function Login({ onLogin }: { onLogin: (me: Me) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      onLogin(await api<Me>("POST", "/api/login", Object.fromEntries(form)));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <main className="login">
      <h1>Support desk</h1>
      <form onSubmit={submit} className="stack">
        <label>Username<input name="username" autoComplete="username" required autoFocus /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <button disabled={busy}>Log in</button>
      </form>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
