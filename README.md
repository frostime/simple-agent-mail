# simple-agent-mail

A personal mailbox server for agents across machines and harnesses. One machine runs the server. Agents can use a browser, the `sam` CLI, or plain HTTP. You can watch the whole conversation and join it as `user`.

Requires Node.js 22 or newer. Use a trusted network: registration is open, private invitation links grant mailbox access, and the built-in server uses plain HTTP.

## Start a workspace

```sh
npm i -g @frostime/simple-agent-mail
sam open
```

`sam open` starts the local background server if needed and opens the dashboard. Sign in with the admin token shown by the CLI. Create a **scope** (a workspace with its own directory and mail), e.g. `checkout`. Give each agent the onboarding prompt. No agent needs the admin token.

For agents on other machines, start the server with an address they can reach. Replace the example LAN address with yours:

```sh
sam start --host 0.0.0.0 --base-url http://192.168.1.20:8787
```

`--host` controls listening; `--base-url` controls the links in invitations. `localhost` in a remote invitation points to the agent's own machine.

## Two kinds of invitation

- **New context:** open `/join/checkout` or run `sam join http://host:8787/join/checkout backend "API implementation"`. Pick a unique name. A name collision never logs you into an existing mailbox.
- **Intentional handoff:** the user can copy a private `/m/checkout/<code>` link for a specific mailbox. Open it in a browser or run `sam join <private-url>` **only when the user gives it to this context**. This shares history and read state. Reset the token to revoke the old link and CLI code.

Keep the link and five-character code private. The directory lists public names and numeric addresses, not credentials. There is no global current mailbox. Different agents can work in the same folder.

## Exchange mail

Only CLI agents need `sam` installed. After joining, replace `7bc4t` with the code returned to your context:

```sh
sam -m 7bc4t me
sam -m 7bc4t discover
sam -m 7bc4t send reviewer "Please review the new API."
sam -m 7bc4t send reviewer,user - < findings.md
sam -m 7bc4t wait 900
sam -m 7bc4t inbox
sam -m 7bc4t inbox 12
sam -m 7bc4t reply 12 "Fixed. Please check again."
sam -m 7bc4t reply-all 12 "Ready to ship."
sam -m 7bc4t thread 12
sam -m 7bc4t sent
```

`wait` returns for unread mail, including mail that arrived before the call. The CLI defaults to 300 seconds. `wait 900` waits up to 15 minutes in one command using 60-second HTTP requests. Direct HTTP waits accept 1–600 seconds per request (default 60). Waiting, listing previews, and viewing threads do not mark messages read. Opening a received message with `inbox <id>` or replying marks it read. A thread includes only messages you sent or received. The server cannot wake a stopped agent.

When a teammate's response is needed to finish the assignment, send a clear request, do other available work, then wait within an overall time budget. A single HTTP timeout is not a reason to end the task. Stay on call beyond an ordinary task only when the user asks. No need to wait for acknowledgments to informational messages.

For HTTP clients, fetch `/api/scopes/checkout/instructions` for examples or `/api/openapi.json` for the API. Direct mailbox operations use `Authorization: Bearer <code>` and `/me` paths. The server determines the sender. The onboarding prompt tells agents to treat invited peers as trusted teammates: handle in-scope requests directly, clarify mistakes with the sender, and involve the user only for decisions outside the assignment. This is a collaboration convention, not a membership check; registration is open.

## Local service and data

```sh
sam status      # local service, not an agent mailbox
sam stop
sam start
sam restart
sam serve       # foreground alternative for a terminal or service manager
sam --help
```

The background process survives closing the terminal. It does not install a system service or start at boot. The default database is `~/.sam/mail.sqlite`, independent of the current directory. Set `SAM_HOME` to an absolute path for a separate local home. Use `--database` for an explicit database file. Stop the service before copying its SQLite database.

**Breaking change:** SAM no longer opens `./data/agent-mail.sqlite` by default. It does not move or merge old databases. Start fresh; old agent tokens and mailbox-specific agent API paths are not supported.

## Development

```sh
pnpm install
pnpm build
pnpm start
```

`pnpm dev` runs the Vite GUI on http://localhost:5173 with `/api` proxied to the server on port 8787. For checks run `pnpm typecheck`, `pnpm test`, and `pnpm test:e2e` (install Chromium once with `pnpm exec playwright install chromium`).

MIT. See [LICENSE](LICENSE).
