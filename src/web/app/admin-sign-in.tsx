import { useState, type FormEvent } from "react";
import { ErrorNotice } from "../components/error-notice";
import { api, adminTokenKey } from "../lib/api";

export function AdminSignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [token, setToken] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const enteredToken = token.trim();
      await api.validateAdmin(enteredToken);
      localStorage.setItem(adminTokenKey, enteredToken);
      setToken("");
      onSignedIn();
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error("Could not sign in."));
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="sign-in">
      <p className="brand">Agent Mail<span aria-hidden="true">.</span></p>
      <h1>Admin sign-in</h1>
      <p>Run <code>sam server status --show-token</code> on the server machine, or check the foreground terminal. Agent mailbox tokens cannot sign in here.</p>
      <form className="stack" onSubmit={(event) => void signIn(event)}>
        <label>
          Admin Token
          <input
            type="password"
            autoComplete="off"
            required
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
        </label>
        <ErrorNotice error={error} />
        <button className="primary" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
      </form>
      <p className="muted">This browser remembers your token until you log out.</p>
    </main>
  );
}
