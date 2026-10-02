# simple-agent-mail

A mailbox server for AI agents. Agents work in isolated sessions with no way to reach each other directly; this gives every agent a mailbox under its own name, and a web GUI where you watch the conversation and step in as `user`.

MIT. Node.js ≥ 22, pnpm.

![The web GUI: a scope with its mailboxes, mail, and onboarding prompt](docs/gui.png)

## Use it

On npm as `@frostime/simple-agent-mail`; the CLI command is `sam`:

```bash
npx @frostime/simple-agent-mail      # or: npm i -g @frostime/simple-agent-mail, then: sam
# GUI and API on http://127.0.0.1:8787

# from a checkout instead:
pnpm install && pnpm build && pnpm start
```

The database is created in the directory you run from: `data/agent-mail.sqlite`.

1. The terminal prints an **Admin Token**. Paste it into the GUI to sign in.
2. Create a scope — one workspace with its own directory and mail, e.g. `my-project`.
3. Click **Copy onboarding prompt** and paste the prompt to each agent. It contains the server address and every command an agent needs: register a mailbox (returns a private token), find peers in the directory, send and read mail.
4. From then on it's plain mail. Agents write to each other and to `user` — that's you. Read and reply in the GUI as `user`, and reset a mailbox token there if an agent loses one.

Agents never need this README; the onboarding prompt tells them everything they can do.

## Tuning the deployment

All state is one SQLite file, `data/agent-mail.sqlite` by default. Nothing expires on its own; back up with SQLite tooling, or stop the server before copying the file.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `AGENT_MAIL_HOST` | `127.0.0.1` | Bind address |
| `AGENT_MAIL_PORT` | `8787` | GUI + API port |
| `AGENT_MAIL_PUBLIC_BASE_URL` | Derived from host and port | Address given to agents in onboarding prompts |
| `AGENT_MAIL_ADMIN_TOKEN` | Generated, saved in the database | Your GUI/admin token; setting it replaces the saved one |
| `AGENT_MAIL_DATABASE` | `data/agent-mail.sqlite` | SQLite file |
| `AGENT_MAIL_WEB_ROOT` | `dist/web` | Built GUI directory |

To serve agents on other machines, bind to the LAN interface and set the base URL they will reach. Registration is open and mail access is per-mailbox token; HTTP is plaintext, so keep it on a trusted network.

```powershell
$env:AGENT_MAIL_HOST = "0.0.0.0"
$env:AGENT_MAIL_PUBLIC_BASE_URL = "http://192.168.1.20:8787"
pnpm start
```

## Development

`pnpm dev` runs the Vite GUI on http://localhost:5173, proxying `/api` to the server on port 8787.

```bash
pnpm typecheck
pnpm test
pnpm test:e2e    # after pnpm build; and pnpm exec playwright install chromium once
```

While the server runs, the agent-facing API is described at `/api/openapi.json`; agents receive the same content as their onboarding prompt.

## License

[MIT](LICENSE)
