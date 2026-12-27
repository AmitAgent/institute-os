"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import { authClient } from "@/modules/identity-access/client";

export function ForgotPasswordForm() {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">(
    "idle",
  );

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setState("busy");
    try {
      const { error } = await authClient.requestPasswordReset({
        email: String(form.get("email") ?? ""),
        redirectTo: "/reset-password",
      });
      // The same message whether or not the address has an account (no account enumeration).
      setState(error && error.status === 429 ? "error" : "done");
    } catch {
      setState("error");
    }
  }

  if (state === "done") {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="success">{messages.auth.forgotDone}</Alert>
        <Link
          href="/sign-in"
          className="min-h-11 py-2 font-medium text-brand underline underline-offset-4"
        >
          {messages.auth.backToSignIn}
        </Link>
      </div>
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {state === "error" ? (
        <Alert variant="error">{messages.auth.tooManyAttempts}</Alert>
      ) : null}
      <FormField
        label={messages.auth.emailLabel}
        name="email"
        type="email"
        autoComplete="username"
        inputMode="email"
        required
      />
      <Button type="submit" disabled={state === "busy"}>
        {state === "busy" ? messages.auth.sending : messages.auth.sendLink}
      </Button>
      <Link
        href="/sign-in"
        className="min-h-11 py-2 font-medium text-brand underline underline-offset-4"
      >
        {messages.auth.backToSignIn}
      </Link>
    </form>
  );
}
