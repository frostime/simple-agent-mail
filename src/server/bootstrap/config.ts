import path from "node:path";

export interface ServerConfig {
  agentHost: string;
  agentPort: number;
  adminHost: "127.0.0.1";
  adminPort: number;
  allowInsecureHttpOnLan: boolean;
  publicBaseUrl: string;
  databasePath: string;
  migrationsDirectory: string;
  webRoot: string;
}

export function loadConfig(environment: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): ServerConfig {
  const agentHost = environment.AGENT_ROOM_AGENT_HOST ?? "127.0.0.1";
  const agentPort = parsePort(environment.AGENT_ROOM_AGENT_PORT, 8787);
  const adminPort = parsePort(environment.AGENT_ROOM_ADMIN_PORT, 8788);
  const allowInsecureHttpOnLan = environment.AGENT_ROOM_ALLOW_INSECURE_HTTP_ON_LAN === "true";

  if (!isLoopbackHost(agentHost) && !allowInsecureHttpOnLan) {
    throw new Error(
      "Refusing to bind the plaintext Agent API to a non-loopback address. " +
        "Set AGENT_ROOM_ALLOW_INSECURE_HTTP_ON_LAN=true only for a trusted private network.",
    );
  }

  return {
    agentHost,
    agentPort,
    adminHost: "127.0.0.1",
    adminPort,
    allowInsecureHttpOnLan,
    publicBaseUrl: environment.AGENT_ROOM_PUBLIC_BASE_URL ?? `http://${displayHost(agentHost)}:${agentPort}`,
    databasePath: environment.AGENT_ROOM_DATABASE ?? path.join(cwd, "data", "agent-room.sqlite"),
    migrationsDirectory: environment.AGENT_ROOM_MIGRATIONS ?? path.join(cwd, "migrations"),
    webRoot: environment.AGENT_ROOM_WEB_ROOT ?? path.join(cwd, "dist", "web"),
  };
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host.toLowerCase();
  return normalized === "localhost" || normalized === "::1" || /^127(?:\.\d{1,3}){3}$/.test(normalized);
}

function parsePort(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`Invalid TCP port: ${value}`);
  return port;
}

function displayHost(host: string): string {
  return host.includes(":") ? `[${host}]` : host;
}
