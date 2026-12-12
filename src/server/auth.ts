import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { ApiError } from "./core.js";
import type { SqliteDatabase } from "./storage/sqlite/database.js";

// Start with a digit so a private CLI identity never doubles as a command or mailbox name.
export function newMailboxToken(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  return String(randomInt(2, 10)) + Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join("");
}

export function bearerToken(authorization: string | undefined): string {
  const match = authorization?.match(/^Bearer\s+(\S+)$/i);
  if (!match) throw new ApiError(401, "token_required", "A Bearer token is required.");
  return match[1]!;
}

export function requireAdmin(authorization: string | undefined, adminToken: string): void {
  const supplied = createHash("sha256").update(bearerToken(authorization)).digest();
  const expected = createHash("sha256").update(adminToken).digest();
  if (!timingSafeEqual(supplied, expected)) {
    throw new ApiError(401, "invalid_admin_token", "The admin token is invalid.");
  }
}

// Keep the generated admin token so the user can retrieve it from the terminal
// after restarting.
export function loadAdminToken(database: SqliteDatabase, configuredToken?: string): string {
  const saved = database.prepare("SELECT value FROM server_settings WHERE name = 'admin_token'")
    .get() as { value: string } | undefined;
  const token = configuredToken || saved?.value || randomBytes(24).toString("base64url");
  database.prepare("INSERT INTO server_settings(name, value) VALUES ('admin_token', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value")
    .run(token);
  return token;
}
