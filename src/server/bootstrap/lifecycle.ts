import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { dashboardUrl, loadConfig, resolveStart, samHome, type ServeOptions } from "./config.js";
import { openInBrowser } from "./open-browser.js";
import {
  logPath, readRunningService, readStartOptions, removeRunningService, writeStartOptions, type RunningService,
} from "./service-state.js";

export async function openDashboard({ print }: { print?: boolean }) {
  const service = (await currentService()) ?? (await launch(resolveStart(readStartOptions(), {})));
  const url = dashboardUrl(service.config);
  if (print) {
    console.log(url);
    return;
  }
  console.log(`Dashboard: ${url}\nFor GUI sign-in, run 'sam server status --show-token'.`);
  openInBrowser(url);
}

export async function startService(command: "start" | "restart", { reset, ...flags }: ServeOptions & { reset?: boolean }) {
  // Resolve and validate before stopping a working server. A failed launch must
  // leave the previous saved options available for the next start.
  const plan = resolveStart(reset ? {} : readStartOptions(), flags);
  const flagCount = Object.keys(flags).length;
  const changeSettings = reset || flagCount > 0;
  const running = await currentService();
  if (running && command === "start") {
    if (changeSettings && !matches(running, plan)) {
      const hint = flagCount === 1 && flags.port !== undefined && !reset
        ? `Run 'sam server restart --port ${flags.port}' to change the port.`
        : "Use 'sam server restart' with the requested options to apply changes.";
      throw new Error(`SAM is already running on port ${running.config.port} with different settings.\n${hint}`);
    }
    if (reset) writeStartOptions(plan.options);
    printStatus(running.config, running.pid);
    return;
  }
  if (reset || (running && running.config.databasePath !== plan.config.databasePath)) {
    console.error(`Starting with database: ${plan.config.databasePath}`);
  }
  if (running) await stop(running);
  const service = await launch(plan);
  if (changeSettings) writeStartOptions(plan.options);
  printStatus(service.config, service.pid);
}

export async function stopService() {
  const service = await currentService();
  if (service) await stop(service);
  console.log(service ? "SAM background server stopped." : "No SAM background server is running.");
}

export async function showStatus({ showToken }: { showToken?: boolean }) {
  const service = await currentService();
  if (!service) {
    printStatus(loadConfig(readStartOptions()));
    console.log("Run 'sam server start' to start the background server.");
    process.exitCode = 1;
    return;
  }
  printStatus(service.config, service.pid);
  if (showToken) console.log(`Admin Token: ${readAdminToken(service.config.databasePath)}`);
}

export async function showLogs({ follow }: { follow?: boolean }) {
  const file = logPath();
  if (!fs.existsSync(file) && !follow) {
    console.log("No background server log yet.");
    return;
  }
  let offset = 0;
  do {
    const size = fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
    if (size < offset) offset = 0;
    if (size > offset) {
      const entries = fs.createReadStream(file, { start: offset, end: size - 1 });
      for await (const chunk of entries) {
        if (!process.stdout.write(chunk)) await once(process.stdout, "drain");
      }
      offset = size;
    }
    if (follow) await delay(500);
  } while (follow);
}

function printStatus(config: RunningService["config"], pid?: number) {
  const { host, port, publicBaseUrl, databasePath } = config;
  console.log("SAM background server");
  console.log(pid ? `Status: Running\nPID: ${pid}` : "Status: Stopped\n\nSaved configuration (next start):");
  console.log(`Listen: ${host.includes(":") ? `[${host}]` : host}:${port}`);
  console.log(`Dashboard: ${dashboardUrl(config)}\nPublic URL: ${publicBaseUrl}`);
  console.log(`Database: ${databasePath}\nLog: ${logPath()}`);
}

function matches(service: RunningService, { config, adminToken }: ReturnType<typeof resolveStart>) {
  const current = service.config;
  return current.host === config.host && current.port === config.port && current.publicBaseUrl === config.publicBaseUrl
    && current.databasePath === config.databasePath && current.webRoot === config.webRoot
    && (adminToken === undefined || readAdminToken(current.databasePath) === adminToken);
}

function readAdminToken(databasePath: string) {
  const db = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    return db.prepare("SELECT value FROM server_settings WHERE name = 'admin_token'").pluck().get();
  } finally {
    db.close();
  }
}

async function currentService() {
  const service = readRunningService();
  if (!service) return;
  if (!alive(service.pid)) {
    removeRunningService(service.instanceId);
    console.error("Removed stale service state.");
    return;
  }
  await control(service, "GET");
  return service;
}

async function stop(service: RunningService) {
  await control(service, "POST");
  const deadline = Date.now() + 10_000;
  while (alive(service.pid)) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for SAM to stop.");
    await delay(100);
  }
}

async function launch({ config, adminToken }: ReturnType<typeof resolveStart>): Promise<RunningService> {
  const args = ["server", "run", "--host", config.host, "--port", String(config.port), "--base-url", config.publicBaseUrl,
    "--database", config.databasePath, "--web-root", config.webRoot];
  if (adminToken) args.push("--admin-token", adminToken);

  fs.mkdirSync(samHome(), { recursive: true });
  const log = fs.openSync(logPath(), "a", 0o600);
  try {
    // One IPC message after listen + registration, then no connection to the terminal.
    const entry = fileURLToPath(new URL("../main.js", import.meta.url));
    const child = spawn(process.execPath, [entry, ...args], {
      cwd: samHome(), detached: true, windowsHide: true,
      stdio: ["ignore", log, log, "ipc"], env: { ...process.env, SAM_DAEMON: "1" },
    });
    const ready = await new Promise<RunningService>((resolve, reject) => {
      child.once("message", (message: RunningService | { error: string }) => {
        if ("error" in message) reject(new Error(message.error));
        else resolve(message);
      });
      child.once("error", reject);
      child.once("exit", () => reject(new Error("SAM failed to start. Run 'sam server logs' for details.")));
    });
    child.disconnect();
    child.unref();
    return ready;
  } finally {
    fs.closeSync(log);
  }
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
}

async function control({ config, instanceId, pid }: RunningService, method: "GET" | "POST") {
  const result = await fetch(`${dashboardUrl(config)}/api/internal/instance`, {
    method, headers: { authorization: `Bearer ${instanceId}`, connection: "close" }, signal: AbortSignal.timeout(3000),
  }).catch((error) => { throw new Error(`Refusing to manage unverified sam process ${pid}: ${error.message}`); });
  if (!result.ok || (await result.json()).pid !== pid) throw new Error(`Refusing to manage unverified sam process ${pid}.`);
}
