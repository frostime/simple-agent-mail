import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export function newId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}

export function createSecret(prefix: string): { id: string; wire: string; hash: string } {
  const id = `${prefix}_${randomBytes(6).toString("base64url")}`;
  const secret = randomBytes(8).toString("base64url");
  return { id, wire: `${id}.${secret}`, hash: hashSecret(secret) };
}

export function parseAndVerifySecret(
  wire: string,
  expectedPrefix: string,
  expectedHash: string,
): { id: string } | null {
  const separator = wire.indexOf(".");
  if (separator < 1) return null;
  const id = wire.slice(0, separator);
  const secret = wire.slice(separator + 1);
  if (!id.startsWith(`${expectedPrefix}_`) || secret.length < 10) return null;

  const actual = Buffer.from(hashSecret(secret), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected) ? { id } : null;
}

export function secretLookupId(wire: string, expectedPrefix: string): string | null {
  const separator = wire.indexOf(".");
  if (separator < 1) return null;
  const id = wire.slice(0, separator);
  return id.startsWith(`${expectedPrefix}_`) ? id : null;
}

function hashSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function futureIso(hours: number): string {
  return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
}

export function encodeCursor(roomId: string, sequence: number): string {
  return `c1.${Buffer.from(JSON.stringify([roomId, sequence]), "utf8").toString("base64url")}`;
}

export function decodeCursor(cursor: string, roomId: string): number {
  try {
    const [version, payload] = cursor.split(".");
    if (version !== "c1" || !payload) throw new Error();
    const [cursorRoomId, sequence] = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown[];
    if (cursorRoomId !== roomId || !Number.isSafeInteger(sequence) || Number(sequence) < 0) throw new Error();
    return Number(sequence);
  } catch {
    throw new ApiError(400, "invalid_cursor", "The cursor is invalid for this room.");
  }
}
