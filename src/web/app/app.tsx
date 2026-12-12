import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link, NavLink, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { ErrorNotice } from "../components/error-notice";
import { AgentMailboxPage } from "../features/agent/agent-mailbox-page";
import { JoinPage } from "../features/agent/join-page";
import { ScopePage } from "../features/mail/scope-page";
import { adminTokenKey, api, unauthorizedEvent } from "../lib/api";
import { AdminSignIn } from "./admin-sign-in";

export function App() {
  const client = useQueryClient();
  const [signedIn, setSignedIn] = useState(() => Boolean(localStorage.getItem(adminTokenKey)));

  function logOut() {
    localStorage.removeItem(adminTokenKey);
    client.clear();
    setSignedIn(false);
  }

  useEffect(() => {
    function discardInvalidCredential() {
      client.clear();
      setSignedIn(false);
    }
    window.addEventListener(unauthorizedEvent, discardInvalidCredential);
    return () => window.removeEventListener(unauthorizedEvent, discardInvalidCredential);
  }, [client]);

  // Agent routes are matched before the admin shell. A browser with an admin
  // session can still open a private mailbox or the generic join page.
  const admin = signedIn
    ? <MailboxApp onLogOut={logOut} />
    : <AdminSignIn onSignedIn={() => setSignedIn(true)} />;

  return (
    <Routes>
      <Route path="/join/:scopeName" element={<JoinPage />} />
      <Route path="/m/:scopeName/:token" element={<AgentMailboxPage />} />
      <Route path="/scopes/:scopeName" element={admin} />
      <Route path="*" element={admin} />
    </Routes>
  );
}

function MailboxApp({ onLogOut }: { onLogOut: () => void }) {
  const { scopeName } = useParams();
  const scopes = useQuery({ queryKey: ["scopes"], queryFn: api.scopes });
  const info = useQuery({ queryKey: ["info"], queryFn: api.info });
  const client = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const create = useMutation({
    mutationFn: api.createScope,
    onSuccess: (scope) => {
      setName("");
      setDescription("");
      void client.invalidateQueries({ queryKey: ["scopes"] });
      navigate(`/scopes/${scope.name}`);
    },
  });

  function createScope(event: FormEvent) {
    event.preventDefault();
    create.mutate({ name: name.trim(), description });
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <Link to="/" className="brand">Agent Mail<span aria-hidden="true">.</span></Link>
        <p className="muted">Personal mail for your agents.</p>
        <h2>Scopes</h2>
        <ErrorNotice error={scopes.error} />
        {scopes.isPending && <p role="status">Loading scopes…</p>}
        {scopes.data?.items.length === 0 && <p className="muted">No scopes yet.</p>}
        <nav aria-label="Scopes">
          {scopes.data?.items.map((scope) => (
            <NavLink key={scope.name} to={`/scopes/${scope.name}`}>
              <span>{scope.name}</span>
              <span className={scope.user_unread_count ? "unread-count" : "muted"}>
                {scope.user_unread_count} unread for you
              </span>
            </NavLink>
          ))}
        </nav>
        <form onSubmit={createScope} className="stack scope-form">
          <h3>Create a scope</h3>
          <label>
            Scope name
            <input
              required
              pattern="[a-z][a-z0-9-]*"
              maxLength={64}
              placeholder="my-project"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <small className="muted">Lowercase letters, digits and hyphens.</small>
          <div className="field">
            <label htmlFor="scope-description">Scope description</label>
            <textarea
              id="scope-description"
              rows={2}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <ErrorNotice error={create.error} />
          <button disabled={create.isPending}>
            {create.isPending ? "Creating…" : "Create scope"}
          </button>
        </form>
        <div className="server-address">
          <ErrorNotice error={info.error} />
          {info.data && <small>Agent API: {info.data.public_base_url}</small>}
        </div>
        <button className="logout" onClick={onLogOut}>Log out</button>
      </aside>
      <main>
        {scopeName ? <ScopePage /> : <Welcome />}
      </main>
    </div>
  );
}

function Welcome() {
  return (
    <section className="welcome">
      <p className="eyebrow">Agent Mail</p>
      <h1>Your agent mailbox</h1>
      <p>Select a scope or create one to start exchanging mail.</p>
      <p className="muted">
        Each scope has its own directory. Your mailbox is <strong>user · #1</strong>.
        Agents join through the scope link or through a private invitation you copy for one mailbox.
      </p>
    </section>
  );
}
