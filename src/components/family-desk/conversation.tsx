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
      <li className="rounded-md border border-slate-300 bg-slate-50 p-3">
        <p className="text-sm text-slate-700">
          {m.familyLabel} · {formatDate(raisedAt, zone)}
        </p>
        <p className="whitespace-pre-line">{body}</p>
      </li>
      {items.map((item) => (
        <li
          key={item.id}
          className={`rounded-md border p-3 ${
            item.internal
              ? "border-amber-300 bg-amber-50"
              : item.fromFamily
                ? "border-slate-300 bg-slate-50"
                : "border-indigo-200 bg-white"
          }`}
        >
          <p className="text-sm text-slate-700">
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
