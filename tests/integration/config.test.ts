import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/server/bootstrap/config.js";

describe("plaintext listener safety", () => {
  it("refuses a non-loopback bind without an explicit insecure HTTP acknowledgement", () => {
    expect(() => loadConfig({ AGENT_ROOM_AGENT_HOST: "0.0.0.0" }, process.cwd())).toThrow(
      /ALLOW_INSECURE_HTTP_ON_LAN/,
    );
  });

  it("allows an explicitly acknowledged LAN bind while keeping admin on loopback", () => {
    const config = loadConfig(
      {
        AGENT_ROOM_AGENT_HOST: "0.0.0.0",
        AGENT_ROOM_ALLOW_INSECURE_HTTP_ON_LAN: "true",
      },
      process.cwd(),
    );
    expect(config.agentHost).toBe("0.0.0.0");
    expect(config.adminHost).toBe("127.0.0.1");
    expect(config.allowInsecureHttpOnLan).toBe(true);
  });
});
