import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import Database from "better-sqlite3";
import { loadConfig, samHome, type ServeOptions } from "./config.js";
import { openInBrowser } from "./open-browser.js";
import {
  logPath, readRunningService, readStartOptions, removeRunningService, writeStartOptions, type RunningService,
} from "./service-state.js";

export async function manageService(command: "start" | "restart" | "status" | "stop" | "open", options: ServeOptions, printOnly: boolean) {
  let service = readRunningService();
  if (service && !alive(service.pid)) {
    removeRunningService(service.instanceId);
    console.log("Removed stale service state.");
    service = undefined;
  }
  if (command === "stop" || command === "restart") {
    if (service) {
      await control(service, "POST");
      const deadline = Date.now() + 10_000;
      while (alive(service.pid)) {
        if (Date.now() > deadline) throw new Error("Timed out waiting for sam to stop.");
        await delay(100);
      }
      console.log("sam stopped.");
      service = undefined;
    } else if (command === "stop") {
      console.log("sam is not running.");
    }
    if (command === "stop") return;
  }

  if (service) {
    await control(service, "GET");
    if (Object.keys(options).length) throw new Error("sam is already running. Stop it before changing options.");
    console.log(`sam is already running at ${service.config.publicBaseUrl}`);
  } else if (command === "status") {
    console.log("sam is not running.");
    process.exitCode = 1;
    return;
  } else {
    service = await start(options);
    console.log(`sam is running at ${service.config.publicBaseUrl}`);
  }

  const { publicBaseUrl, databasePath } = service.config;
  console.log(`Database: ${databasePath}\nLog: ${logPath()}`);
  const db = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    const token = db.prepare("SELECT value FROM server_settings WHERE name = 'admin_token'").pluck().get();
    console.log(`Admin Token (GUI sign-in): ${token}`);
  } finally {
    db.close();
  }
  if (command === "open") {
    if (printOnly) console.log(publicBaseUrl);
    else openInBrowser(publicBaseUrl);
  }
}

async function start(overrides: ServeOptions): Promise<RunningService> {
  const { adminToken, ...options } = { ...readStartOptions(), ...overrides };
  if (options.database) options.database = path.resolve(options.database);
  if (options.webRoot) options.webRoot = path.resolve(options.webRoot);
  const config = loadConfig(options);
  const args = ["serve", "--host", config.host, "--port", String(config.port), "--base-url", config.publicBaseUrl,
    "--database", config.databasePath, "--web-root", config.webRoot];
  if (adminToken) args.push("--admin-token", adminToken);

  fs.mkdirSync(samHome(), { recursive: true });
  const logFile = logPath();
  const log = fs.openSync(logFile, "a", 0o600);
  try {
    // One IPC message after listen + registration, then no connection to the terminal.
    const entry = fileURLToPath(new URL("../main.js", import.meta.url));
    const child = spawn(process.execPath, [entry, ...args], {
      cwd: samHome(), detached: true, windowsHide: true,
      stdio: ["ignore", log, log, "ipc"], env: { ...process.env, SAM_DAEMON: "1" },
    });
    const ready = await new Promise<RunningService>((resolve, reject) => {
      child.once("message", (record: RunningService) => resolve(record));
      child.once("error", reject);
      child.once("exit", () => reject(new Error(`sam failed to start. See ${logFile}.`)));
    });
    child.disconnect();
    child.unref();
    writeStartOptions(options);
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
  // Use the actual bind address, not the externally advertised invitation URL.
  let host = config.host;
  if (host === "0.0.0.0") host = "127.0.0.1";
  if (host === "::") host = "::1";
  const url = `http://${host.includes(":") ? `[${host}]` : host}:${config.port}/api/internal/instance`;
  const result = await fetch(url, {
    method, headers: { authorization: `Bearer ${instanceId}`, connection: "close" }, signal: AbortSignal.timeout(3000),
  }).catch((error) => { throw new Error(`Refusing to manage unverified sam process ${pid}: ${error.message}`); });
  if (!result.ok || (await result.json()).pid !== pid) throw new Error(`Refusing to manage unverified sam process ${pid}.`);
}
