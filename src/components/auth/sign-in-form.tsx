"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import { authClient } from "@/modules/identity-access/client";

type Failure = { status?: number } | null | undefined;

function failureText(failure: NonNullable<Failure>, wrong: string): string {
  if (failure.status === 429) return messages.auth.tooManyAttempts;
  if (failure.status && failure.status >= 500)
    return messages.auth.genericError;
  return wrong;
}

/**
 * Email and password, then (Phase 56) a code from the authenticator app or a backup code when the account has
 * two-factor sign-in. The session cookie exists only after the second step.
 */
export function SignInForm({ next }: { next: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<"password" | "totp" | "backup">("password");

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch {
      setError(messages.auth.genericError);
    } finally {
      setBusy(false);
    }
  }

  // Full navigation so the server renders with the new session cookie. `next` was validated on the server.
  const done = () => window.location.assign(next);

  function onPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const { data, error: failure } = await authClient.signIn.email({
        email: String(form.get("email") ?? ""),
        password: String(form.get("password") ?? ""),
      });
      if (failure) {
        setError(failureText(failure, messages.auth.signInFailed));
        return;
      }
      if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) {
        setStep("totp");
        return;
      }
      done();
    });
  }

  function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code") ?? "")
      .replace(/\s/g, "")
      .trim();
    void run(async () => {
      const { error: failure } =
        step === "totp"
          ? await authClient.twoFactor.verifyTotp({ code })
          : await authClient.twoFactor.verifyBackupCode({ code });
      if (failure) {
        setError(failureText(failure, messages.auth.codeFailed));
        return;
      }
      done();
    });
  }

  if (step !== "password")
    return (
      <form onSubmit={onCode} className="flex flex-col gap-4" noValidate>
        <p className="font-medium">{messages.auth.codeTitle}</p>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <FormField
          key={step}
          label={
            step === "totp"
              ? messages.auth.codeLabel
              : messages.auth.backupLabel
          }
          name="code"
          autoComplete="one-time-code"
          inputMode={step === "totp" ? "numeric" : "text"}
          maxLength={step === "totp" ? 6 : 20}
          autoFocus
          required
        />
        <Button type="submit" disabled={busy}>
          {busy ? messages.auth.signingIn : messages.auth.codeButton}
        </Button>
        <button
          type="button"
          className="min-h-11 self-start py-2 font-medium text-brand underline underline-offset-4"
          onClick={() => {
            setError(null);
            setStep(step === "totp" ? "backup" : "totp");
          }}
        >
          {step === "totp" ? messages.auth.useBackup : messages.auth.useApp}
        </button>
      </form>
    );

  return (
    <form onSubmit={onPassword} className="flex flex-col gap-4" noValidate>
      {error ? <Alert variant="error">{error}</Alert> : null}
      <FormField
        label={messages.auth.emailLabel}
        name="email"
        type="email"
        autoComplete="username"
        inputMode="email"
        required
      />
      <FormField
        label={messages.auth.passwordLabel}
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      <Button type="submit" disabled={busy}>
        {busy ? messages.auth.signingIn : messages.auth.signInButton}
      </Button>
      <Link
        href="/forgot-password"
        className="min-h-11 py-2 font-medium text-brand underline underline-offset-4"
      >
        {messages.auth.forgotLink}
      </Link>
    </form>
  );
}
