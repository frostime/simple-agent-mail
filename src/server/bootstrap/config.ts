import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// dist/server/bootstrap/config.js → the package root, so installed CLIs
// (npx / global install) find their own migrations and GUI regardless of cwd.
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Optional overrides, typically from `sam serve` / `sam start` flags. */
export interface ServeOptions {
  host?: string;
  port?: number;
  baseUrl?: string;
  adminToken?: string;
  database?: string;
  webRoot?: string;
}

export function samHome(): string {
  const override = process.env.SAM_HOME;
  if (!override) return path.join(os.homedir(), ".sam");
  if (!path.isAbsolute(override)) throw new Error("SAM_HOME must be an absolute path.");
  return override;
}

export function loadConfig(options: ServeOptions = {}, cwd = process.cwd()) {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 8787;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("--port must be a valid TCP port.");
  const urlHost = host === "0.0.0.0" || host === "::" ? "localhost" : host.includes(":") ? `[${host}]` : host;
  const url = new URL(options.baseUrl ?? `http://${urlHost}:${port}`);
  if (!["http:", "https:"].includes(url.protocol) || url.href !== url.origin + "/") {
    throw new Error("--base-url must be an HTTP(S) origin, e.g. http://192.168.1.20:8787");
  }
  return {
    host,
    port,
    publicBaseUrl: url.origin,
    adminToken: options.adminToken,
    databasePath: options.database ? path.resolve(cwd, options.database) : path.join(samHome(), "mail.sqlite"),
    migrationsDirectory: path.join(packageRoot, "migrations"),
    webRoot: options.webRoot ? path.resolve(cwd, options.webRoot) : path.join(packageRoot, "dist", "web"),
  };
}
