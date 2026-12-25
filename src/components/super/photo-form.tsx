"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import { PhotoInput } from "./photo-input";

const m = messages.superAdmin.website;

export function PhotoForm({
  action,
  slug,
}: {
  action: FormAction;
  slug: string;
}) {
  return (
    <ActionForm action={action} submitLabel={m.submit} pendingLabel={m.adding}>
      {(state) => (
        <>
          <input type="hidden" name="slug" value={slug} />
          <PhotoInput error={fieldError(state, "photo")} />
          <FormField
            label={m.description}
            hint={m.descriptionHint}
            name="description"
            maxLength={120}
            required
            defaultValue={fieldValue(state, "description", "")}
            error={fieldError(state, "description")}
          />
          <label className="flex min-h-11 items-start gap-2">
            <input
              type="checkbox"
              name="agreed"
              value="yes"
              required
              className="mt-1"
            />
            {m.agreed}
          </label>
        </>
      )}
    </ActionForm>
  );
}
