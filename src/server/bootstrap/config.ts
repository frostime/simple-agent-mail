import path from "node:path";
import { fileURLToPath } from "node:url";

// dist/server/bootstrap/config.js → the package root, so installed CLIs
// (npx / global install) find their own migrations and GUI regardless of cwd.
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

export function loadConfig(environment: NodeJS.ProcessEnv = process.env, cwd = process.cwd()) {
  const host = environment.AGENT_MAIL_HOST ?? "127.0.0.1";
  const port = Number(environment.AGENT_MAIL_PORT ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("AGENT_MAIL_PORT must be a valid TCP port.");
  const urlHost = host === "0.0.0.0" || host === "::" ? "localhost" : host.includes(":") ? `[${host}]` : host;
  return {
    host,
    port,
    publicBaseUrl: (environment.AGENT_MAIL_PUBLIC_BASE_URL ?? `http://${urlHost}:${port}`).replace(/\/$/, ""),
    adminToken: environment.AGENT_MAIL_ADMIN_TOKEN,
    databasePath: environment.AGENT_MAIL_DATABASE ?? path.join(cwd, "data", "agent-mail.sqlite"),
    migrationsDirectory: path.join(packageRoot, "migrations"),
    webRoot: environment.AGENT_MAIL_WEB_ROOT ?? path.join(packageRoot, "dist", "web"),
  };
}
