"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import { authClient } from "@/modules/identity-access/client";
import { passwordSchema } from "@/modules/identity-access/password-policy";

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const parsed = passwordSchema.safeParse(form.get("password"));
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? messages.auth.genericError);
      return;
    }
    setState("busy");
    setError(null);
    try {
      const { error: failure } = await authClient.resetPassword({
        newPassword: parsed.data,
        token,
      });
      if (failure) {
        setError(
          failure.status === 429
            ? messages.auth.tooManyAttempts
            : messages.auth.resetInvalid,
        );
        setState("idle");
        return;
      }
      setState("done");
    } catch {
      setError(messages.auth.genericError);
      setState("idle");
    }
  }

  if (state === "done") {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="success">{messages.auth.resetDone}</Alert>
        <Link
          href="/sign-in"
          className="min-h-11 py-2 font-medium text-brand underline underline-offset-4"
        >
          {messages.auth.signInButton}
        </Link>
      </div>
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {error ? <Alert variant="error">{error}</Alert> : null}
      <FormField
        label={messages.auth.newPasswordLabel}
        hint={messages.auth.newPasswordHint}
        name="password"
        type="password"
        autoComplete="new-password"
        required
      />
      <Button type="submit" disabled={state === "busy"}>
        {state === "busy" ? messages.auth.saving : messages.auth.resetButton}
      </Button>
    </form>
  );
}
