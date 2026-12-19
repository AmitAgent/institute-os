"use client";
import {
  ActionForm,
  type FormAction,
} from "@/components/organisation/action-form";
import { messages } from "@/lib/messages";

const m = messages.features;

/** One button that switches a feature to the other state. */
export function FeatureToggleForm({
  action,
  flagKey,
  enabled,
}: {
  action: FormAction;
  flagKey: string;
  enabled: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={enabled ? m.switchOff : m.switchOn}
      pendingLabel={m.switching}
      variant={enabled ? "secondary" : "primary"}
      className="flex flex-col gap-2"
    >
      <input type="hidden" name="key" value={flagKey} />
      <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
    </ActionForm>
  );
}
