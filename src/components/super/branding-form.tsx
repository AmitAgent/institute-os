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
}: {
  action: FormAction;
  slug: string;
  saved: BrandingValues;
  logoUrl: string | null;
}) {
  return (
    <ActionForm action={action} submitLabel={m.submit} pendingLabel={m.pending}>
      {(state) => (
        <>
          <input type="hidden" name="slug" value={slug} />
          <BrandingFields state={state} saved={saved} logoUrl={logoUrl} />
        </>
      )}
    </ActionForm>
  );
}
