import { messages } from "@/lib/messages";
import { Button } from "@/components/ui/button";

export function LoadingState({ label = messages.states.loading }) {
  return (
    <div role="status" className="p-6 text-slate-700">
      {label}
    </div>
  );
}

export function EmptyState({
  title = messages.states.emptyTitle,
  body = messages.states.emptyBody,
}: {
  title?: string;
  body?: string;
}) {
  return (
    <div className="rounded-md border border-dashed border-slate-400 p-6 text-center">
      <p className="font-semibold text-slate-900">{title}</p>
      <p className="mt-1 text-sm text-slate-700">{body}</p>
    </div>
  );
}

export function ErrorState({ onRetry }: { onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-md border border-red-700 bg-red-50 p-6"
    >
      <p className="font-semibold text-red-950">{messages.states.errorTitle}</p>
      <p className="mt-1 text-sm text-red-950">{messages.states.errorBody}</p>
      {onRetry ? (
        <Button className="mt-4" onClick={onRetry}>
          {messages.states.retry}
        </Button>
      ) : null}
    </div>
  );
}
