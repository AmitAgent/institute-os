import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";
import { GoogleYouTubeClient } from "@/integrations/youtube/google";
import {
  decryptToken,
  encryptToken,
  keyId,
  pkcePair,
  TokenCryptoError,
} from "@/integrations/youtube/token-crypto";
import { YOUTUBE_SCOPES } from "@/integrations/youtube/types";
import { createHash } from "node:crypto";

const url = "postgresql://user:pass@localhost:5432/institute_os";
const k1 = randomBytes(32);
const k2 = randomBytes(32);

describe("token encryption (30A)", () => {
  it("round-trips, and the stored form never contains the token", () => {
    const sealed = encryptToken(
      { current: k1 },
      "ya29.secret-token",
      "t:c:access",
    );
    expect(sealed).toMatch(/^v1\.[0-9a-f]{8}\./);
    expect(sealed).not.toContain("secret-token");
    expect(decryptToken({ current: k1 }, sealed, "t:c:access")).toEqual({
      plaintext: "ya29.secret-token",
      usedPrevious: false,
    });
    // Same input, different ciphertext each time (random IV).
    expect(encryptToken({ current: k1 }, "x", "c")).not.toBe(
      encryptToken({ current: k1 }, "x", "c"),
    );
  });
  it("is bound to its context: copied to another institute or channel it does not open", () => {
    const sealed = encryptToken(
      { current: k1 },
      "token",
      "tenantA:row1:refresh",
    );
    for (const other of [
      "tenantB:row1:refresh",
      "tenantA:row2:refresh",
      "tenantA:row1:access",
    ])
      expect(() => decryptToken({ current: k1 }, sealed, other)).toThrow(
        TokenCryptoError,
      );
  });
  it("detects tampering and unknown keys; the previous key still opens during rotation", () => {
    const sealed = encryptToken({ current: k1 }, "token", "c");
    const parts = sealed.split(".");
    parts[4] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptToken({ current: k1 }, parts.join("."), "c")).toThrow(
      /tampered/,
    );
    expect(() => decryptToken({ current: k2 }, sealed, "c")).toThrow(
      /unknown_key/,
    );
    expect(decryptToken({ current: k2, previous: k1 }, sealed, "c")).toEqual({
      plaintext: "token",
      usedPrevious: true,
    });
    expect(() => decryptToken({ current: k1 }, "plain-token", "c")).toThrow(
      /malformed/,
    );
    expect(keyId(k1)).toMatch(/^[0-9a-f]{8}$/);
  });
  it("PKCE challenge is the S256 of the verifier", () => {
    const { verifier, challenge } = pkcePair();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(challenge).toBe(
      createHash("sha256").update(verifier).digest("base64url"),
    );
  });
});

function fake(responses: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  return {
    calls,
    fetcher: async (u: string, init: RequestInit) => {
      calls.push({ url: u, init });
      const r = responses.shift()!;
      if (r instanceof Error) throw r;
      return r;
    },
  };
}
const config = {
  clientId: "1234-abc.apps.googleusercontent.com",
  clientSecret: "client-secret-not-real",
};

describe("Google client (30A)", () => {
  it("asks for offline access, consent, PKCE and only the read-only scope", () => {
    const client = new GoogleYouTubeClient(config, fake([]).fetcher);
    const auth = new URL(
      client.authorizationUrl({
        state: "STATE",
        codeChallenge: "CHALLENGE",
        redirectUri: "https://alpha.example.in/api/carryon/youtube/callback",
        scopes: YOUTUBE_SCOPES,
      }),
    );
    expect(auth.origin + auth.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    expect(Object.fromEntries(auth.searchParams)).toEqual({
      client_id: config.clientId,
      redirect_uri: "https://alpha.example.in/api/carryon/youtube/callback",
      response_type: "code",
      scope: "https://www.googleapis.com/auth/youtube.readonly",
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state: "STATE",
      code_challenge: "CHALLENGE",
      code_challenge_method: "S256",
    });
  });

  it("exchanges a code with the verifier and reads tokens and scopes", async () => {
    const { calls, fetcher } = fake([
      Response.json({
        access_token: "AT",
        refresh_token: "RT",
        expires_in: 3599,
        scope: "https://www.googleapis.com/auth/youtube.readonly",
      }),
    ]);
    const grant = await new GoogleYouTubeClient(config, fetcher).exchangeCode({
      code: "CODE",
      codeVerifier: "VERIFIER",
      redirectUri: "https://alpha.example.in/cb",
    });
    expect(grant).toEqual({
      ok: true,
      accessToken: "AT",
      refreshToken: "RT",
      expiresInSeconds: 3599,
      scopes: ["https://www.googleapis.com/auth/youtube.readonly"],
    });
    expect(calls[0]!.url).toBe("https://oauth2.googleapis.com/token");
    expect(
      Object.fromEntries(new URLSearchParams(String(calls[0]!.init.body))),
    ).toMatchObject({
      grant_type: "authorization_code",
      code: "CODE",
      code_verifier: "VERIFIER",
      redirect_uri: "https://alpha.example.in/cb",
    });
  });

  it("maps token failures to codes without Google's text", async () => {
    const cases: [Response | Error, string, boolean][] = [
      [
        Response.json(
          {
            error: "invalid_grant",
            error_description: "Token has been expired or revoked.",
          },
          { status: 400 },
        ),
        "invalid_grant",
        false,
      ],
      [
        Response.json({ error: "invalid_client" }, { status: 401 }),
        "rejected_401",
        false,
      ],
      [new Response("", { status: 503 }), "provider_error", true],
      [Response.json({ access_token: "AT" }), "bad_response", true],
      [new TypeError("fetch failed"), "network", true],
    ];
    for (const [r, code, retryable] of cases) {
      const res = await new GoogleYouTubeClient(
        config,
        fake([r]).fetcher,
      ).refresh("RT");
      expect(res, code).toEqual({ ok: false, code, retryable });
    }
  });

  it("revoke: done, already gone (400), or a failure that says so", async () => {
    const c = (r: Response | Error) =>
      new GoogleYouTubeClient(config, fake([r]).fetcher);
    expect(await c(new Response("", { status: 200 })).revoke("RT")).toEqual({
      ok: true,
      outcome: "revoked",
    });
    expect(await c(new Response("", { status: 400 })).revoke("RT")).toEqual({
      ok: true,
      outcome: "already_invalid",
    });
    expect(await c(new TypeError("x")).revoke("RT")).toEqual({
      ok: false,
      code: "network",
      retryable: true,
    });
  });

  it("reads my channels, dropping malformed ids", async () => {
    const { calls, fetcher } = fake([
      Response.json({
        items: [
          {
            id: "UCabcdefghijklmnopqrstuv",
            snippet: { title: " My Channel " },
          },
          { id: "bad id!", snippet: { title: "x" } },
        ],
      }),
    ]);
    expect(
      await new GoogleYouTubeClient(config, fetcher).myChannels("AT"),
    ).toEqual({
      ok: true,
      channels: [{ id: "UCabcdefghijklmnopqrstuv", title: "My Channel" }],
    });
    expect(
      (calls[0]!.init.headers as Record<string, string>).Authorization,
    ).toBe("Bearer AT");
    expect(calls[0]!.url).toContain("mine=true");
  });
});

describe("YouTube environment (30A)", () => {
  const key = randomBytes(32).toString("base64");
  it("is off by default; on needs a token key; google needs a client", () => {
    expect(parseEnv({ DATABASE_URL: url }).YOUTUBE_DRIVER).toBe("off");
    expect(() =>
      parseEnv({ DATABASE_URL: url, YOUTUBE_DRIVER: "mock" }),
    ).toThrow(/CARRYON_TOKEN_KEY/);
    expect(() =>
      parseEnv({
        DATABASE_URL: url,
        YOUTUBE_DRIVER: "google",
        CARRYON_TOKEN_KEY: key,
      }),
    ).toThrow(/GOOGLE_OAUTH_CLIENT_ID/);
    expect(
      parseEnv({
        DATABASE_URL: url,
        YOUTUBE_DRIVER: "google",
        CARRYON_TOKEN_KEY: key,
        GOOGLE_OAUTH_CLIENT_ID: config.clientId,
        GOOGLE_OAUTH_CLIENT_SECRET: config.clientSecret,
      }).YOUTUBE_DRIVER,
    ).toBe("google");
  });
  it("refuses a short key and a previous key equal to the current one", () => {
    expect(() =>
      parseEnv({ DATABASE_URL: url, CARRYON_TOKEN_KEY: "c2hvcnQ=" }),
    ).toThrow(/32 random bytes/);
    expect(() =>
      parseEnv({
        DATABASE_URL: url,
        CARRYON_TOKEN_KEY: key,
        CARRYON_TOKEN_KEY_PREVIOUS: key,
      }),
    ).toThrow(/must differ/);
  });
});
