"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import { authClient } from "@/modules/identity-access/client";

export function SignInForm({ next }: { next: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const { error: failure } = await authClient.signIn.email({
        email: String(form.get("email") ?? ""),
        password: String(form.get("password") ?? ""),
      });
      if (failure) {
        setError(
          failure.status === 429
            ? messages.auth.tooManyAttempts
            : failure.status && failure.status >= 500
              ? messages.auth.genericError
              : messages.auth.signInFailed,
        );
        return;
      }
      // Full navigation so the server renders with the new session cookie. `next` was validated on the server.
      window.location.assign(next);
    } catch {
      setError(messages.auth.genericError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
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
      <Link href="/forgot-password" className="min-h-11 py-2 underline">
        {messages.auth.forgotLink}
      </Link>
    </form>
  );
}
