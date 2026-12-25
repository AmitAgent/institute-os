import { sendWithResend, type ResendConfig } from "@/integrations/email/resend";
import type { ServerEnv } from "@/lib/env";
import { messages } from "@/lib/messages";

/**
 * Sign-in email behind a small interface (README §34.3: no vendor wired into business code): the link to choose a
 * password, for a reset and for a new parent or student account. The provider is Resend (ADR-0099).
 */
export type PasswordResetMail = {
  to: string;
  name: string;
  resetUrl: string;
  /** The institute the person asked at: named in the email. */
  institute?: string;
};

export interface Mailer {
  sendPasswordReset(mail: PasswordResetMail): Promise<void>;
}

/** Prints the reset link to the server console. Local and test only: the link contains a live token. */
export function createDevMailer(
  log: (line: string) => void = console.info,
): Mailer {
  return {
    async sendPasswordReset({ to, resetUrl }) {
      log(`[dev mailer] Password reset for ${to}: ${resetUrl}`);
    },
  };
}

/**
 * Used when no provider is configured outside local/test. It never prints the link or the address,
 * because production logs must not contain tokens. Users get the generic "if an account exists" message
 * either way, so this does not reveal anything to the requester; it only means the email is not delivered.
 */
export function createUnconfiguredMailer(
  log: (line: string) => void = console.warn,
): Mailer {
  return {
    async sendPasswordReset() {
      log(
        "[mailer] A password reset was requested but no email provider is configured; nothing was sent.",
      );
    },
  };
}

const RETRY_AFTER_MS = 2_000;

/**
 * Sends through Resend, trying once more after a short wait when that can help. A failure is logged as a code, never
 * with the address or the link; the person who asked is told nothing either way (no account enumeration).
 */
export function createResendMailer(
  config: ResendConfig & { from: string; retryAfterMs?: number },
  log: (line: string) => void = console.error,
): Mailer {
  return {
    async sendPasswordReset({ to, resetUrl, institute }) {
      const m = messages.auth.resetMail;
      // Quotes, angle brackets and line breaks would change the From header.
      const name = (institute ?? "Institute OS")
        .replace(/["<>\\\p{Cc}]/gu, " ")
        .trim();
      const message = {
        from: `"${name}" <${config.from}>`,
        to,
        subject: m.subject.replaceAll("{institute}", () => name),
        text: m.text
          .replaceAll("{institute}", () => name)
          .replace("{link}", () => resetUrl),
      };
      let result = await sendWithResend(config, message);
      if (!result.ok && result.retryable) {
        await new Promise((done) =>
          setTimeout(done, config.retryAfterMs ?? RETRY_AFTER_MS),
        );
        result = await sendWithResend(config, message);
      }
      if (!result.ok)
        log(JSON.stringify({ kind: "auth_mail_failed", code: result.code }));
    },
  };
}

export function createMailerForEnv(
  env: Pick<
    ServerEnv,
    | "APP_ENV"
    | "AUTH_EMAIL_DRIVER"
    | "AUTH_EMAIL_FROM"
    | "RESEND_API_KEY"
    | "RESEND_BASE_URL"
  >,
): Mailer {
  if (env.AUTH_EMAIL_DRIVER === "resend" && env.APP_ENV !== "test")
    return createResendMailer({
      apiKey: env.RESEND_API_KEY!,
      from: env.AUTH_EMAIL_FROM!,
      baseUrl: env.RESEND_BASE_URL,
    });
  return env.APP_ENV === "local" || env.APP_ENV === "test"
    ? createDevMailer()
    : createUnconfiguredMailer();
}
