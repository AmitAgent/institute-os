import { messages } from "@/lib/messages";
import {
  APPLICATION_STATUSES,
  DOCUMENT_STATUSES,
  DOCUMENT_TYPES,
  ENROLLMENT_STATUSES,
  type ApplicationStatus,
  type DocumentStatus,
  type DocumentType,
  type DuplicateReviewStatus,
  type EnrollmentStatus,
} from "@/lib/db/schema/applications";

const m = messages.applications;
const e = messages.enrollments;

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  in_progress: m.statusInProgress,
  pending_approval: m.statusPendingApproval,
  approved: m.statusApproved,
  enrolled: m.statusEnrolled,
  rejected: m.statusRejected,
  withdrawn: m.statusWithdrawn,
};

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  birth_certificate: m.docBirthCertificate,
  previous_marksheet: m.docPreviousMarksheet,
  transfer_certificate: m.docTransferCertificate,
  passport_photo: m.docPassportPhoto,
  address_proof: m.docAddressProof,
};

export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  pending: m.docPending,
  received: m.docReceived,
  verified: m.docVerified,
  waived: m.docWaived,
};

export const REVIEW_LABELS: Record<DuplicateReviewStatus, string> = {
  pending: m.reviewPending,
  confirmed_new: m.reviewNew,
  linked_existing: m.reviewLinked,
};

export const ENROLLMENT_STATUS_LABELS: Record<EnrollmentStatus, string> = {
  active: e.statusActive,
  withdrawn: e.statusWithdrawn,
  completed: e.statusCompleted,
};

export const applicationStatusOptions = APPLICATION_STATUSES.map((value) => ({
  value,
  label: APPLICATION_STATUS_LABELS[value],
}));

export const documentStatusOptions = DOCUMENT_STATUSES.map((value) => ({
  value,
  label: DOCUMENT_STATUS_LABELS[value],
}));

export const documentTypes = DOCUMENT_TYPES;
export const enrollmentStatuses = ENROLLMENT_STATUSES;

/** Outstanding checklist items: neither verified nor waived. */
export function outstandingDocuments(
  documents: { status: DocumentStatus }[],
): number {
  return documents.filter(
    (document) =>
      document.status !== "verified" && document.status !== "waived",
  ).length;
}
