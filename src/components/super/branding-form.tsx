"use client";
import {
  ActionForm,
  type FormAction,
} from "@/components/organisation/action-form";
import { messages } from "@/lib/messages";
import { BrandingFields, type BrandingValues } from "./branding-fields";

const m = messages.superAdmin.branding;

export function BrandingForm({
  action,
  slug,
  saved,
  logoUrl,
  photoUrl,
}: {
  action: FormAction;
  slug: string;
  saved: BrandingValues;
  logoUrl: string | null;
  photoUrl: string | null;
}) {
  return (
    <ActionForm action={action} submitLabel={m.submit} pendingLabel={m.pending}>
      {(state) => (
        <>
          <input type="hidden" name="slug" value={slug} />
          <BrandingFields
            state={state}
            saved={saved}
            logoUrl={logoUrl}
            photoUrl={photoUrl}
          />
        </>
      )}
    </ActionForm>
  );
}
