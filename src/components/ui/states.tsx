import { messages } from "@/lib/messages";
import { Button } from "@/components/ui/button";

export function LoadingState({ label = messages.states.loading }) {
  return (
    <div role="status" className="p-6 text-ink-muted">
      {label}
    </div>
  );
}

export function EmptyState({
  title = messages.states.emptyTitle,
  // Its own title means the section exists and is only empty: no "in a later phase" then.
  body = title === messages.states.emptyTitle
    ? messages.states.emptyBody
    : undefined,
}: {
  title?: string;
  body?: string;
}) {
  return (
    <div className="rounded-card border border-dashed border-line-strong bg-surface p-6 text-center">
      <p className="font-semibold text-ink">{title}</p>
      {body ? <p className="mt-1 text-sm text-ink-muted">{body}</p> : null}
    </div>
  );
}

export function ErrorState({ onRetry }: { onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-card border border-danger-line bg-danger-soft p-6"
    >
      <p className="font-semibold text-danger">{messages.states.errorTitle}</p>
      <p className="mt-1 text-sm text-danger">{messages.states.errorBody}</p>
      {onRetry ? (
        <Button className="mt-4" onClick={onRetry}>
          {messages.states.retry}
        </Button>
      ) : null}
    </div>
  );
}
