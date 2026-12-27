"use client";
import { useEffect, useState } from "react";
import { messages } from "@/lib/messages";

const m = messages.attendanceCard;

/** The JSON the cards route returns (Phase 68). Kept here so the client never imports server code. */
export type CardData = {
  mode: "compact" | "detailed";
  lastLesson: { taughtOn: string; subject: string; note: string } | null;
  homework: {
    title: string;
    subject: string | null;
    dueOn: string | null;
  } | null;
  students: {
    enrollmentId: string;
    studentId: string;
    homeworkStatus?: string | null;
    observation: { observedOn: string; note: string } | null;
  }[];
};

export type CardsState =
  | { status: "loading" }
  | { status: "off" }
  | { status: "failed" }
  | { status: "ready"; data: CardData };

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");
const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

/** Never throws: anything but a good answer becomes "off" or "failed", and the register carries on. */
export async function loadCards(
  url: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 8000,
): Promise<CardsState> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      credentials: "same-origin",
      headers: { accept: "application/json" },
    });
    if (response.status === 204) return { status: "off" };
    if (!response.ok) return { status: "failed" };
    const data = (await response.json()) as CardData;
    if (!data || !Array.isArray(data.students)) return { status: "failed" };
    return { status: "ready", data };
  } catch {
    return { status: "failed" };
  } finally {
    clearTimeout(timer);
  }
}

/** Starts loading after the register has rendered; nothing is fetched on the server path of the page. */
export function useRegisterCards(url: string | undefined): CardsState {
  const [state, setState] = useState<CardsState>({ status: "loading" });
  useEffect(() => {
    if (!url) return;
    let live = true;
    void loadCards(url).then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, [url]);
  return url ? state : { status: "off" };
}

/** The class line above the register: last lesson and latest homework. */
export function ClassCardLine({ state }: { state: CardsState }) {
  if (state.status === "failed")
    return <p className="text-sm text-ink-muted">{m.unavailable}</p>;
  if (state.status !== "ready") return null;
  const { lastLesson, homework } = state.data;
  return (
    <div className="flex flex-col gap-1 rounded-control bg-sunken p-3 text-sm">
      <p>
        {lastLesson
          ? fill(m.lastLesson, {
              subject: lastLesson.subject,
              date: day(lastLesson.taughtOn),
              note: lastLesson.note,
            })
          : m.noLesson}
      </p>
      <p>
        {homework
          ? fill(m.homework, {
              title: homework.title,
              due: homework.dueOn
                ? fill(m.due, { date: day(homework.dueOn) })
                : "",
            })
          : m.noHomework}
      </p>
    </div>
  );
}

/** One student's card, inside their register row. Absent until the cards have loaded. */
export function StudentCard({
  state,
  enrollmentId,
  fullName,
  statusLabel,
}: {
  state: CardsState;
  enrollmentId: string;
  fullName: string;
  statusLabel?: (status: string) => string;
}) {
  if (state.status !== "ready") return null;
  const card = state.data.students.find((s) => s.enrollmentId === enrollmentId);
  if (!card) return null;
  const detailed = state.data.mode === "detailed";
  if (!detailed && card.homeworkStatus === undefined) return null;
  return (
    <details className="mt-2 text-sm">
      <summary className="min-h-11 cursor-pointer py-2 font-medium text-brand underline underline-offset-4">
        {fill(m.about, { name: fullName })}
      </summary>
      <div className="flex flex-col gap-1 pl-2">
        {card.homeworkStatus !== undefined ? (
          <p>
            <span className="rounded-badge bg-sunken px-2 py-0.5">
              {fill(m.homeworkStatus, {
                status: statusLabel
                  ? statusLabel(card.homeworkStatus ?? "not_recorded")
                  : (card.homeworkStatus ?? "not_recorded"),
              })}
            </span>
          </p>
        ) : null}
        {detailed ? (
          <p>
            {card.observation
              ? fill(m.observation, {
                  date: day(card.observation.observedOn),
                  note: card.observation.note,
                })
              : m.noObservation}
          </p>
        ) : null}
        <a
          href={`/admin/students/${card.studentId}/history`}
          className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
        >
          {m.fullView}
        </a>
      </div>
    </details>
  );
}

/** The read-only register (submitted, or a reviewer's view) with the same cards. */
export function ReadOnlyRegister({
  rows,
  cardsUrl,
  statusText,
}: {
  rows: { enrollmentId: string; fullName: string; status: string | null }[];
  cardsUrl?: string;
  statusText: Record<string, string>;
}) {
  const cards = useRegisterCards(cardsUrl);
  return (
    <div className="flex flex-col gap-3">
      <ClassCardLine state={cards} />
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li
            key={row.enrollmentId}
            className="rounded-card border border-line bg-surface p-3 shadow-card"
          >
            <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
              <span className="text-wrap-name font-medium">{row.fullName}</span>
              <span>{statusText[row.status ?? ""] ?? statusText[""]}</span>
            </div>
            <StudentCard
              state={cards}
              enrollmentId={row.enrollmentId}
              fullName={row.fullName}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
