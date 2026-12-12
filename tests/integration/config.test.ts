import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig, samHome } from "../../src/server/bootstrap/config.js";

const originalSamHome = process.env.SAM_HOME;
const testHome = path.resolve("tmp", "config-test-home");

afterEach(() => {
  if (originalSamHome === undefined) delete process.env.SAM_HOME;
  else process.env.SAM_HOME = originalSamHome;
});

describe("mail server configuration", () => {
  it("keeps the database in ~/.sam instead of the working directory", () => {
    delete process.env.SAM_HOME;
    expect(samHome()).toBe(path.join(os.homedir(), ".sam"));
    const config = loadConfig({}, "/workspace");
    expect(config.databasePath).toBe(path.join(os.homedir(), ".sam", "mail.sqlite"));
    expect(config.host).toBe("127.0.0.1");
    expect(config.port).toBe(8787);
    expect(config.publicBaseUrl).toBe("http://127.0.0.1:8787");
  });

  it("honors SAM_HOME so tests and alternate profiles stay isolated", () => {
    process.env.SAM_HOME = testHome;
    expect(samHome()).toBe(testHome);
    expect(loadConfig({}).databasePath).toBe(path.join(testHome, "mail.sqlite"));
  });

  it("resolves explicit paths once, independent of the working directory", () => {
    process.env.SAM_HOME = testHome;
    const config = loadConfig({ database: "mail/custom.sqlite", webRoot: "gui" }, "/workspace");
    expect(config.databasePath).toBe(path.resolve("/workspace", "mail/custom.sqlite"));
    expect(config.webRoot).toBe(path.resolve("/workspace", "gui"));

    const absolute = path.resolve(os.tmpdir(), "sam", "explicit.sqlite");
    expect(loadConfig({ database: absolute }).databasePath).toBe(absolute);
  });

  it("allows LAN binding directly and advertises the user's reachable URL", () => {
    process.env.SAM_HOME = testHome;
    const config = loadConfig({
      host: "0.0.0.0",
      port: 9000,
      baseUrl: "http://192.168.1.20:9000/",
    });
    expect(config.host).toBe("0.0.0.0");
    expect(config.port).toBe(9000);
    expect(config.publicBaseUrl).toBe("http://192.168.1.20:9000");
  });

  it("rejects ports outside the TCP range", () => {
    expect(() => loadConfig({ port: 70_000 })).toThrow("--port");
  });
});
