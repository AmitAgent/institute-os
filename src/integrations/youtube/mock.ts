import { randomUUID } from "node:crypto";
import type {
  ChannelList,
  Failure,
  RevokeResult,
  TokenGrant,
  YouTubeOAuthClient,
} from "./types";

type Method = "exchangeCode" | "refresh" | "revoke" | "myChannels";

/**
 * In-memory Google for development and tests (Phase 30). The "consent screen" sends the browser straight back to the
 * callback with a code. Tokens are random strings; revoked and refreshed tokens are tracked so tests can check that
 * disconnect really revoked. Nothing leaves the process.
 */
export class MockYouTubeClient implements YouTubeOAuthClient {
  readonly kind = "mock" as const;
  channels: { id: string; title: string }[] = [
    { id: "UCmockchannel0000000001", title: "Mock Channel" },
  ];
  grantedScopes: string[] | null = null;
  omitRefreshToken = false;
  expiresInSeconds = 3600;
  readonly issuedRefreshTokens = new Set<string>();
  readonly issuedAccessTokens = new Set<string>();
  readonly revoked = new Set<string>();
  readonly calls: Record<Method, number> = {
    exchangeCode: 0,
    refresh: 0,
    revoke: 0,
    myChannels: 0,
  };
  private planned: Partial<Record<Method, Failure[]>> = {};
  /** The scopes each issued code was asked for, so the grant gives what was asked unless a test says otherwise. */
  private readonly requested = new Map<string, string[]>();

  failNext(method: Method, code: string, retryable = false) {
    (this.planned[method] ??= []).push({ ok: false, code, retryable });
  }
  private planFor(method: Method) {
    this.calls[method] += 1;
    return this.planned[method]?.shift();
  }

  authorizationUrl(input: {
    state: string;
    redirectUri: string;
    scopes: readonly string[];
  }): string {
    const url = new URL(input.redirectUri);
    const code = `mock-code-${randomUUID()}`;
    this.requested.set(code, [...input.scopes]);
    url.searchParams.set("code", code);
    url.searchParams.set("state", input.state);
    return url.toString();
  }

  private grant(scopes?: string[]): TokenGrant {
    const accessToken = `mock-access-${randomUUID()}`;
    this.issuedAccessTokens.add(accessToken);
    return {
      ok: true,
      accessToken,
      refreshToken: null,
      expiresInSeconds: this.expiresInSeconds,
      scopes: scopes ?? ["https://www.googleapis.com/auth/youtube.readonly"],
    };
  }

  async exchangeCode(input: { code: string }): Promise<TokenGrant> {
    const plan = this.planFor("exchangeCode");
    if (plan) return plan;
    if (!input.code.startsWith("mock-code-"))
      return { ok: false, code: "invalid_grant", retryable: false };
    const grant = this.grant(
      this.grantedScopes ?? this.requested.get(input.code) ?? undefined,
    );
    if (!grant.ok || this.omitRefreshToken) return grant;
    const refreshToken = `mock-refresh-${randomUUID()}`;
    this.issuedRefreshTokens.add(refreshToken);
    return { ...grant, refreshToken };
  }

  async refresh(refreshToken: string): Promise<TokenGrant> {
    const plan = this.planFor("refresh");
    if (plan) return plan;
    if (
      !this.issuedRefreshTokens.has(refreshToken) ||
      this.revoked.has(refreshToken)
    )
      return { ok: false, code: "invalid_grant", retryable: false };
    return this.grant();
  }

  async revoke(token: string): Promise<RevokeResult> {
    const plan = this.planFor("revoke");
    if (plan) return plan;
    if (this.revoked.has(token) || !this.issuedRefreshTokens.has(token))
      return { ok: true, outcome: "already_invalid" };
    this.revoked.add(token);
    return { ok: true, outcome: "revoked" };
  }

  async myChannels(accessToken: string): Promise<ChannelList> {
    const plan = this.planFor("myChannels");
    if (plan) return plan;
    if (!this.issuedAccessTokens.has(accessToken))
      return { ok: false, code: "unauthorised", retryable: false };
    return { ok: true, channels: [...this.channels] };
  }
}
