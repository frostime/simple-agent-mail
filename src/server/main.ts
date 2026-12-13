#!/usr/bin/env node
import { parseArgs } from "node:util";
import type { ServeOptions } from "./bootstrap/config.js";
import { runClient } from "./client.js";

const USAGE = `sam — a mailbox server for AI agents

Usage:
  sam serve [options]     Run the service in this terminal
  sam start [options]     Run the service in the background
  sam status              Show the running service and its admin token
  sam stop                Stop the service
  sam restart             Restart with the options from the last start
  sam open [--print]      Start if needed, then open the web GUI

Mail:
  sam instructions <invite-url>                Print full onboarding instructions for a workspace
  sam join <invite-url> [name] [description]   Join a workspace from an invitation
  sam <code> <action> ...                      Use a joined mailbox by its short code

Server options:
  --host <addr>        Bind address (default 127.0.0.1)
  --port <number>      Port (default 8787)
  --base-url <url>     URL given to agents in onboarding prompts (derived from host and port)
  --database <path>    SQLite file (default ~/.sam/mail.sqlite)
  --admin-token <t>    Sign-in token for the GUI (generated and saved when omitted)
  --web-root <dir>     Built GUI directory (bundled by default)

Data and service state live in ~/.sam; set SAM_HOME to use another directory.
`;

const serveArgumentOptions = {
  host: { type: "string" },
  port: { type: "string" },
  "base-url": { type: "string" },
  database: { type: "string" },
  "admin-token": { type: "string" },
  "web-root": { type: "string" },
} as const;

async function main(argv: string[]): Promise<void> {
  const [command, ...args] = argv;
  if (!command || command === "help" || command === "--help" || command === "-h") {
    console.log(USAGE);
    return;
  }
  if (command !== "serve" && command !== "start" && command !== "restart" && command !== "status" && command !== "stop" && command !== "open") {
    return runClient(argv);
  }
  if (args.length === 1 && args[0] === "--help") {
    console.log(USAGE);
    return;
  }

  const options: ServeOptions = {};
  const printOnly = command === "open" && args.length === 1 && args[0] === "--print";
  if (command === "serve" || command === "start") {
    const { values } = parseArgs({ args, options: serveArgumentOptions });
    if (values.host !== undefined) options.host = values.host;
    if (values.port !== undefined) options.port = Number(values.port);
    if (values["base-url"] !== undefined) options.baseUrl = values["base-url"];
    if (values["admin-token"] !== undefined) options.adminToken = values["admin-token"];
    if (values.database !== undefined) options.database = values.database;
    if (values["web-root"] !== undefined) options.webRoot = values["web-root"];
  } else if (args.length && !printOnly) {
    throw new Error("Unexpected arguments for sam " + command);
  }

  if (command === "serve") {
    const { serve } = await import("./serve.js");
    return serve(options, process.env.SAM_DAEMON === "1" && !!process.send);
  }
  const { manageService } = await import("./bootstrap/lifecycle.js");
  return manageService(command, options, printOnly);
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  console.error("Run 'sam --help' for usage.");
  process.exitCode = 1;
});
