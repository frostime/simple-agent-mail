// Verifies the built CLI's lifecycle on a real detached process. Never touches
// the real ~/.sam: every command inherits SAM_HOME inside tmp/.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const cli = path.join(workspace, "dist", "server", "main.js");
if (!fs.existsSync(cli)) {
  console.error(`Missing ${cli}. Run 'pnpm build:server' first.`);
  process.exit(2);
}

const scratch = path.join(workspace, "tmp", `lifecycle-${process.pid}-${Date.now()}`);
const home = path.join(scratch, "home");
const cwdA = path.join(scratch, "a");
const cwdB = path.join(scratch, "b");
for (const directory of [home, cwdA, cwdB]) fs.mkdirSync(directory, { recursive: true });

const env = { ...process.env, SAM_HOME: home };
delete env.SAM_DAEMON;
const statePath = path.join(home, "server.json");
let foreground;

function run(args, cwd = cwdA) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 30_000,
  });
  return {
    code: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    timedOut: result.error?.code === "ETIMEDOUT",
  };
}

function ok(args, cwd) {
  const result = run(args, cwd);
  assert.equal(result.timedOut, false, `timed out: sam ${args.join(" ")}`);
  assert.equal(result.code, 0, `failed: sam ${args.join(" ")}\n${result.stderr}`);
  return result;
}

function state() {
  return JSON.parse(fs.readFileSync(statePath, "utf8"));
}

function tryState() {
  try {
    return state();
  } catch {
    return undefined;
  }
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function lastLine(text) {
  return text.trim().split(/\r?\n/).at(-1);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitFor(predicate, timeoutMs, description) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${description}`);
}

async function verify() {
  const initial = run(["status"]);
  assert.equal(initial.code, 1);
  assert.match(initial.stdout, /sam is not running/);
  console.log("ok - status before start");

  const port = await freePort();
  const firstStart = ok(["start", "--port", String(port)]);
  const first = state();
  assert.equal(first.config.port, port);
  assert.equal(first.config.databasePath, path.join(home, "mail.sqlite"));
  assert.match(firstStart.stdout, new RegExp(`127\\.0\\.0\\.1:${port}`));
  const token = firstStart.stdout.match(/Admin Token \(GUI sign-in\): (\S+)/)?.[1];
  assert.ok(token, "start prints the admin token");
  assert.ok(fs.existsSync(path.join(home, "mail.sqlite")), "database lives in SAM_HOME");
  assert.ok(!fs.existsSync(path.join(cwdA, "data")), "start must not create data in the cwd");
  assert.ok(!fs.existsSync(path.join(cwdB, "data")), "start must not create data in another cwd");
  console.log("ok - start from cwd A, database in SAM_HOME");

  const elsewhere = ok(["status"], cwdB);
  assert.match(elsewhere.stdout, new RegExp(`127\\.0\\.0\\.1:${port}`));
  assert.ok(elsewhere.stdout.includes(token), "status from another cwd prints the token");
  console.log("ok - status from cwd B finds the same service and token");

  const duplicate = ok(["start"], cwdB);
  assert.match(duplicate.stdout, /already running/);
  assert.equal(state().pid, first.pid);
  assert.ok(alive(first.pid));
  console.log("ok - duplicate start reuses one process");

  const conflictPort = await freePort();
  const conflict = run(["start", "--port", String(conflictPort)], cwdA);
  assert.equal(conflict.code, 1);
  assert.match(conflict.stderr, /already running/);
  assert.equal(state().pid, first.pid);
  console.log("ok - start refuses new options while running");

  const restarted = ok(["restart"], cwdB);
  const second = state();
  assert.notEqual(second.pid, first.pid);
  assert.equal(second.config.port, port);
  assert.ok(!alive(first.pid), "restart ends the old process");
  assert.ok(restarted.stdout.includes(token), "the admin token survives restart");
  assert.equal((fs.readFileSync(path.join(home, "server.log"), "utf8").includes(token)), false,
    "the daemon log must not contain the admin token");
  console.log("ok - restart keeps port and token; log has no token");

  const stopped = ok(["stop"], cwdB);
  assert.match(stopped.stdout, /sam stopped/);
  assert.ok(!alive(second.pid));
  assert.ok(!fs.existsSync(statePath));
  assert.equal(run(["status"]).code, 1);
  console.log("ok - stop ends the process and clears state");

  const afterStop = ok(["start"], cwdA);
  assert.equal(state().config.port, port);
  assert.match(afterStop.stdout, new RegExp(`127\\.0\\.0\\.1:${port}`));
  console.log("ok - stop/start reuses the saved start options from another cwd");

  const opened = ok(["open", "--print"], cwdB);
  assert.equal(lastLine(opened.stdout), `http://127.0.0.1:${port}`);
  assert.ok(opened.stdout.includes(token), "open prints the admin token for first sign-in");
  console.log("ok - open prints the URL and admin token without launching a browser");

  const daemon = state();
  const foregroundPort = await freePort();
  foreground = spawn(process.execPath, [
    cli, "serve", "--port", String(foregroundPort),
    "--database", path.join(home, "foreground.sqlite"),
  ], { cwd: cwdB, env, stdio: ["ignore", "pipe", "pipe"] });
  let foregroundOutput = "";
  let foregroundError = "";
  foreground.stdout.on("data", (chunk) => { foregroundOutput += chunk; });
  foreground.stderr.on("data", (chunk) => { foregroundError += chunk; });
  await waitFor(() => foregroundOutput.includes("sam is running at"), 15_000, "foreground serve");
  assert.equal(state().pid, daemon.pid, "foreground serve must not replace the daemon's state");
  assert.match(foregroundError, /leaving its service state unchanged/);
  console.log("ok - foreground serve leaves a running daemon's state alone");

  ok(["stop"], cwdA);
  assert.ok(alive(foreground.pid), "stop targets the daemon, not the unregistered foreground server");
  foreground.kill("SIGKILL");
  await waitFor(() => !alive(foreground.pid), 10_000, "foreground exit");
  foreground = undefined;
  console.log("ok - stop after the foreground check targets only the daemon");

  const openedFromStopped = ok(["open", "--print"], cwdB);
  assert.equal(lastLine(openedFromStopped.stdout), `http://127.0.0.1:${port}`);
  assert.ok(alive(state().pid));
  ok(["stop"], cwdB);
  console.log("ok - open starts a stopped service");

  const foreignPort = await freePort();
  fs.writeFileSync(statePath, JSON.stringify({
    pid: process.pid,
    instanceId: "00000000-0000-4000-8000-000000000000",
    startedAt: new Date().toISOString(),
    config: {
      host: "127.0.0.1",
      port: foreignPort,
      publicBaseUrl: `http://127.0.0.1:${foreignPort}`,
      databasePath: path.join(home, "mail.sqlite"),
      webRoot: path.join(workspace, "dist", "web"),
    },
  }, null, 2));
  const refused = run(["stop"]);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /Refusing/);
  assert.ok(alive(process.pid), "stop must not kill an unverified pid");
  fs.rmSync(statePath, { force: true });
  console.log("ok - stop refuses a recorded pid it cannot verify");

  const exited = spawnSync(process.execPath, ["-e", ""]);
  fs.writeFileSync(statePath, JSON.stringify({
    pid: exited.pid,
    instanceId: "00000000-0000-4000-8000-000000000001",
    startedAt: new Date().toISOString(),
    config: {
      host: "127.0.0.1",
      port: foreignPort,
      publicBaseUrl: `http://127.0.0.1:${foreignPort}`,
      databasePath: path.join(home, "mail.sqlite"),
      webRoot: path.join(workspace, "dist", "web"),
    },
  }, null, 2));
  const stale = ok(["stop"]);
  assert.match(stale.stdout, /stale/);
  assert.ok(!fs.existsSync(statePath));
  console.log("ok - stop clears state for a dead pid");
}

let failed = false;
try {
  await verify();
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  const leftover = tryState();
  if (leftover) {
    run(["stop"]);
    if (leftover.pid !== process.pid && alive(leftover.pid)) {
      try { process.kill(leftover.pid, "SIGKILL"); } catch { /* already gone */ }
    }
  }
  if (foreground?.pid && alive(foreground.pid)) {
    try { foreground.kill("SIGKILL"); } catch { /* already gone */ }
  }
  if (!failed) fs.rmSync(scratch, { recursive: true, force: true });
}

if (failed) {
  console.error(`lifecycle verification failed; scratch kept at ${scratch}`);
  process.exitCode = 1;
} else {
  console.log("lifecycle verification passed");
}
