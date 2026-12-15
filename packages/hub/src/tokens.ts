import { createHash, randomBytes } from "node:crypto";

const TOKEN_PREFIX = "bp_";

/** A new bearer token: `bp_` followed by 32 random bytes, base64url-encoded. */
export function generateToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

/** Tokens are stored only as SHA-256 hashes. High-entropy tokens do not need a slow KDF. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Extracts the token from an `Authorization: Bearer …` header. */
export function readBearer(header: string | undefined): string | null {
  if (header === undefined) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  const token = match?.[1];
  return token?.startsWith(TOKEN_PREFIX) ? token : null;
}
