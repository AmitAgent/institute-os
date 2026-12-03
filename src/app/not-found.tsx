import Link from "next/link";
import { messages } from "@/lib/messages";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-2xl p-6">
      <h1 className="text-2xl font-semibold">
        {messages.states.notFoundTitle}
      </h1>
      <p className="mt-2">{messages.states.notFoundBody}</p>
      <Link
        href="/"
        className="mt-4 inline-flex min-h-11 items-center underline"
      >
        {messages.states.backHome}
      </Link>
    </main>
  );
}
