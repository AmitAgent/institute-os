import { messages } from "@/lib/messages";
import type { RequestMessage } from "@/modules/family-desk/requests";
import { formatDate } from "@/modules/students/format";

const m = messages.familyDesk;

/** The family's request and its replies, oldest first. Internal notes are marked (staff only ever receive them). */
export function Conversation({
  body,
  raisedAt,
  items,
  zone,
}: {
  body: string;
  raisedAt: Date;
  items: RequestMessage[];
  zone: string;
}) {
  return (
    <ol className="flex flex-col gap-3">
      <li className="rounded-card border border-line bg-sunken p-card">
        <p className="text-sm text-ink-muted">
          {m.familyLabel} · {formatDate(raisedAt, zone)}
        </p>
        <p className="whitespace-pre-line">{body}</p>
      </li>
      {items.map((item) => (
        <li
          key={item.id}
          className={`rounded-card border p-card ${
            item.internal
              ? "border-warning-line bg-warning-soft"
              : item.fromFamily
                ? "border-line bg-sunken"
                : "border-line bg-surface shadow-card"
          }`}
        >
          <p className="text-sm text-ink-muted">
            {item.fromFamily ? m.familyLabel : item.authorName}
            {item.internal ? ` · ${m.internalNote}` : ""} ·{" "}
            {formatDate(item.createdAt, zone)}
          </p>
          <p className="whitespace-pre-line">{item.body}</p>
        </li>
      ))}
    </ol>
  );
}
