import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dataDirectory = mkdtempSync(path.join(tmpdir(), "agent-mail-e2e-"));
process.env.AGENT_MAIL_DATABASE = path.join(dataDirectory, "agent-mail.sqlite");
process.env.AGENT_MAIL_PORT = "19787";
process.env.AGENT_MAIL_ADMIN_TOKEN = "test-admin-token";
process.env.AGENT_MAIL_WEB_ROOT = path.resolve("dist/web");

await import("../../src/server/main.js");
