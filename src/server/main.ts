#!/usr/bin/env node
import { parseArgs } from "node:util";
import { serve } from "./serve.js";
import type { ServeOptions } from "./bootstrap/config.js";

const USAGE = `sam — a mailbox server for AI agents

Usage:
  sam serve [options]

Options:
  --host <addr>        Bind address (default 127.0.0.1)
  --port <number>      Port (default 8787)
  --base-url <url>     URL given to agents in onboarding prompts (derived from host and port)
  --database <path>    SQLite file (default ./data/agent-mail.sqlite)
  --admin-token <t>    Sign-in token for the GUI (generated and saved when omitted)
  --web-root <dir>     Built GUI directory (bundled by default)

Start the server with 'sam serve'.
`;

function stringOption(value: string | boolean | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function toServeOptions(values: Record<string, string | boolean | undefined>) {
  const options: ServeOptions = {};
  const host = stringOption(values.host);
  const port = stringOption(values.port);
  const baseUrl = stringOption(values["base-url"]);
  const adminToken = stringOption(values["admin-token"]);
  const database = stringOption(values.database);
  const webRoot = stringOption(values["web-root"]);
  if (host !== undefined) options.host = host;
  if (port !== undefined) options.port = Number(port);
  if (baseUrl !== undefined) options.baseUrl = baseUrl;
  if (adminToken !== undefined) options.adminToken = adminToken;
  if (database !== undefined) options.database = database;
  if (webRoot !== undefined) options.webRoot = webRoot;
  return options;
}

async function main(argv: string[]): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({
      options: {
        help: { type: "boolean" },
        host: { type: "string" },
        port: { type: "string" },
        "base-url": { type: "string" },
        database: { type: "string" },
        "admin-token": { type: "string" },
        "web-root": { type: "string" },
      },
      allowPositionals: true,
      args: argv,
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  const [command] = parsed.positionals;
  if (parsed.values.help) {
    console.log(USAGE);
    return;
  }
  if (command !== "serve") {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  await serve(toServeOptions(parsed.values));
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
