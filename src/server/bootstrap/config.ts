import path from "node:path";
import { fileURLToPath } from "node:url";

// dist/server/bootstrap/config.js → the package root, so installed CLIs
// (npx / global install) find their own migrations and GUI regardless of cwd.
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Optional overrides, typically from `sam serve` flags. */
export interface ServeOptions {
  host?: string;
  port?: number;
  baseUrl?: string;
  adminToken?: string;
  database?: string;
  webRoot?: string;
}

export function loadConfig(options: ServeOptions = {}, cwd = process.cwd()) {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 8787;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("--port must be a valid TCP port.");
  const urlHost = host === "0.0.0.0" || host === "::" ? "localhost" : host.includes(":") ? `[${host}]` : host;
  return {
    host,
    port,
    publicBaseUrl: (options.baseUrl ?? `http://${urlHost}:${port}`).replace(/\/$/, ""),
    adminToken: options.adminToken,
    databasePath: options.database ?? path.join(cwd, "data", "agent-mail.sqlite"),
    migrationsDirectory: path.join(packageRoot, "migrations"),
    webRoot: options.webRoot ?? path.join(packageRoot, "dist", "web"),
  };
}
