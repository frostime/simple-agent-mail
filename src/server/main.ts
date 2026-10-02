#!/usr/bin/env node
import { createApp } from "./app.js";
import { loadConfig } from "./bootstrap/config.js";
import { loadAdminToken } from "./auth.js";
import { openDatabase } from "./storage/sqlite/database.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const database = openDatabase(config.databasePath, config.migrationsDirectory);
  const adminToken = loadAdminToken(database, config.adminToken);
  const app = await createApp({
    database,
    adminToken,
    publicBaseUrl: config.publicBaseUrl,
    webRoot: config.webRoot,
    logger: true,
  });
  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (error) {
    database.close();
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
      console.error(`Port ${config.port} is already in use. Stop the other server or set AGENT_MAIL_PORT.`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }
  console.log(`sam is running at ${config.publicBaseUrl}`);
  console.log(`Database: ${config.databasePath}`);
  console.log(`Admin Token (GUI sign-in): ${adminToken}`);
  const close = async () => {
    await app.close();
    database.close();
  };
  process.once("SIGINT", () => void close());
  process.once("SIGTERM", () => void close());
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
