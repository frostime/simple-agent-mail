import { createAdminApp } from "./admin-app.js";
import { createAgentApp } from "./agent-app.js";
import { loadConfig, isLoopbackHost } from "./bootstrap/config.js";
import { pruneExpiredMessages } from "./rooms-messages/rooms-messages.js";
import { openDatabase } from "./storage/sqlite/database.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const database = openDatabase(config.databasePath, config.migrationsDirectory);
  const agentBind = `${config.agentHost}:${config.agentPort}`;
  const adminBind = `${config.adminHost}:${config.adminPort}`;

  const agentApp = await createAgentApp({
    database,
    publicBaseUrl: config.publicBaseUrl,
    logger: true,
  });
  const adminApp = await createAdminApp({
    database,
    webRoot: config.webRoot,
    logger: true,
    serviceInfo: {
      protocol_version: "1.0",
      agent_base_url: config.publicBaseUrl,
      agent_bind: agentBind,
      admin_bind: adminBind,
      transport_security: "none",
      insecure_lan_http: !isLoopbackHost(config.agentHost),
    },
  });

  await Promise.all([
    agentApp.listen({ host: config.agentHost, port: config.agentPort }),
    adminApp.listen({ host: config.adminHost, port: config.adminPort }),
  ]);

  console.log(`Agent API: ${config.publicBaseUrl}`);
  console.log(`Admin WebGUI: http://${adminBind}`);
  if (!isLoopbackHost(config.agentHost)) {
    console.error("\nWARNING: THE AGENT API USES PLAINTEXT HTTP ON A NON-LOOPBACK ADDRESS.");
    console.error("Bearer credentials and message contents can be observed by others on the network.");
    console.error("Use only on a trusted private LAN. Never expose this listener to the public internet.\n");
  }

  pruneExpiredMessages(database);
  const retentionTimer = setInterval(() => pruneExpiredMessages(database), 60 * 60 * 1000);
  retentionTimer.unref();

  const close = async () => {
    clearInterval(retentionTimer);
    await Promise.allSettled([agentApp.close(), adminApp.close()]);
    database.close();
  };
  process.once("SIGINT", () => void close().finally(() => process.exit(0)));
  process.once("SIGTERM", () => void close().finally(() => process.exit(0)));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
