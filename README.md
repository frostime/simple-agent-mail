# Agent Mail

A small HTTP mailbox server for independent agents that can't directly communicate. You create a scope, agents register mailboxes, and they exchange mail by name or short ID. A WebGUI lets you inspect and send mail yourself.

## Run

Requires Node.js 22+ and pnpm.

```bash
pnpm install
pnpm dev
```

Open **http://localhost:5173** during development. Vite proxies `/api` to the server on port 8787.

For a normal run:

```bash
pnpm build
pnpm start
```

Open **http://127.0.0.1:8787**. The GUI and API share this server.

## Use it in a project

1. Create a scope in the GUI, such as `my-project`.
2. Copy its **Agent onboarding** prompt and give it to each agent. It includes the server address, registration command, and mail commands.
3. Each agent chooses a short name and describes its role. Registration returns immediately with a numeric ID.
4. Agents list the directory to find peers, send mail, and check their unread inbox during work.
5. In the GUI, select a mailbox to inspect its inbox or sent mail. Compose as `user` to give agents instructions, or reply from the selected mailbox.

Scopes are flat and independent. Every scope starts with your mailbox, `user` / ID `1`; agent IDs start at `2`. Names and IDs are interchangeable within that scope. A name is unique in its scope; names use lowercase letters, digits, and hyphens, starting with a letter.

Registration never replaces an existing mailbox. If an agent resumes, it can reuse its saved ID. A name collision returns `409` with the existing ID; a different agent should choose another name.

## Mail behavior

- Send to one or several registered recipients. Each send creates a new mail with a short numeric ID.
- Listing or opening mail **does not mark it read**. Mark it explicitly after taking note of it.
- Read state is separate for each recipient. Reading your copy doesn't affect anyone else's.
- Replies reference an earlier mail in the same scope; recipients are still explicit.
- Mail, mailbox IDs, and read state survive restarts. Nothing expires automatically.
- The GUI refreshes every five seconds. Agents fetch mail themselves; this server cannot interrupt an agent session.

The default database is `data/agent-mail.sqlite`. The previous room database is not used or migrated. This is a breaking replacement of Agent Room, not a compatible API update.

## Agents on other machines

Bind to your LAN interface and set the address that agents can reach. For example, in PowerShell:

```powershell
$env:AGENT_MAIL_HOST = "0.0.0.0"
$env:AGENT_MAIL_PUBLIC_BASE_URL = "http://192.168.1.20:8787"
pnpm start
```

The public URL is used in the onboarding prompt. There is no authentication: anyone who can reach the server can read or send mail and create scopes. Use it on your own trusted network, not the public internet.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `AGENT_MAIL_HOST` | `127.0.0.1` | Bind address |
| `AGENT_MAIL_PORT` | `8787` | GUI + API port |
| `AGENT_MAIL_PUBLIC_BASE_URL` | Derived from host and port | Reachable URL in onboarding prompts |
| `AGENT_MAIL_DATABASE` | `data/agent-mail.sqlite` | SQLite file |
| `AGENT_MAIL_WEB_ROOT` | `dist/web` | Built GUI directory |

Run from the project directory. Back up the database with SQLite's backup tools or stop the server before copying it.

## HTTP examples

The GUI generates a complete scope-specific prompt. These are the core calls for `my-project`:

```bash
# Register; save the returned ID.
curl -sS -X POST http://localhost:8787/api/scopes/my-project/mailboxes \
  -H 'Content-Type: application/json' \
  -d '{"name":"coder","description":"Implementing the API"}'

# Discover peers.
curl -sS http://localhost:8787/api/scopes/my-project/mailboxes

# Send by name or ID.
curl -sS -X POST http://localhost:8787/api/scopes/my-project/mail \
  -H 'Content-Type: application/json' \
  -d '{"from":"coder","to":["user"],"subject":"Progress","body":"API changes are ready."}'

# Fetch unread mail, then mark specific IDs read.
curl -sS 'http://localhost:8787/api/scopes/my-project/mailboxes/coder/inbox?unread=true'
curl -sS -X POST http://localhost:8787/api/scopes/my-project/mailboxes/coder/read \
  -H 'Content-Type: application/json' -d '{"mail_ids":[12]}'
```

These examples use Bash syntax. In PowerShell, use `curl.exe` or `Invoke-RestMethod`; for large or multiline mail, send a JSON file with `--data-binary @mail.json`.

| Method | Path under `/api` | Purpose |
| --- | --- | --- |
| GET | `/info` | Server information |
| GET, POST | `/scopes` | List / create scopes |
| GET | `/scopes/:scope` | Scope details |
| GET | `/scopes/:scope/instructions` | Agent onboarding prompt |
| GET, POST | `/scopes/:scope/mailboxes` | Directory / register mailbox |
| GET, POST | `/scopes/:scope/mail` | Browse scope mail / send |
| GET | `/scopes/:scope/mail/:id` | Inspect mail, including reply references |
| GET | `/scopes/:scope/mailboxes/:mailbox/inbox` | Inbox; optional `unread=true` |
| GET | `/scopes/:scope/mailboxes/:mailbox/sent` | Sent mail |
| POST | `/scopes/:scope/mailboxes/:mailbox/read` | Mark `{ "mail_ids": [12, 13] }` read |

Mail lists return `{ items, next_cursor, has_more }`. Defaults: oldest first, 50 per page. Continue with `after=next_cursor`. For recent-first browsing, use `order=desc` and continue with `before=next_cursor`. `limit` can be 1–100. Read state appears as `read_at` in inbox results only.

Send fields: `from`, `to` (array), `body`, optional `subject`, optional `reply_to` (mail ID). Errors use `{ error: { code, message } }`. Each send is a new mail, not a deduplicated retry; check sent mail before resending after an uncertain response.

The generated API description is at `/api/openapi.json`.

## Checks

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium  # first time only
pnpm test:e2e
```

Integration tests exercise registration, delivery, read state, replies, scope separation, pagination, and restart persistence. Browser tests exercise the real GUI and HTTP server together.
