"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * Reads the question aloud with the device's own voice, for children who cannot read yet (ADR-0088). An extra only:
 * without script or a voice in the question's language the button is not shown and practice works the same.
 */
export function ListenButton({
  text,
  lang,
  label,
}: {
  text: string;
  lang: string;
  label: string;
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const check = () =>
      setReady(synth.getVoices().some((v) => v.lang.startsWith(lang)));
    check();
    synth.addEventListener?.("voiceschanged", check);
    return () => {
      synth.removeEventListener?.("voiceschanged", check);
      synth.cancel();
    };
  }, [lang]);
  if (!ready) return null;
  return (
    <Button
      variant="secondary"
      className="self-start"
      onClick={() => {
        const speech = new SpeechSynthesisUtterance(text);
        speech.lang = lang === "hi" ? "hi-IN" : "en-IN";
        speech.rate = 0.8;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(speech);
      }}
    >
      <span aria-hidden="true">🔊&nbsp;</span>
      {label}
    </Button>
  );
}
