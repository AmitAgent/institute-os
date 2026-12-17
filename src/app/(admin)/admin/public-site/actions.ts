"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { failureState } from "@/modules/organisation/action-errors";
import { successState, type FormState } from "@/modules/organisation";
import { deskFailure } from "@/modules/family-desk/action-errors";
import {
  saveAnnouncement,
  setAnnouncementStatus,
  setBranchPublic,
  setProgramPublic,
  updateInstituteContact,
  updatePublicSite,
} from "@/modules/public-site";

/**
 * Public website actions (Phase 08). Same rules as the organisation actions: check the permission first, take
 * the tenant from the server, and let the service re-check everything. A checkbox sends "on" when ticked and
 * nothing when not.
 */
const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : undefined;
};
const ticked = (form: FormData, key: string) => form.get(key) === "on";

function refresh() {
  revalidatePath("/admin", "layout");
  revalidatePath("/", "layout");
}

export async function updatePublicSiteAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("public_site.manage");
  try {
    await updatePublicSite(getDb(), access, {
      publicIntro: text(form, "publicIntro"),
      publicAbout: text(form, "publicAbout"),
      contactApproved: ticked(form, "contactApproved"),
    });
  } catch (error) {
    return failureState(error, form);
  }
  refresh();
  return successState(messages.publicSite.saved);
}

export async function updateInstituteContactAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("public_site.manage");
  try {
    await updateInstituteContact(getDb(), access, {
      contactPhone: text(form, "contactPhone"),
      contactEmail: text(form, "contactEmail"),
      addressLine: text(form, "addressLine"),
      city: text(form, "city"),
      state: text(form, "state"),
      postalCode: text(form, "postalCode"),
    });
  } catch (error) {
    return failureState(error, form);
  }
  refresh();
  return successState(messages.publicSite.saved);
}

export async function setProgramPublicAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("public_site.manage");
  try {
    await setProgramPublic(getDb(), access, text(form, "programId") ?? "", {
      listed: ticked(form, "listed"),
      summary: text(form, "summary"),
    });
  } catch (error) {
    return failureState(error, form);
  }
  refresh();
  return successState(messages.publicSite.saved);
}

export async function setBranchPublicAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("public_site.manage");
  const listed = ticked(form, "listed");
  try {
    await setBranchPublic(getDb(), access, text(form, "branchId") ?? "", {
      listed,
      contactApproved: ticked(form, "contactApproved"),
    });
  } catch (error) {
    return failureState(error, form);
  }
  refresh();
  return successState(messages.publicSite.saved);
}

/** Website announcements (Phase 46). The service refuses text naming a student. */
export async function saveAnnouncementAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("public_site.manage");
  try {
    await saveAnnouncement(getDb(), access, {
      title: text(form, "title") ?? "",
      body: text(form, "body") ?? "",
      expiresOn: text(form, "expiresOn"),
    });
  } catch (error) {
    return deskFailure(error, form);
  }
  refresh();
  return successState(messages.familyDesk.saved);
}

export async function announcementStatusAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("public_site.manage");
  try {
    await setAnnouncementStatus(getDb(), access, {
      announcementId: text(form, "announcementId") ?? "",
      action: text(form, "action") === "publish" ? "publish" : "archive",
    });
  } catch (error) {
    return deskFailure(error, form);
  }
  refresh();
  return successState(messages.familyDesk.saved);
}
