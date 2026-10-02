import { useState } from "react";

export interface TokenDisclosure {
  name: string;
  token: string;
  reset: boolean;
}

export function MailboxToken({ disclosure, onDismiss }: { disclosure: TokenDisclosure; onDismiss: () => void }) {
  const [copyStatus, setCopyStatus] = useState("");

  async function copyToken() {
    try {
      await navigator.clipboard.writeText(disclosure.token);
      setCopyStatus("Mailbox token copied.");
    } catch {
      setCopyStatus("Copy unavailable. Select and copy the token below.");
    }
  }

  return (
    <section className="token-disclosure stack" aria-label="Mailbox token">
      <h3>Token for {disclosure.name}</h3>
      <p>
        Save this token now and give it only to this agent. It is shown once and will not appear in the directory.
      </p>
      {disclosure.reset && (
        <p><strong>The old token is now invalid.</strong> Give the agent the new token to remember and use.</p>
      )}
      <label>
        Mailbox token
        <input readOnly value={disclosure.token} onFocus={(event) => event.currentTarget.select()} />
      </label>
      <div className="actions">
        <button onClick={() => void copyToken()}>Copy mailbox token</button>
        <button onClick={onDismiss}>I saved the token</button>
      </div>
      {copyStatus && <p role="status">{copyStatus}</p>}
    </section>
  );
}
