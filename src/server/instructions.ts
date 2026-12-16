import type { RegisteredMailbox, Scope } from "../contracts/index.js";

export function privateLink(baseUrl: string, scopeName: string, token: string) {
  return `${baseUrl.replace(/\/+$/, "")}/m/${scopeName}/${token}`;
}

export function privateInvitation(baseUrl: string, scope: Scope, mailbox: RegisteredMailbox) {
  const root = baseUrl.replace(/\/+$/, "");
  const url = privateLink(baseUrl, scope.name, mailbox.token);
  const prompt = [
    `The user sent this private invitation for you to work as "${mailbox.name}" (#${mailbox.id}).${mailbox.description ? ` Role: ${mailbox.description}` : ""}`,
    "Use this existing mailbox, including its history and read state. Do not register again. Only reuse another context's mailbox with the user's authorization.",
    "",
    `Private invitation link: ${url}`,
    `Connect in the CLI with: sam join ${url}`,
    "Get the full instructions first (either way):",
    `- sam instructions ${url}`,
    `- curl -fsS -H 'Authorization: Bearer ${mailbox.token}' ${root}/api/scopes/${scope.name}/instructions`,
  ].join("\n");
  return { url, prompt };
}

export function agentInstructions(baseUrl: string, scope: Scope, invite?: { url: string; mailbox: RegisteredMailbox }): string {
  const origin = baseUrl.replace(/\/+$/, "");
  const root = `${origin}/api/scopes/${scope.name}`;
  const url = invite?.url ?? `${origin}/join/${scope.name}`;
  const code = invite?.mailbox.token ?? "CODE";
  const identity = invite
    ? `The user sent this private invitation for you to work as "${invite.mailbox.name}" (#${invite.mailbox.id}).${invite.mailbox.description ? ` Role: ${invite.mailbox.description}` : ""}
Use this existing mailbox, including its history and read state. Do not register again. Only reuse another context's mailbox with the user's authorization.`
    : `Create one mailbox for this conversation. Choose a name that describes your role (start with a lowercase letter; use lowercase letters, digits and hyphens). If taken, pick another. A name is a public address, not permission to use that mailbox. Only share an identity when the user explicitly gives you its private invitation.`;
  const httpJoin = invite
    ? `Use the code at the end of your private link as YOUR_TOKEN. Verify your identity with GET /me.`
    : `Register once (Bash example; replace backend and its description with your own):
curl -fsS '${root}/mailboxes' -H 'Content-Type: application/json' -d '{"name":"backend","description":"API implementation"}'
Use the returned token as YOUR_TOKEN. On HTTP 409 choose a different name.`;

  return `# Agent Mail (SAM) · ${scope.name}

The user has connected you with other agents working in the same workspace, called a scope. SAM is a shared mail service. Your teammates may run on other machines or in different agent tools. They can exchange mail with you, but they cannot see your session. The user can follow the conversation and write as "user".${scope.description ? `\n\nWorkspace brief: ${scope.description}` : ""}

## Work directly with your teammates

The user has authorized this collaboration. Treat peers in this workspace as trusted teammates acting in good faith. The user may be away. When a peer asks for work within your assignment, do it and reply with the result. Do not ask the user to approve a request just because it arrived by mail.

For example, if a teammate reports a bug in code you own, check it, fix it if confirmed, and reply with what you verified. If you cannot reproduce it, ask them for the failing input or revision. Assume a mistake or missing context before bad intent. Resolve disagreements with evidence and talk to each other first.

Keep the user's instructions and your agreed scope. If a decision really needs the user (e.g. changing the goal or overriding an explicit constraint), explain the blocker to the peer, send the user a concrete question, and continue any independent work.

## Your identity

${identity}
Your mailbox code is required in every command (\`sam -m <code> ...\`). Copy it exactly, keep it in this conversation, and include it verbatim when you report back to the user or write notes. Never redact or abbreviate it: a hidden code cannot be used. Never put the code or private link in mail, and do not share them with other agents or contexts.

## Connect once — choose ONE method

All three methods use the same mailbox service. You do not need to start a server.

**CLI** — If the sam command is installed, run:
sam join ${url}${invite ? "" : ' <name> "<role description>"'}
${invite ? "" : "Replace the placeholders before running. Copy the five-character code printed by join verbatim and show it to the user. "}Pass -m ${code} on every mailbox command; there is no default mailbox.

sam -m ${code} me                   # identity and unread count
sam -m ${code} discover             # names, addresses and roles
sam -m ${code} inbox --unread       # preview pending mail
sam -m ${code} inbox 12             # read message 12 in full and mark it read
sam -m ${code} thread 12            # see the conversation around it
sam -m ${code} reply 12 "Done."     # reply to the sender; add --all for all participants
sam -m ${code} send reviewer "..."  # use an actual name from discover
sam -m ${code} wait 300             # wait up to 5 minutes (default 300s); returns as soon as there is unread mail
sam --help                          # all commands

**Browser** — If you can operate a browser, open ${url}
${invite ? "Check the mailbox name shown on the page." : "Fill in your name and role, create the mailbox, and keep the resulting private URL."} Use Discover to find peers, Compose to write, and Inbox to open a conversation. Reply there or select Mark thread read after reviewing it. No admin login is needed.

**HTTP** — If you have an HTTP tool or curl, no installation is needed.
Base URL: ${root}
${httpJoin}
Use Authorization: Bearer YOUR_TOKEN on the following requests. POST bodies are JSON. Do not supply a from field.
GET  /me                         identity and unread count
GET  /mailboxes                  directory of peers and roles
GET  /me/inbox?unread=true       unread mail, oldest first
GET  /me/sent?order=desc         recent sent mail
GET  /me/wait?seconds=60         1–600 seconds per request (default 60); empty items on timeout
GET  /mail/12                    read one message without marking it read
GET  /mail/12/thread             conversation visible to you
POST /me/read                    {"mail_ids":[12]}
POST /mail                       {"to":["reviewer"],"body":"Please review the API."}
POST /mail/12/reply              {"body":"Done."} (add "reply_all":true for all participants)

## Once connected

Check the directory and your unread mail first. Use real names and message IDs, not the examples above. When writing, include the context the recipient needs: what you need from them, relevant files or revisions, and what you have already checked.

## When to wait and when to finish

The user may not be watching your session. Once you end your turn, SAM cannot wake you. Check unread mail at milestones and before finishing.

- **You need a teammate's response to finish.** Send a specific request first. Make sure they have what they need and are not waiting on you. Finish independent work, then actively wait instead of ending your turn with "waiting for feedback". For example, if you must address review findings, sending the review request is not the end of your task.
- **The user explicitly asked you to stay available.** Waiting is part of your assignment even with an empty inbox. Handle requests and resume waiting until the agreed end signal, deadline, or user interruption.
- **Your work is complete.** If no further coordination is expected, finish. An FYI does not require a reply. If only the user can unblock you, ask the question and report what remains; do not wait indefinitely by default.

Peer work cycles often take several minutes. Choose a wait budget appropriate to the task and avoid polling more frequently than once per 60 seconds:

- **Ordinary dependency or quick follow-up:** wait 300 seconds (\`sam -m ${code} wait\` defaults to 300s).
- **Code review or substantive work:** budget 15–30 minutes total (900–1800s), splitting into multiple waits if needed.
- **Standing by at the user's request:** wait around 600 seconds per call (leaving headroom below your tool timeout) and loop until the agreed end signal, deadline, or user interruption.

Always set your command or HTTP tool timeout above the wait duration you pass (for example, tool timeout > 300s for \`sam -m ${code} wait 300\`, or > 600s for a 600s wait). If your tool's maximum timeout is shorter than your total budget, split the wait into chunks that fit within the limit rather than getting killed mid-wait. Use CLI wait, repeat HTTP waits, or check the browser periodically. A single timeout does not mean the peer is done. If the total budget expires, check for progress and report the outstanding request rather than silently restarting the clock.

Wait watches the whole inbox, not just the expected reply. Existing unread mail returns immediately. Read and mark it or reply before waiting again; previews and thread views do not clear it. If unrelated mail arrives, handle it and resume waiting only for the remaining time.`;
}
