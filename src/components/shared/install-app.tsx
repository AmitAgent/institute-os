"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { messages } from "@/lib/messages";

const m = messages.installApp;
/** What Chrome hands over when the page can be installed; not in TypeScript's own types. */
type InstallEvent = Event & { prompt: () => Promise<unknown> };

function Steps({ title, steps }: { title: string; steps: readonly string[] }) {
  return (
    <section className="mt-4">
      <h3 className="font-semibold">{title}</h3>
      <ol className="mt-1 list-decimal space-y-1 pl-5">
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </section>
  );
}

/**
 * "Install app" in the account menu (Phase 102, ADR-0103): the steps for Android and iPhone, and Chrome's own install
 * button when the browser offers one. Also starts the service worker, so only signed-in screens do.
 */
export function InstallApp() {
  const [open, setOpen] = useState(false);
  const [offer, setOffer] = useState<InstallEvent | null>(null);
  const [apple, setApple] = useState(false);
  useEffect(() => {
    setApple(/iPhone|iPad|iPod/.test(navigator.userAgent));
    // Installing works without it, so a browser that refuses is no reason to complain.
    navigator.serviceWorker?.register("/sw.js").catch(() => {});
    const offered = (event: Event) => {
      event.preventDefault();
      setOffer(event as InstallEvent);
    };
    const installed = () => setOffer(null);
    window.addEventListener("beforeinstallprompt", offered);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("beforeinstallprompt", offered);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);
  const android = <Steps title={m.android} steps={m.androidSteps} />;
  const iphone = <Steps title={m.iphone} steps={m.iphoneSteps} />;
  return (
    <>
      {/* Nothing to install inside the installed app. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex min-h-11 items-center rounded-control px-2 text-left hover:bg-sunken [@media(display-mode:standalone)]:hidden"
      >
        {m.title}
      </button>
      {/* Outside the menu, which closes as soon as the dialog takes the focus. */}
      {open
        ? createPortal(
            <Dialog open onClose={() => setOpen(false)} title={m.title}>
              <p>{m.intro}</p>
              {offer ? (
                <Button
                  className="mt-3"
                  onClick={() => {
                    // Chrome allows each offer to be used once.
                    setOffer(null);
                    void offer.prompt();
                  }}
                >
                  {m.installNow}
                </Button>
              ) : null}
              {apple ? iphone : android}
              {apple ? android : iphone}
              <p className="mt-4 text-ink-muted">{m.note}</p>
            </Dialog>,
            document.body,
          )
        : null}
    </>
  );
}
