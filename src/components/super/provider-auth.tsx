"use client";
import { useState, type FormEvent } from "react";
import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { renderSVG } from "uqr";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

/** The provider's sign-in, two-step set-up and sign-out (Phase 80). Its own address and cookie. */
const client = createAuthClient({
  basePath: "/api/super/auth",
  plugins: [twoFactorClient()],
});
const m = messages.auth;

function useTask() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(task: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    try {
      setError(await task());
    } catch {
      setError(m.genericError);
    } finally {
      setBusy(false);
    }
  }
  return { error, busy, run };
}

const text = (event: FormEvent<HTMLFormElement>, name: string) =>
  String(new FormData(event.currentTarget).get(name) ?? "");
const failure = (status: number, wrong: string) =>
  status === 429 ? m.tooManyAttempts : status >= 500 ? m.genericError : wrong;
const open = () => window.location.assign("/super");

function CodeField({ backup }: { backup: boolean }) {
  return (
    <FormField
      key={String(backup)}
      label={backup ? m.backupLabel : m.codeLabel}
      name="code"
      autoComplete="one-time-code"
      inputMode={backup ? "text" : "numeric"}
      maxLength={backup ? 20 : 6}
      autoFocus
      required
    />
  );
}

export function ProviderSignIn() {
  const { error, busy, run } = useTask();
  const [step, setStep] = useState<"password" | "totp" | "backup">("password");

  function onPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const [email, password] = [text(event, "email"), text(event, "password")];
    void run(async () => {
      const { data, error } = await client.signIn.email({ email, password });
      if (error) return failure(error.status, m.signInFailed);
      if (data && "twoFactorRedirect" in data && data.twoFactorRedirect)
        setStep("totp");
      else open();
      return null;
    });
  }
  function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = text(event, "code").replace(/\s/g, "");
    void run(async () => {
      const { error } =
        step === "totp"
          ? await client.twoFactor.verifyTotp({ code })
          : await client.twoFactor.verifyBackupCode({ code });
      if (error) return failure(error.status, m.codeFailed);
      open();
      return null;
    });
  }

  if (step !== "password")
    return (
      <form onSubmit={onCode} className="flex flex-col gap-4" noValidate>
        <p className="font-medium">{m.codeTitle}</p>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <CodeField backup={step === "backup"} />
        <Button type="submit" disabled={busy}>
          {busy ? m.signingIn : m.codeButton}
        </Button>
        <button
          type="button"
          className="min-h-11 self-start py-2 font-medium text-brand underline underline-offset-4"
          onClick={() => setStep(step === "totp" ? "backup" : "totp")}
        >
          {step === "totp" ? m.useBackup : m.useApp}
        </button>
      </form>
    );
  return (
    <form onSubmit={onPassword} className="flex flex-col gap-4" noValidate>
      {error ? <Alert variant="error">{error}</Alert> : null}
      <FormField
        label={m.emailLabel}
        name="email"
        type="email"
        autoComplete="username"
        required
      />
      <FormField
        label={m.passwordLabel}
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      <Button type="submit" disabled={busy}>
        {busy ? m.signingIn : m.signInButton}
      </Button>
    </form>
  );
}

/** Password → scan → first code. There is no way to switch it off from the site. */
export function ProviderTwoStepSetup() {
  const { error, busy, run } = useTask();
  const [setup, setSetup] = useState<{ uri: string; codes: string[] } | null>(
    null,
  );
  const s = m.security;

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = text(event, "password");
    void run(async () => {
      const { data, error } = await client.twoFactor.enable({
        password,
        method: "totp",
      });
      if (error || !data || data.method !== "totp")
        return failure(error?.status ?? 500, s.wrongPassword);
      setSetup({ uri: data.totpURI, codes: data.backupCodes });
      return null;
    });
  }
  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = text(event, "code").replace(/\s/g, "");
    void run(async () => {
      const { error } = await client.twoFactor.verifyTotp({ code });
      if (error) return failure(error.status, m.codeFailed);
      open();
      return null;
    });
  }

  if (!setup)
    return (
      <form onSubmit={start} className="flex flex-col gap-4" noValidate>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <FormField
          label={s.passwordToStart}
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
        <Button type="submit" disabled={busy}>
          {s.start}
        </Button>
      </form>
    );
  return (
    <div className="flex flex-col gap-4">
      <p>{s.scan}</p>
      <div
        role="img"
        aria-label={s.scan}
        className="w-56 bg-surface p-2"
        // uqr returns a plain SVG made from the URI; no user-written markup goes in.
        dangerouslySetInnerHTML={{ __html: renderSVG(setup.uri) }}
      />
      <p>
        {s.key}:{" "}
        <span className="num break-all">
          {new URL(setup.uri).searchParams.get("secret")}
        </span>
      </p>
      <h2 className="text-lg font-semibold">{s.backupTitle}</h2>
      <p>{s.backupIntro}</p>
      <ol className="grid grid-cols-2 gap-2 num text-lg">
        {setup.codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ol>
      <form onSubmit={confirm} className="flex flex-col gap-4" noValidate>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <CodeField backup={false} />
        <Button type="submit" disabled={busy}>
          {messages.superAdmin.setupSaved}
        </Button>
      </form>
    </div>
  );
}

export function ProviderSignOut() {
  const { busy, run } = useTask();
  return (
    <Button
      variant="secondary"
      disabled={busy}
      onClick={() =>
        void run(async () => {
          await client.signOut();
          window.location.assign("/super/sign-in");
          return null;
        })
      }
    >
      {m.signOut}
    </Button>
  );
}
