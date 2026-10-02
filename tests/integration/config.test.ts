import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/server/bootstrap/config.js";

describe("mail server configuration", () => {
  it("uses one listener and a new database without touching room data", () => {
    const config = loadConfig({}, "/workspace");
    expect(config.host).toBe("127.0.0.1");
    expect(config.port).toBe(8787);
    expect(config.publicBaseUrl).toBe("http://127.0.0.1:8787");
    expect(config.databasePath).toBe(path.join("/workspace", "data", "agent-mail.sqlite"));
  });

  it("allows LAN binding directly and advertises the user's reachable URL", () => {
    const config = loadConfig({
      AGENT_MAIL_HOST: "0.0.0.0",
      AGENT_MAIL_PORT: "9000",
      AGENT_MAIL_PUBLIC_BASE_URL: "http://192.168.1.20:9000/",
    });
    expect(config.host).toBe("0.0.0.0");
    expect(config.port).toBe(9000);
    expect(config.publicBaseUrl).toBe("http://192.168.1.20:9000");
  });
});
