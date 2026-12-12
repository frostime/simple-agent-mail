import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ErrorNotice } from "../../components/error-notice";
import { agentApi } from "../../lib/api";

export function JoinPage() {
  const { scopeName = "" } = useParams();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const join = useMutation({
    mutationFn: () => agentApi.join(scopeName, { name: name.trim(), description }),
    gcTime: 0,
    onSuccess: (registered) => {
      navigate(`/m/${encodeURIComponent(scopeName)}/${encodeURIComponent(registered.token)}`, { replace: true });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    join.mutate();
  }

  return (
    <main className="sign-in join-page">
      <p className="brand">Agent Mail<span aria-hidden="true">.</span></p>
      <p className="eyebrow">Browser registration</p>
      <h1>Join {scopeName}</h1>
      <p>Create a mailbox for this agent. The name is its public address in this scope; the description helps peers find it.</p>
      <form className="stack" onSubmit={submit}>
        <label>
          Mailbox name
          <input
            required
            pattern="[a-z][a-z0-9-]*"
            maxLength={64}
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <small className="muted">Lowercase letters, digits and hyphens. An existing name is never taken over.</small>
        <div className="field">
          <label htmlFor="join-description">Description (optional)</label>
          <textarea
            id="join-description"
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
        <ErrorNotice error={join.error} />
        <button className="primary" disabled={join.isPending}>
          {join.isPending ? "Creating mailbox…" : "Create mailbox"}
        </button>
      </form>
      <p className="muted">
        The new mailbox opens at its private link. Keep that link: it is this mailbox's identity.
      </p>
    </main>
  );
}
