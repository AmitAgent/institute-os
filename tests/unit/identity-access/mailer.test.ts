import { parseEnv } from "@/lib/env";
import { describe, expect, it, vi } from "vitest";
import {
  createDevMailer,
  createMailerForEnv,
  createResendMailer,
  createUnconfiguredMailer,
} from "@/modules/identity-access/mailer";

const mail = {
  to: "owner@example.in",
  name: "Owner",
  resetUrl: "https://x.example/api/auth/reset-password/SECRET-TOKEN",
};

const envFor = (APP_ENV: "local" | "staging" | "production") => ({
  APP_ENV,
  AUTH_EMAIL_DRIVER: "off" as const,
  AUTH_EMAIL_FROM: undefined,
  RESEND_API_KEY: undefined,
  RESEND_BASE_URL: "https://api.resend.com",
});

describe("mailers", () => {
  it("the dev mailer prints the link locally", async () => {
    const log = vi.fn();
    await createDevMailer(log).sendPasswordReset(mail);
    expect(log.mock.calls[0]![0]).toContain("SECRET-TOKEN");
  });

  it("the unconfigured mailer never logs the token or the address", async () => {
    const log = vi.fn();
    await createUnconfiguredMailer(log).sendPasswordReset(mail);
    const output = log.mock.calls.flat().join(" ");
    expect(output).not.toContain("SECRET-TOKEN");
    expect(output).not.toContain("owner@example.in");
  });

  it("only local and test get the dev mailer", async () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await createMailerForEnv(envFor("production")).sendPasswordReset(mail);
    await createMailerForEnv(envFor("staging")).sendPasswordReset(mail);
    expect(spy).not.toHaveBeenCalled();
    await createMailerForEnv(envFor("local")).sendPasswordReset(mail);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    warn.mockRestore();
  });
});

describe("Resend mailer (ADR-0099)", () => {
  const answers = (...list: (Response | Error)[]) =>
    vi.fn<typeof fetch>(async () => {
      const next = list.shift()!;
      if (next instanceof Error) throw next;
      return next;
    });
  const failure = (status: number, name: string) =>
    Response.json({ name, message: "to owner@example.in" }, { status });
  const mailer = (fetch: ReturnType<typeof answers>, log = vi.fn()) =>
    createResendMailer(
      {
        apiKey: "re_test_0123456789",
        from: "no-reply@mail.provider.in",
        retryAfterMs: 0,
        fetch,
      },
      log,
    );

  it("sends one plain-text email that names the institute and holds the link", async () => {
    const fetch = answers(Response.json({ id: "1" }));
    await mailer(fetch).sendPasswordReset({
      ...mail,
      institute: 'Sun "rise"\r\nBcc: x@evil.example',
    });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(new Headers(init!.headers).get("authorization")).toBe(
      "Bearer re_test_0123456789",
    );
    const body = JSON.parse(String(init!.body)) as Record<string, string>;
    expect(body.to).toEqual([mail.to]);
    // Nothing in a name can add a header or change the address.
    expect(body.from).toMatch(/^"[^"<>\r\n]+" <no-reply@mail\.provider\.in>$/);
    expect(body.subject).not.toMatch(/[\r\n]/);
    expect(body.text).toContain(mail.resetUrl);
    expect(body).not.toHaveProperty("html");
  });

  it("tries once more when that can help, with the same idempotency key", async () => {
    for (const first of [
      new Error("timeout"),
      failure(500, "application_error"),
      failure(429, "rate_limit_exceeded"),
    ]) {
      const fetch = answers(first, Response.json({ id: "1" }));
      const log = vi.fn();
      await mailer(fetch, log).sendPasswordReset(mail);
      const keys = fetch.mock.calls.map(([, init]) =>
        new Headers(init!.headers).get("idempotency-key"),
      );
      expect(keys).toHaveLength(2);
      expect(keys[0]).toBe(keys[1]);
      expect(log).not.toHaveBeenCalled();
    }
  });

  it("a used-up quota or a refused key is not retried; the log has a code, never the address or the link", async () => {
    for (const [status, code] of [
      [429, "daily_quota_exceeded"],
      [403, "validation_error"],
    ] as const) {
      const fetch = answers(failure(status, code));
      const log = vi.fn();
      await mailer(fetch, log).sendPasswordReset(mail);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(log.mock.calls).toEqual([
        [JSON.stringify({ kind: "auth_mail_failed", code })],
      ]);
    }
  });

  it("an invitation says whether it went out, and holds a password link only when there is one", async () => {
    const invite = {
      to: "parent@example.in",
      institute: "Sunrise",
      signInUrl: "https://sunrise.example.in/sign-in",
    };
    const setupUrl = "https://sunrise.example.in/reset-password?token=t0k";
    const fetch = answers(
      Response.json({ id: "1" }),
      Response.json({ id: "2" }),
      failure(403, "validation_error"),
    );
    const send = mailer(fetch);
    expect(await send.sendInvite({ ...invite, setupUrl })).toBe("sent");
    expect(await send.sendInvite({ ...invite, setupUrl: null })).toBe("sent");
    expect(await send.sendInvite({ ...invite, setupUrl })).toBe("failed");
    const texts = fetch.mock.calls.map(
      ([, init]) => (JSON.parse(String(init!.body)) as { text: string }).text,
    );
    expect(texts[0]).toContain(setupUrl);
    expect(texts[1]).toContain(invite.signInUrl);
    expect(texts[1]).not.toContain("token");
    for (const text of texts) expect(text).not.toMatch(/[{}]/);
    expect(
      await createUnconfiguredMailer(vi.fn()).sendInvite({
        ...invite,
        setupUrl,
      }),
    ).toBe("not_configured");
  });

  it("needs a sender and a key", () => {
    const base = {
      DATABASE_URL: "postgresql://u:p@localhost:5432/x",
      AUTH_EMAIL_DRIVER: "resend",
    };
    expect(() => parseEnv(base)).toThrow(
      /AUTH_EMAIL_FROM[\s\S]*RESEND_API_KEY/,
    );
    expect(
      parseEnv({
        ...base,
        AUTH_EMAIL_FROM: "no-reply@mail.example.in",
        RESEND_API_KEY: "re_abc123_DEF456",
      }).AUTH_EMAIL_DRIVER,
    ).toBe("resend");
  });
});
