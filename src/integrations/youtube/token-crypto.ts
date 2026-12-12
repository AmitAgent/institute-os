import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

/**
 * Token encryption at rest (Phase 30A, ADR-0037): AES-256-GCM with a key from the environment. Every value is bound
 * to where it is stored (the "context", e.g. "<tenant>:<channel row>:refresh"), so a ciphertext copied to another
 * institute's row does not decrypt. Format: v1.<key id>.<iv>.<tag>.<data> (base64url). The key id is the first 8 hex
 * characters of SHA-256(key), so the previous key can still decrypt during a rotation.
 */
export type KeyRing = { current: Buffer; previous?: Buffer | undefined };

export class TokenCryptoError extends Error {
  constructor(readonly reason: "malformed" | "unknown_key" | "tampered") {
    super(`token crypto: ${reason}`);
    this.name = "TokenCryptoError";
  }
}

export const keyId = (key: Buffer) =>
  createHash("sha256").update(key).digest("hex").slice(0, 8);

/** Reads a base64 key of exactly 32 bytes, or throws. */
export function parseKey(base64: string): Buffer {
  const key = Buffer.from(base64, "base64");
  if (key.length !== 32)
    throw new Error("token key must be 32 bytes, base64 encoded");
  return key;
}

const b64 = (b: Buffer) => b.toString("base64url");

export function encryptToken(
  ring: KeyRing,
  plaintext: string,
  context: string,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", ring.current, iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const data = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    keyId(ring.current),
    b64(iv),
    b64(cipher.getAuthTag()),
    b64(data),
  ].join(".");
}

export function decryptToken(
  ring: KeyRing,
  value: string,
  context: string,
): { plaintext: string; usedPrevious: boolean } {
  const parts = value.split(".");
  if (parts.length !== 5 || parts[0] !== "v1")
    throw new TokenCryptoError("malformed");
  const [, id, iv, tag, data] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];
  const key =
    id === keyId(ring.current)
      ? ring.current
      : ring.previous && id === keyId(ring.previous)
        ? ring.previous
        : null;
  if (!key) throw new TokenCryptoError("unknown_key");
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(iv, "base64url"),
    );
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(data, "base64url")),
      decipher.final(),
    ]).toString("utf8");
    return { plaintext, usedPrevious: key !== ring.current };
  } catch {
    throw new TokenCryptoError("tampered");
  }
}

/** PKCE (RFC 7636): a random verifier and its S256 challenge. */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}
