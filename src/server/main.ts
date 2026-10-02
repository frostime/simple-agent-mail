import { createApp } from "./app.js";
import { loadConfig } from "./bootstrap/config.js";
import { openDatabase } from "./storage/sqlite/database.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const database = openDatabase(config.databasePath, config.migrationsDirectory);
  const app = await createApp({
    database,
    publicBaseUrl: config.publicBaseUrl,
    webRoot: config.webRoot,
    logger: true,
  });
  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (error) {
    database.close();
    throw error;
  }
  console.log(`Agent Mail (GUI + API): ${config.publicBaseUrl}`);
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
