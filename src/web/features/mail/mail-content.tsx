import type { Mail, MailboxRef } from "../../../contracts/index";

export const addressLabel = (address: MailboxRef) => `${address.name} · #${address.id}`;
export const timestamp = (value: string) => new Date(value).toLocaleString();

export function MailContent({ mail }: { mail: Mail }) {
  return (
    <>
      <h3>{mail.subject || "(No subject)"} <small>#{mail.id}</small></h3>
      <dl>
        <dt>From</dt>
        <dd>{addressLabel(mail.from)}</dd>
        <dt>To</dt>
        <dd>{mail.to.map(addressLabel).join(", ")}</dd>
        <dt>Sent</dt>
        <dd><time dateTime={mail.created_at}>{timestamp(mail.created_at)}</time></dd>
      </dl>
      <pre className="mail-body">{mail.body}</pre>
    </>
  );
}
