import type { SqliteDatabase } from "../storage/sqlite/database.js";
import { ApiError, parseAndVerifySecret, secretLookupId } from "../core.js";

export interface CredentialRecord {
  id: string;
  secret_hash: string;
  state: "pending_request" | "active" | "revoked" | "expired";
  room_id: string;
  participant_id: string | null;
  join_request_id: string | null;
  expires_at: string | null;
  revoked_at: string | null;
}

export function bearerCredential(authorization: string | undefined): string {
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new ApiError(401, "missing_credential", "A Bearer credential is required.");
  return match[1]!;
}

export function authenticateCredential(database: SqliteDatabase, wire: string): CredentialRecord {
  const id = secretLookupId(wire, "cred");
  if (!id) throw invalidCredential();
  const credential = database.prepare("SELECT * FROM credentials WHERE id = ?").get(id) as CredentialRecord | undefined;
  if (!credential || !parseAndVerifySecret(wire, "cred", credential.secret_hash)) throw invalidCredential();
  return credential;
}

export function requireActiveCredential(database: SqliteDatabase, wire: string, roomId?: string): CredentialRecord {
  const credential = authenticateCredential(database, wire);
  if (credential.state !== "active" || (credential.expires_at && credential.expires_at <= new Date().toISOString())) {
    throw invalidCredential();
  }
  if (roomId && credential.room_id !== roomId) {
    throw new ApiError(403, "room_scope_mismatch", "The credential does not grant access to this room.");
  }
  return credential;
}

function invalidCredential(): ApiError {
  return new ApiError(401, "invalid_credential", "The credential is invalid, expired, or revoked.");
}
