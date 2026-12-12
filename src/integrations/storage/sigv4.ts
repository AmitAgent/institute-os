import { createHash, createHmac } from "node:crypto";

/**
 * AWS Signature Version 4 query-string signing (presigned URLs) for S3-compatible storage (Phase 23A.1, ADR-0030).
 * Written on `node:crypto` instead of adding the AWS SDK: presigning is the only thing the adapter needs, and it is
 * checked against the worked example in the AWS S3 documentation (tests/unit/storage.test.ts).
 */

export type SigningCredentials = {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
};

const sha256Hex = (value: string) =>
  createHash("sha256").update(value, "utf8").digest("hex");
const hmac = (key: Buffer | string, value: string) =>
  createHmac("sha256", key).update(value, "utf8").digest();

/** RFC 3986 encoding as SigV4 wants it: everything but A-Z a-z 0-9 - _ . ~ is percent-encoded. */
export function uriEncode(value: string, encodeSlash = true): string {
  let out = "";
  for (const byte of Buffer.from(value, "utf8")) {
    const ch = String.fromCharCode(byte);
    if (/[A-Za-z0-9\-_.~]/.test(ch)) out += ch;
    else if (ch === "/" && !encodeSlash) out += ch;
    else out += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

/** 2013-05-24T00:00:00.000Z → 20130524T000000Z */
export const amzDate = (at: Date) =>
  at
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

/**
 * A presigned URL for `method` on `url` (path-style or virtual-host style; the URL is used as given), valid for
 * `expiresIn` seconds from `at`. Only the `host` header is signed; the payload is UNSIGNED-PAYLOAD.
 */
export function presignUrl(input: {
  method: "GET" | "PUT" | "DELETE" | "HEAD";
  url: URL;
  credentials: SigningCredentials;
  expiresIn: number;
  at: Date;
  /** Extra query parameters to sign (e.g. response-content-disposition). */
  query?: Record<string, string>;
}): string {
  const { method, url, credentials, expiresIn, at } = input;
  if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 604800)
    throw new Error("expiresIn must be 1 to 604800 seconds");
  const datetime = amzDate(at);
  const date = datetime.slice(0, 8);
  const scope = `${date}/${credentials.region}/s3/aws4_request`;
  const params: Record<string, string> = {
    ...(input.query ?? {}),
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${credentials.accessKeyId}/${scope}`,
    "X-Amz-Date": datetime,
    "X-Amz-Expires": String(expiresIn),
    "X-Amz-SignedHeaders": "host",
  };
  const canonicalQuery = Object.keys(params)
    .sort()
    .map((k) => `${uriEncode(k)}=${uriEncode(params[k]!)}`)
    .join("&");
  const canonicalPath = uriEncode(decodeURIComponent(url.pathname), false);
  const canonicalRequest = [
    method,
    canonicalPath,
    canonicalQuery,
    `host:${url.host}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    datetime,
    scope,
    sha256Hex(canonicalRequest),
  ].join("\n");
  const kDate = hmac(`AWS4${credentials.secretAccessKey}`, date);
  const kRegion = hmac(kDate, credentials.region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");
  return `${url.origin}${canonicalPath}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}
