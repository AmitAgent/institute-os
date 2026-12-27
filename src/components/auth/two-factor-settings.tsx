"use client";
import { useState, type FormEvent } from "react";
import { renderSVG } from "uqr";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import { authClient } from "@/modules/identity-access/client";

const m = messages.auth.security;

/** The key part of an otpauth:// URI, grouped in fours so it can be typed into an app. */
function keyOf(uri: string): string {
  const secret = new URL(uri).searchParams.get("secret") ?? "";
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

/**
 * Turn two-factor sign-in on (password → scan → first code), make new backup codes, or turn it off (Phase 56).
 * Everything goes through the Better Auth endpoints, which check the password and the code on the server.
 */
export function TwoFactorSettings({
  enabled: initiallyEnabled,
  next,
}: {
  enabled: boolean;
  next: string | null;
}) {
  const [enabled, setEnabled] = useState(initiallyEnabled);
  const [setup, setSetup] = useState<{ uri: string; codes: string[] } | null>(
    null,
  );
  const [codes, setCodes] = useState<string[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await task();
    } catch {
      setError(messages.auth.genericError);
    } finally {
      setBusy(false);
    }
  }
  const field = (event: FormEvent<HTMLFormElement>, name: string) =>
    String(new FormData(event.currentTarget).get(name) ?? "");

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = field(event, "password");
    void run(async () => {
      const { data, error: failure } = await authClient.twoFactor.enable({
        password,
        method: "totp",
      });
      if (failure || !data || data.method !== "totp") {
        setError(
          failure?.status === 429
            ? messages.auth.tooManyAttempts
            : m.wrongPassword,
        );
        return;
      }
      setSetup({ uri: data.totpURI, codes: data.backupCodes });
    });
  }

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = field(event, "code").replace(/\s/g, "");
    void run(async () => {
      const { error: failure } = await authClient.twoFactor.verifyTotp({
        code,
      });
      if (failure) {
        setError(messages.auth.codeFailed);
        return;
      }
      setSetup(null);
      setEnabled(true);
      setNotice(m.enabled);
    });
  }

  function regenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = field(event, "password");
    void run(async () => {
      const { data, error: failure } =
        await authClient.twoFactor.generateBackupCodes({ password });
      if (failure || !data) {
        setError(m.wrongPassword);
        return;
      }
      setCodes(data.backupCodes);
      setNotice(m.newCodesDone);
    });
  }

  function disable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = field(event, "password");
    void run(async () => {
      const { error: failure } = await authClient.twoFactor.disable({
        password,
      });
      if (failure) {
        setError(m.wrongPassword);
        return;
      }
      setEnabled(false);
      setCodes(null);
      setNotice(m.disabled);
    });
  }

  const codeList = (list: string[]) => (
    <ol className="grid grid-cols-2 gap-2 num text-lg">
      {list.map((c) => (
        <li key={c}>{c}</li>
      ))}
    </ol>
  );

  return (
    <div className="flex flex-col gap-6">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      <p className="font-medium">{enabled ? m.on : m.off}</p>
      {enabled && next ? (
        <a
          href={next}
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {m.continue}
        </a>
      ) : null}

      {!enabled && !setup ? (
        <form onSubmit={start} className="flex flex-col gap-4" noValidate>
          <h2 className="text-lg font-semibold">{m.start}</h2>
          <FormField
            label={m.passwordToStart}
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
          <Button type="submit" disabled={busy}>
            {m.start}
          </Button>
        </form>
      ) : null}

      {setup ? (
        <div className="flex flex-col gap-4">
          <p>{m.scan}</p>
          <div
            role="img"
            aria-label={m.scan}
            className="w-56 bg-surface p-2"
            // uqr returns a plain SVG made from the URI; no user-written markup goes in.
            dangerouslySetInnerHTML={{ __html: renderSVG(setup.uri) }}
          />
          <p>
            {m.key}: <span className="num">{keyOf(setup.uri)}</span>
          </p>
          <a
            href={setup.uri}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.openApp}
          </a>
          <h2 className="text-lg font-semibold">{m.backupTitle}</h2>
          <p>{m.backupIntro}</p>
          {codeList(setup.codes)}
          <form onSubmit={confirm} className="flex flex-col gap-4" noValidate>
            <FormField
              label={m.confirm}
              name="code"
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={6}
              required
            />
            <Button type="submit" disabled={busy}>
              {m.confirmButton}
            </Button>
          </form>
        </div>
      ) : null}

      {enabled ? (
        <>
          {codes ? (
            <div className="flex flex-col gap-2">
              <h2 className="text-lg font-semibold">{m.newCodesTitle}</h2>
              <p>{m.backupIntro}</p>
              {codeList(codes)}
            </div>
          ) : null}
          <form
            onSubmit={regenerate}
            className="flex flex-col gap-4"
            noValidate
          >
            <h2 className="text-lg font-semibold">{m.newCodesButton}</h2>
            <FormField
              label={messages.auth.passwordLabel}
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
            <Button type="submit" disabled={busy}>
              {m.newCodesButton}
            </Button>
          </form>
          <form onSubmit={disable} className="flex flex-col gap-4" noValidate>
            <h2 className="text-lg font-semibold">{m.disableTitle}</h2>
            <FormField
              label={messages.auth.passwordLabel}
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
            <Button type="submit" disabled={busy}>
              {m.disableButton}
            </Button>
          </form>
        </>
      ) : null}
    </div>
  );
}
