import { randomUUID } from "node:crypto";
import { createApp } from "./app.js";
import { loadAdminToken, requireAdmin } from "./auth.js";
import { dashboardUrl, loadConfig, type ServeOptions } from "./bootstrap/config.js";
import { readRunningService, removeRunningService, writeRunningService } from "./bootstrap/service-state.js";
import { openDatabase } from "./storage/sqlite/database.js";

export async function serve(options: ServeOptions = {}, daemon = false): Promise<void> {
  const { host, port, publicBaseUrl, databasePath, migrationsDirectory, webRoot, adminToken: configured } = loadConfig(options);
  const database = openDatabase(databasePath, migrationsDirectory);
  const adminToken = loadAdminToken(database, configured);
  const app = await createApp({ database, adminToken, publicBaseUrl, webRoot, logger: true });
  const instanceId = randomUUID();

  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    await app.close();
    database.close();
    if (daemon) removeRunningService(instanceId);
  }

  if (daemon) {
    // SIGTERM kills a Windows process without running cleanup. Ask this exact
    // instance to close instead, after it has returned the stop response.
    app.route({
      method: ["GET", "POST"], url: "/api/internal/instance", schema: { hide: true },
      handler: async (request, reply) => {
        requireAdmin(request.headers.authorization, instanceId);
        if (request.method === "POST") reply.raw.once("finish", () => void close());
        return { pid: process.pid };
      },
    });
  }

  try {
    await app.listen({ host, port });
    if (daemon) {
      const record = { pid: process.pid, instanceId, config: { host, port, publicBaseUrl, databasePath, webRoot } };
      writeRunningService(record);
      process.send!(record);
    } else {
      if (readRunningService()) console.warn("A background service is registered; leaving its service state unchanged.");
      console.log(`Foreground server (Ctrl+C to stop)\nListen: ${host}:${port}\nDashboard: ${dashboardUrl({ host, port })}\nPublic URL: ${publicBaseUrl}`);
      console.log(`Database: ${databasePath}`);
      console.log(`Admin Token (GUI sign-in): ${adminToken}`);
    }
  } catch (error) {
    await close();
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
      throw new Error(`Port ${port} is already in use. Stop the other server or pass another --port.`);
    }
    throw error;
  }
  process.once("SIGINT", () => void close());
  process.once("SIGTERM", () => void close());
}
