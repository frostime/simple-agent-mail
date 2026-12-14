import fs from "node:fs";
import path from "node:path";
import { samHome, type ServeOptions } from "./config.js";

// Only background services publish a record. The instance code is private and
// changes on every start; the CLI never sends a termination signal to a PID.
export interface RunningService {
  pid: number;
  instanceId: string;
  config: { host: string; port: number; publicBaseUrl: string; databasePath: string; webRoot: string };
}

const statePath = () => path.join(samHome(), "server.json");
const optionsPath = () => path.join(samHome(), "start.json");
export const logPath = () => path.join(samHome(), "server.log");

export function readStartOptions(): ServeOptions {
  const file = optionsPath();
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
}

export function writeStartOptions(options: ServeOptions) {
  fs.writeFileSync(optionsPath(), JSON.stringify(options, null, 2), { mode: 0o600 });
}

export function readRunningService(): RunningService | undefined {
  const file = statePath();
  if (!fs.existsSync(file)) return undefined;
  const record: RunningService = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Number.isInteger(record.pid) || record.pid <= 0 || !record.instanceId || !record.config?.port) {
    throw new Error(`Invalid service state in ${file}.`);
  }
  return record;
}

export function writeRunningService(record: RunningService) {
  fs.writeFileSync(statePath(), JSON.stringify(record, null, 2), { flag: "wx", mode: 0o600 });
}

export function removeRunningService(instanceId: string) {
  if (readRunningService()?.instanceId === instanceId) fs.unlinkSync(statePath());
}
