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

/** An invitation to the parent portal (Phase 112). `setupUrl` is null for a person who already has a password. */
export type InviteMail = {
  to: string;
  institute: string;
  signInUrl: string;
  setupUrl: string | null;
};
/** Unlike a reset, the sender is told: staff must know which invitations did not go out. */
export type InviteResult = "sent" | "failed" | "not_configured";

export interface Mailer {
  sendPasswordReset(mail: PasswordResetMail): Promise<void>;
}

/** Apart from `Mailer`: the sign-in system sends resets only and never an invitation. */
export interface InviteMailer {
  sendInvite(mail: InviteMail): Promise<InviteResult>;
}

/** Prints the reset link to the server console. Local and test only: the link contains a live token. */
export function createDevMailer(
  log: (line: string) => void = console.info,
): Mailer & InviteMailer {
  return {
    async sendPasswordReset({ to, resetUrl }) {
      log(`[dev mailer] Password reset for ${to}: ${resetUrl}`);
    },
    async sendInvite({ to, setupUrl, signInUrl }) {
      log(`[dev mailer] Invitation for ${to}: ${setupUrl ?? signInUrl}`);
      return "sent";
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
): Mailer & InviteMailer {
  return {
    async sendPasswordReset() {
      log(
        "[mailer] A password reset was requested but no email provider is configured; nothing was sent.",
      );
    },
    async sendInvite() {
      return "not_configured";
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
): Mailer & InviteMailer {
  const deliver = async (
    to: string,
    institute: string,
    m: { subject: string; text: string },
    links: Record<string, string>,
  ): Promise<boolean> => {
    // Quotes, angle brackets and line breaks would change the From header.
    const name = institute.replace(/["<>\\\p{Cc}]/gu, " ").trim();
    let text = m.text.replaceAll("{institute}", () => name);
    for (const [key, url] of Object.entries(links))
      text = text.replaceAll(`{${key}}`, () => url);
    const message = {
      from: `"${name}" <${config.from}>`,
      to,
      subject: m.subject.replaceAll("{institute}", () => name),
      text,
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
    return result.ok;
  };
  return {
    async sendPasswordReset({ to, resetUrl, institute }) {
      await deliver(to, institute ?? "Institute OS", messages.auth.resetMail, {
        link: resetUrl,
      });
    },
    async sendInvite({ to, institute, setupUrl, signInUrl }) {
      const sent = await deliver(
        to,
        institute,
        setupUrl ? messages.auth.inviteMail : messages.auth.inviteKnownMail,
        { ...(setupUrl ? { link: setupUrl } : {}), signIn: signInUrl },
      );
      return sent ? "sent" : "failed";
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
): Mailer & InviteMailer {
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
