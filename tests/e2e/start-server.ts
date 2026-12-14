import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { serve } from "../../src/server/serve.js";

const dataDirectory = mkdtempSync(path.join(tmpdir(), "agent-mail-e2e-"));
process.env.SAM_HOME = dataDirectory;
await serve({
  port: 19787,
  adminToken: "test-admin-token",
  database: path.join(dataDirectory, "agent-mail.sqlite"),
  webRoot: path.resolve("dist/web"),
});
