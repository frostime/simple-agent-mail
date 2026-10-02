import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { ApiError } from "./core.js";
import type { SqliteDatabase } from "./storage/sqlite/database.js";

export function newMailboxToken(): string {
  const digits = "0123456789";
  const uppercase = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const lowercase = "abcdefghijklmnopqrstuvwxyz";
  const alphabet = digits + uppercase + lowercase;
  const pick = (characters: string) => characters[randomInt(characters.length)]!;
  const characters = [pick(digits), pick(uppercase), pick(lowercase)];
  while (characters.length < 8) characters.push(pick(alphabet));
  for (let index = characters.length - 1; index > 0; index--) {
    const other = randomInt(index + 1);
    [characters[index], characters[other]] = [characters[other]!, characters[index]!];
  }
  return characters.join("");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function bearerToken(authorization: string | undefined): string {
  const match = authorization?.match(/^Bearer\s+(\S+)$/i);
  if (!match) throw new ApiError(401, "token_required", "A Bearer token is required.");
  return match[1]!;
}

export function requireAdmin(authorization: string | undefined, adminToken: string): void {
  const supplied = Buffer.from(hashToken(bearerToken(authorization)), "hex");
  const expected = Buffer.from(hashToken(adminToken), "hex");
  if (!timingSafeEqual(supplied, expected)) {
    throw new ApiError(401, "invalid_admin_token", "The admin token is invalid.");
  }
}

// Keep the generated admin token so the user can retrieve it from the terminal
// after restarting. Agent tokens are stored only as hashes and reset if lost.
export function loadAdminToken(database: SqliteDatabase, configuredToken?: string): string {
  const saved = database.prepare("SELECT value FROM server_settings WHERE name = 'admin_token'")
    .get() as { value: string } | undefined;
  const token = configuredToken || saved?.value || randomBytes(24).toString("base64url");
  database.prepare("INSERT INTO server_settings(name, value) VALUES ('admin_token', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value")
    .run(token);
  return token;
}
