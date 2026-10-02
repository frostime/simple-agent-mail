import { createApp } from "./app.js";
import { loadAdminToken } from "./auth.js";
import { loadConfig, type ServeOptions } from "./bootstrap/config.js";
import { openDatabase } from "./storage/sqlite/database.js";

/** Open the database, start the HTTP server, print the access banner. */
export async function serve(options: ServeOptions = {}): Promise<void> {
  const config = loadConfig(options);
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
      console.error(`Port ${config.port} is already in use. Stop the other server or pass another --port.`);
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
