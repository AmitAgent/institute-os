/**
 * Outgoing email behind a small interface (README §34.3: no vendor wired into business code).
 * Phase 05 ships only a DEVELOPMENT mailer. A real provider is a later, explicit decision
 * (docs/phases/phase-05-authentication.md "Questions and blockers").
 */
export type PasswordResetMail = { to: string; name: string; resetUrl: string };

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

export function createMailerForEnv(appEnv: string): Mailer {
  return appEnv === "local" || appEnv === "test"
    ? createDevMailer()
    : createUnconfiguredMailer();
}
