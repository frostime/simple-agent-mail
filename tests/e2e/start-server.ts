import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dataDirectory = mkdtempSync(path.join(tmpdir(), "agent-room-e2e-"));
process.env.AGENT_ROOM_DATABASE = path.join(dataDirectory, "agent-room.sqlite");
process.env.AGENT_ROOM_AGENT_PORT = "19787";
process.env.AGENT_ROOM_ADMIN_PORT = "19788";
process.env.AGENT_ROOM_WEB_ROOT = path.resolve("dist/web");

await import("../../src/server/main.js");
