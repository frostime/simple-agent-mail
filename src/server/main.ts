#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { Command } from "commander";
import type { ServeOptions } from "./bootstrap/config.js";
import {
  CODE_PATTERN, discoverMailboxes, fetchInstructions, joinMailbox, listOrReadInbox,
  listSent, replyMail, sendMail, showMailboxStatus, showThread, waitForMail,
} from "./client.js";

const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
const daemon = process.env.SAM_DAEMON === "1" && !!process.send;
const program = createProgram();
if (process.argv.length === 2) {
  program.outputHelp();
} else {
  program.parseAsync().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    if (daemon) process.send!({ error: message });
    console.error(message);
    process.exitCode = 1;
  });
}

function createProgram(): Command {
  const program = new Command()
    .name("sam")
    .description("SAM — Simple Agent Mail")
    .version(pkg.version, "-v, --version", "Show version number")
    .option("-m, --mailbox <code>", "Select a mailbox from 'sam join'")
    .showHelpAfterError("Run 'sam --help' for usage.")
    .addHelpText("after", `
Examples:
  sam open
  sam server start --port 9000
  sam -m 7bc4t inbox
  sam -m 7bc4t send reviewer "Please review."`);

  program.commandsGroup("Getting started:");
  program.command("open")
    .description("Open the local dashboard, starting the background server if needed")
    .option("--print", "Print only the dashboard URL instead of opening a browser")
    .action(async (flags: { print?: boolean }) => {
      const { openDashboard } = await import("./bootstrap/lifecycle.js");
      await openDashboard(flags);
    });
  program.command("join <invite-url> [name] [description]")
    .description("Join a workspace from an invitation")
    .action(async (url: string, name?: string, description?: string) => joinMailbox(url, name, description));
  program.command("instructions <invite-url>")
    .description("Print onboarding instructions for a workspace")
    .action(async (url: string) => fetchInstructions(url));

  const mailboxCommands = new Set<Command>();
  function mailbox(spec: string): Command {
    const command = program.command(spec).helpGroup("Mailbox (requires -m <code>):");
    mailboxCommands.add(command);
    return command;
  }
  program.hook("preAction", (_, action) => {
    if (!mailboxCommands.has(action) && program.opts().mailbox !== undefined) {
      throw new Error("-m is only valid for mailbox commands.");
    }
  });
  function code(): string {
    const value = program.opts<{ mailbox?: string }>().mailbox;
    if (!value) throw new Error("Missing mailbox code. Pass -m <code> (from 'sam join').");
    if (!CODE_PATTERN.test(value)) throw new Error("Invalid mailbox code. Expected a 5-character code from 'sam join'.");
    return value;
  }

  mailbox("me").description("Show mailbox identity and unread count")
    .action(() => showMailboxStatus(code()));
  mailbox("discover").description("List mailboxes and roles in the workspace")
    .action(() => discoverMailboxes(code()));
  mailbox("inbox [id]").description("List inbox mail, or read message <id> and mark it read")
    .option("--unread", "Show only unread mail")
    .action((id: string | undefined, flags: { unread?: boolean }) => listOrReadInbox(code(), { id, unread: flags.unread }));
  mailbox("sent").description("List recent sent mail")
    .action(() => listSent(code()));
  mailbox("send <to> <body>").description("Send to comma-separated recipients; use '-' for stdin")
    .action((to: string, body: string) => sendMail(code(), to, body));
  mailbox("reply <id> <body>").description("Reply to the sender or use --all; use '-' for stdin")
    .option("--all", "Reply to all participants")
    .action((id: string, body: string, flags: { all?: boolean }) => replyMail(code(), id, body, flags.all));
  mailbox("thread <id>").description("Show the conversation around a message")
    .action((id: string) => showThread(code(), id));
  mailbox("wait [seconds]").description("Wait for unread mail (default 300 seconds)")
    .action((seconds?: string) => waitForMail(code(), seconds));

  registerServerCommands(program.command("server").helpGroup("Server:"));
  return program;
}

function registerServerCommands(server: Command) {
  server.description("Manage the local SAM server")
    .showHelpAfterError("Run 'sam server --help' for usage.")
    .addHelpText("after", `
Background settings are saved in ~/.sam (override with an absolute SAM_HOME).
Start and restart reuse saved settings. Use 'restart --reset' to restore defaults.
Only background servers are managed here. Stop a foreground 'run' with Ctrl+C.`);

  for (const command of ["start", "restart"] as const) {
    const description = command === "start"
      ? "Start in the background, or reuse a matching server"
      : "Restart in the background, or start if stopped";
    withServerOptions(server.command(command).description(description))
      .option("--reset", "Ignore saved options and use defaults before applying these flags")
      .addHelpText("after", "\nFlags override saved settings. Changes are saved only after a successful launch.")
      .action(async (flags: ServeOptions & { reset?: boolean }) => {
        const { startService } = await import("./bootstrap/lifecycle.js");
        await startService(command, flags);
      });
  }
  server.command("stop").description("Stop the background server")
    .action(async () => {
      const { stopService } = await import("./bootstrap/lifecycle.js");
      await stopService();
    });
  server.command("status").description("Show background status and active or saved settings")
    .option("--show-token", "Include the running server's admin sign-in token")
    .action(async (flags: { showToken?: boolean }) => {
      const { showStatus } = await import("./bootstrap/lifecycle.js");
      await showStatus(flags);
    });
  server.command("logs").description("Print the background server log")
    .option("-f, --follow", "Keep printing new log entries until Ctrl+C")
    .action(async (flags: { follow?: boolean }) => {
      const { showLogs } = await import("./bootstrap/lifecycle.js");
      await showLogs(flags);
    });
  withServerOptions(server.command("run").description("Run in this terminal without reading or saving background settings"))
    .action(async (flags: ServeOptions) => {
      const { serve } = await import("./serve.js");
      await serve(flags, daemon);
    });
}

function withServerOptions(command: Command) {
  return command
    .option("--host <addr>", "Bind address (initially 127.0.0.1)")
    .option("--port <number>", "TCP port (initially 8787)", Number)
    .option("--base-url <url>", "Public origin for invitations (initially derived from host and port)")
    .option("--database <path>", "SQLite file (initially ~/.sam/mail.sqlite)")
    .option("--admin-token <token>", "Set the GUI sign-in token stored in this database")
    .option("--web-root <dir>", "Built GUI directory (bundled by default)");
}
