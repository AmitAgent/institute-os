import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { messages } from "@/lib/messages";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-2xl p-6">
      <PageHeader title={messages.states.notFoundTitle} />
      <p className="mt-2">{messages.states.notFoundBody}</p>
      <Link
        href="/"
        className="mt-4 inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
      >
        {messages.states.backHome}
      </Link>
    </main>
  );
}
