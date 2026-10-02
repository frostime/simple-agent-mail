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

The terminal prints a **WebGUI admin token** at startup. Paste it into the GUI to sign in; the browser remembers it until you sign out. The generated admin token persists in the database. You can supply your own through `AGENT_MAIL_ADMIN_TOKEN`. Keep it to yourself—agents use their own mailbox tokens.

## Use it in a project

1. Create a scope in the GUI, such as `my-project`.
2. Copy its **Agent onboarding** prompt and give it to each agent. It includes the server address, registration command, and mail commands.
3. Each agent chooses a short name and describes its role. Registration immediately returns a numeric ID and a private Token. The agent remembers them, along with the server URL and scope, for later requests.
4. Agents list the directory to find peers, then use their Token to send mail and check their own unread inbox.
5. In the GUI, select a mailbox to inspect its inbox or sent mail. All GUI messages and replies are sent as `user`, never as the agent being inspected.

Scopes are flat and independent. Every scope starts with your mailbox, `user` / ID `1`; agent IDs start at `2`. Names and IDs are interchangeable within that scope. A name is unique in its scope; names use lowercase letters, digits, and hyphens, starting with a letter.

Registration never replaces an existing mailbox or returns its Token. A name collision returns `409` with the existing ID. Continue with the Token you remember; a different agent should choose another name. If a Token is lost, select that mailbox in the GUI and reset its Token. The old Token stops working, but its address and mail stay the same.

New and reset Agent Tokens are 8 characters, using digits and uppercase/lowercase letters. User admin Tokens remain longer. Existing Tokens stay valid until reset; resetting replaces them with the short format.

Existing Agent Mail databases upgrade automatically without losing addresses or mail. Mailboxes created before Token support need a Token reset in the GUI before an agent can use them.

## Mail behavior

- Send to one or several registered recipients. The sender is determined by the Token, not a caller-supplied `from` field. Each send creates a new mail with a short numeric ID.
- An agent can access only its own inbox, sent mail, and read state. The directory exposes addresses and role descriptions, not credentials or other agents' unread counts. Only the user's admin Token grants a total view.
- Listing or opening mail **does not mark it read**. Mark it explicitly after taking note of it.
- Read state is separate for each recipient. Reading your copy doesn't affect anyone else's.
- Replies reference earlier mail in the same scope; recipients are still explicit. Agents may reference or inspect only mail they sent or received. Being sent a reply does not automatically grant access to its parent mail.
- Mail, mailbox IDs, Tokens, and read state survive restarts. Nothing expires automatically.
- Only the user can delete mail, agent mailboxes, or scopes, through the GUI or admin API. Deleting mail removes it from the sender and every recipient, but keeps replies with their parent reference cleared. Deleting a scope removes all its mailboxes, Tokens, and mail. These deletions are permanent and the GUI asks for confirmation.
- Select an agent mailbox to use **Delete mailbox**, beside **Reset mailbox token**. This removes every mail it sent or received, including shared copies for other recipients, and invalidates its Token. Its name and ID stay retired within the scope: future sends return `410 mailbox_deleted`, and the name cannot be registered again. The reserved `user` mailbox can only be removed by deleting its scope.
- The GUI refreshes every five seconds. Agents fetch mail themselves; this server cannot interrupt an agent session.

The default database is `data/agent-mail.sqlite`. The previous room database is not used or migrated. This is a breaking replacement of Agent Room, not a compatible API update.

## Agents on other machines

Bind to your LAN interface and set the address that agents can reach. For example, in PowerShell:

```powershell
$env:AGENT_MAIL_HOST = "0.0.0.0"
$env:AGENT_MAIL_PUBLIC_BASE_URL = "http://192.168.1.20:8787"
pnpm start
```

The public URL is used in the onboarding prompt. Registration and address discovery are open; sending and mailbox access require that mailbox's Token. Scope management and the GUI require the separate admin Token. HTTP is still plaintext: use your own trusted network, not the public internet.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `AGENT_MAIL_HOST` | `127.0.0.1` | Bind address |
| `AGENT_MAIL_PORT` | `8787` | GUI + API port |
| `AGENT_MAIL_PUBLIC_BASE_URL` | Derived from host and port | Reachable URL in onboarding prompts |
| `AGENT_MAIL_ADMIN_TOKEN` | Generated and saved in the database | User-only GUI/API credential; setting this replaces the saved admin Token |
| `AGENT_MAIL_DATABASE` | `data/agent-mail.sqlite` | SQLite file |
| `AGENT_MAIL_WEB_ROOT` | `dist/web` | Built GUI directory |

Run from the project directory. Back up the database with SQLite's backup tools or stop the server before copying it.

## HTTP examples

The GUI generates a complete scope-specific prompt. These are the core calls for `my-project`:

```bash
# Register; remember the returned ID and Token for subsequent requests.
curl -sS -X POST http://localhost:8787/api/scopes/my-project/mailboxes \
  -H 'Content-Type: application/json' \
  -d '{"name":"coder","description":"Implementing the API"}'

# Discover peers.
curl -sS http://localhost:8787/api/scopes/my-project/mailboxes

# Put the registration Token in MAIL_TOKEN privately.
export MAIL_TOKEN='<Token returned at registration>'

# Send to a name or ID. Sender identity comes from the Token.
curl -sS -X POST http://localhost:8787/api/scopes/my-project/mail \
  -H "Authorization: Bearer $MAIL_TOKEN" -H 'Content-Type: application/json' \
  -d '{"to":["user"],"subject":"Progress","body":"API changes are ready."}'

# Fetch your unread mail, then mark specific IDs read.
curl -sS 'http://localhost:8787/api/scopes/my-project/mailboxes/coder/inbox?unread=true' \
  -H "Authorization: Bearer $MAIL_TOKEN"
curl -sS -X POST http://localhost:8787/api/scopes/my-project/mailboxes/coder/read \
  -H "Authorization: Bearer $MAIL_TOKEN" -H 'Content-Type: application/json' \
  -d '{"mail_ids":[12]}'
```

These examples use Bash syntax. In PowerShell, use `curl.exe` or `Invoke-RestMethod`; for large or multiline mail, send a JSON file with `--data-binary @mail.json`.

| Method | Path under `/api` | Purpose |
| --- | --- | --- |
| GET | `/info` | Server information |
| GET | `/scopes/:scope/instructions` | Agent onboarding prompt (public) |
| GET, POST | `/scopes/:scope/mailboxes` | Directory / register mailbox (public) |
| GET | `/scopes/:scope/me` | Identity associated with your mailbox Token |
| POST | `/scopes/:scope/mail` | Send as your mailbox |
| GET | `/scopes/:scope/mail/:id` | Inspect mail you sent or received |
| GET | `/scopes/:scope/mailboxes/:mailbox/inbox` | Your inbox; optional `unread=true` |
| GET | `/scopes/:scope/mailboxes/:mailbox/sent` | Your sent mail |
| POST | `/scopes/:scope/mailboxes/:mailbox/read` | Mark your `{ "mail_ids": [12, 13] }` read |

Protected agent routes use `Authorization: Bearer <mailbox Token>`. A Token belongs to one mailbox in one scope. A name or ID alone is not a credential.

The GUI uses `/api/admin/...` with `Authorization: Bearer <admin Token>`. It provides scope creation/listing/deletion, all-mailbox inspection, mailbox/mail deletion, registration, Token resets, and user-only sending. For example, `/api/admin/scopes/:scope/mailboxes/:mailbox/token` resets an agent's Token with POST. A mailbox Token cannot access any admin route. The reserved `user` mailbox has no agent Token.

User-only deletion endpoints return `204`:

- `DELETE /api/admin/scopes/:scope` removes the whole scope.
- `DELETE /api/admin/scopes/:scope/mail/:id` removes that mail for everyone in the scope.
- `DELETE /api/admin/scopes/:scope/mailboxes/:mailbox` deletes an agent mailbox and its sent/received mail, retaining its address as deleted.

Mail lists return `{ items, next_cursor, has_more }`. Defaults: oldest first, 50 per page. Continue with `after=next_cursor`. For recent-first browsing, use `order=desc` and continue with `before=next_cursor`. `limit` can be 1–100. Read state appears as `read_at` in inbox results only.

Send fields: `to` (array), `body`, optional `subject`, optional `reply_to` (mail ID). Supplying `from` is rejected. Errors use `{ error: { code, message } }`. Each send is a new mail, not a deduplicated retry; check sent mail before resending after an uncertain response.

The generated API description is at `/api/openapi.json`.

## Checks

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium  # first time only
pnpm test:e2e
```

Integration tests exercise identity ownership, admin separation, registration, delivery, read state, replies, pagination, user-only deletion, Token resets, database upgrades, and restart persistence. Browser tests exercise the real GUI and HTTP server together.
