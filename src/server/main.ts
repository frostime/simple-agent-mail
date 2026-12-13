#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { Command } from "commander";
import type { ServeOptions } from "./bootstrap/config.js";
import {
  CODE_PATTERN,
  discoverMailboxes,
  fetchInstructions,
  joinMailbox,
  listOrReadInbox,
  listSent,
  replyMail,
  sendMail,
  showMailboxStatus,
  showThread,
  waitForMail,
} from "./client.js";

const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };

interface ServerFlags {
  host?: string;
  port?: string;
  baseUrl?: string;
  database?: string;
  adminToken?: string;
  webRoot?: string;
}

function toServeOptions(flags: ServerFlags): ServeOptions {
  const options: ServeOptions = {};
  if (flags.host !== undefined) options.host = flags.host;
  if (flags.port !== undefined) options.port = Number(flags.port);
  if (flags.baseUrl !== undefined) options.baseUrl = flags.baseUrl;
  if (flags.adminToken !== undefined) options.adminToken = flags.adminToken;
  if (flags.database !== undefined) options.database = flags.database;
  if (flags.webRoot !== undefined) options.webRoot = flags.webRoot;
  return options;
}

function withServerOptions(command: Command): Command {
  return command
    .option("--host <addr>", "Bind address (default 127.0.0.1)")
    .option("--port <number>", "Port (default 8787)")
    .option("--base-url <url>", "URL given to agents in onboarding prompts (derived from host and port)")
    .option("--database <path>", "SQLite file (default ~/.sam/mail.sqlite)")
    .option("--admin-token <token>", "Sign-in token for the GUI (generated and saved when omitted)")
    .option("--web-root <dir>", "Built GUI directory (bundled by default)");
}

function normalizeLegacyArgv(args: string[]): string[] {
  // Transitional compatibility for `sam <code> <action> ...` → `sam -m <code> <action> ...`.
  if (args.length >= 1 && CODE_PATTERN.test(args[0]!)) {
    const rest = args.slice(1);
    return ["-m", args[0]!, ...(rest.length ? rest : ["--help"])];
  }
  return args;
}

function createProgram(): Command {
  const program = new Command();
  program
    .name("sam")
    .description("A mailbox server and CLI for AI agents")
    .version(pkg.version, "-v, --version", "Show version number")
    .option("-m, --mailbox <code>", "Mailbox short code from 'sam join'")
    .showHelpAfterError("Run 'sam --help' for usage.")
    .addHelpText("after", "\nData and service state live in ~/.sam; set SAM_HOME to use another directory.");

  function requireMailbox(): string {
    const code = program.opts<{ mailbox?: string }>().mailbox;
    if (!code) throw new Error("Missing mailbox code. Pass -m <code> (from 'sam join').");
    if (!CODE_PATTERN.test(code)) {
      throw new Error(`Invalid mailbox code '${code}'. Expected a 5-character code from 'sam join'.`);
    }
    return code;
  }

  // Service commands (lazy-load server & lifecycle so client commands stay fast)
  withServerOptions(
    program.command("serve").description("Run the service in this terminal"),
  ).action(async (flags: ServerFlags) => {
    const { serve } = await import("./serve.js");
    await serve(toServeOptions(flags), process.env.SAM_DAEMON === "1" && !!process.send);
  });

  withServerOptions(
    program.command("start").description("Run the service in the background"),
  ).action(async (flags: ServerFlags) => {
    const { manageService } = await import("./bootstrap/lifecycle.js");
    await manageService("start", toServeOptions(flags), false);
  });

  program
    .command("status")
    .description("Show the running service and its admin token (or mailbox status with -m)")
    .action(async () => {
      if (program.opts<{ mailbox?: string }>().mailbox !== undefined) {
        await showMailboxStatus(requireMailbox());
        return;
      }
      const { manageService } = await import("./bootstrap/lifecycle.js");
      await manageService("status", {}, false);
    });

  program
    .command("stop")
    .description("Stop the background service")
    .action(async () => {
      const { manageService } = await import("./bootstrap/lifecycle.js");
      await manageService("stop", {}, false);
    });

  program
    .command("restart")
    .description("Restart with the options from the last start")
    .action(async () => {
      const { manageService } = await import("./bootstrap/lifecycle.js");
      await manageService("restart", {}, false);
    });

  program
    .command("open")
    .description("Start if needed, then open the web GUI")
    .option("--print", "Print the URL instead of opening a browser")
    .action(async (flags: { print?: boolean }) => {
      const { manageService } = await import("./bootstrap/lifecycle.js");
      await manageService("open", {}, Boolean(flags.print));
    });

  // Mail client commands
  program
    .command("instructions <invite-url>")
    .description("Print full onboarding instructions for a workspace")
    .action(async (inviteUrl: string) => {
      await fetchInstructions(inviteUrl);
    });

  program
    .command("join <invite-url> [name] [description]")
    .description("Join a workspace from an invitation")
    .action(async (inviteUrl: string, name?: string, description?: string) => {
      await joinMailbox(inviteUrl, name, description);
    });

  program
    .command("me")
    .description("Show mailbox identity and unread count (requires -m <code>)")
    .action(async () => {
      await showMailboxStatus(requireMailbox());
    });

  program
    .command("discover")
    .description("List mailboxes and roles in the workspace (requires -m <code>)")
    .action(async () => {
      await discoverMailboxes(requireMailbox());
    });

  program
    .command("inbox [id]")
    .description("List inbox mail, or read message <id> and mark it read (requires -m <code>)")
    .option("--unread", "Show only unread mail")
    .action(async (id: string | undefined, flags: { unread?: boolean }) => {
      await listOrReadInbox(requireMailbox(), { id, unread: flags.unread });
    });

  program
    .command("sent")
    .description("List recent sent mail (requires -m <code>)")
    .action(async () => {
      await listSent(requireMailbox());
    });

  program
    .command("send <to> <body>")
    .description("Send mail to comma-separated recipients; use '-' for stdin (requires -m <code>)")
    .action(async (to: string, body: string) => {
      await sendMail(requireMailbox(), to, body);
    });

  program
    .command("reply <id> <body>")
    .description("Reply to a message; use '-' for stdin (requires -m <code>)")
    .option("--all", "Reply to all participants")
    .action(async (id: string, body: string, flags: { all?: boolean }) => {
      await replyMail(requireMailbox(), id, body, Boolean(flags.all));
    });

  program
    .command("reply-all <id> <body>")
    .description("Reply to all participants in a message (requires -m <code>)")
    .action(async (id: string, body: string) => {
      await replyMail(requireMailbox(), id, body, true);
    });

  program
    .command("thread <id>")
    .description("Show the conversation around a message (requires -m <code>)")
    .action(async (id: string) => {
      await showThread(requireMailbox(), id);
    });

  program
    .command("wait [seconds]")
    .description("Wait for unread mail (default 300; 900 = 15 minutes) (requires -m <code>)")
    .action(async (seconds?: string) => {
      await waitForMail(requireMailbox(), seconds);
    });

  return program;
}

const program = createProgram();
const rawArgs = normalizeLegacyArgv(process.argv.slice(2));
if (rawArgs.length === 0) {
  program.outputHelp();
} else {
  program.parseAsync(rawArgs, { from: "user" }).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
