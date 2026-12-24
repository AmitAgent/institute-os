"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { messages } from "@/lib/messages";
import { pickVoice, type SpeechLanguage } from "@/modules/education/read-aloud";

const m = messages.practice.readAloud;

/** A little slower than normal (1), so that children can follow. */
const RATE = 0.85;

const noSubscription = () => () => {};
const isSupported = () =>
  "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;

/**
 * Reads one question aloud with the browser's own voice: tap to start, tap again to stop. Renders nothing where the
 * browser cannot speak. Give it a `key` per question, so that moving on stops the voice.
 */
export function ReadAloudButton({
  parts,
  language,
}: {
  parts: string[];
  language: SpeechLanguage;
}) {
  const supported = useSyncExternalStore(
    noSubscription,
    isSupported,
    () => false,
  );
  const [speaking, setSpeaking] = useState(false);
  const [noVoice, setNoVoice] = useState(false);
  // The utterances being spoken. Holding them also stops some browsers from losing their events.
  const current = useRef<SpeechSynthesisUtterance[]>([]);

  function stop() {
    current.current = [];
    window.speechSynthesis.cancel();
    setSpeaking(false);
  }

  useEffect(() => {
    if (!supported) return;
    const synth = window.speechSynthesis;
    const silence = () => {
      current.current = [];
      synth.cancel();
      setSpeaking(false);
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") silence();
    };
    // Voices often load late: asking once starts the loading, and new voices make an old message out of date.
    const onVoices = () => setNoVoice(false);
    synth.getVoices();
    synth.addEventListener?.("voiceschanged", onVoices);
    window.addEventListener("pagehide", silence);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      synth.removeEventListener?.("voiceschanged", onVoices);
      window.removeEventListener("pagehide", silence);
      document.removeEventListener("visibilitychange", onHide);
      current.current = [];
      synth.cancel();
    };
  }, [supported]);

  function start() {
    const synth = window.speechSynthesis;
    const voices = synth.getVoices();
    const voice = pickVoice(voices, language);
    // An empty list means "not known yet": the browser then chooses a voice from the language.
    if (voices.length && !voice) {
      setNoVoice(true);
      return;
    }
    setNoVoice(false);
    // One utterance per piece, because some browsers cut off a long one.
    const queue = parts.map((text) => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = voice?.lang.replace("_", "-") ?? language;
      if (voice) u.voice = voice;
      u.rate = RATE;
      return u;
    });
    queue.forEach((u, i) => {
      u.onend = () => {
        if (current.current === queue && i === queue.length - 1) stop();
      };
      u.onerror = (event) => {
        if (current.current !== queue) return;
        stop();
        if (
          event.error === "language-unavailable" ||
          event.error === "voice-unavailable"
        )
          setNoVoice(true);
      };
    });
    current.current = queue;
    setSpeaking(true);
    synth.cancel();
    queue.forEach((u) => synth.speak(u));
  }

  if (!supported) return null;
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        variant="secondary"
        className="min-w-11 gap-2"
        aria-label={speaking ? m.stopLabel : m.startLabel}
        onClick={speaking ? stop : start}
      >
        <span aria-hidden="true">{speaking ? "⏹" : "🔊"}</span>
        {speaking ? m.stop : m.start}
      </Button>
      <p role="status" className="text-sm text-slate-700">
        {noVoice ? m.noVoice[language] : null}
      </p>
    </div>
  );
}
