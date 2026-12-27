import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { messages } from "@/lib/messages";

const m = messages.assistant.connect;

/** For the owner, in place of the chat while no assistant can answer (Phase 99): why, and what to do. */
export function ConnectAi({ why }: { why: "no_ai" | "no_budget" }) {
  return (
    <Alert variant="info" title={m.title}>
      <p>{m[why]}</p>
      {why === "no_ai" ? (
        <Link
          href="/admin/support"
          className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
        >
          {m.support}
        </Link>
      ) : null}
    </Alert>
  );
}
