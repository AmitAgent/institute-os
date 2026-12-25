import { PROVIDER_INSTITUTE_KINDS } from "@/lib/db/schema";
import { messages } from "@/lib/messages";
import type { Field } from "./fields";

const d = messages.superAdmin.details;

/** Paise as a plain number for an input: 400000 → "4000". */
export const rupeesInput = (paise: number | null) =>
  paise === null ? "" : String(paise / 100);

/** The provider's fields about an institute that are the same when adding one and when changing it. */
export function detailFields(saved: {
  kind: string;
  contactName: string | null;
  contactPhone: string | null;
  address: string | null;
  joinedOn: string | null;
  setupFeePaise: number | null;
  notes: string | null;
}): Field[] {
  return [
    {
      name: "kind",
      label: d.kind,
      hint: d.kindHint,
      type: "select",
      saved: saved.kind,
      options: PROVIDER_INSTITUTE_KINDS.map((k) => ({
        value: k,
        label: d.kinds[k],
      })),
    },
    {
      name: "contactName",
      label: d.contactName,
      maxLength: 120,
      saved: saved.contactName ?? "",
    },
    {
      name: "contactPhone",
      label: d.contactPhone,
      type: "tel",
      maxLength: 20,
      saved: saved.contactPhone ? `+${saved.contactPhone}` : "",
    },
    {
      name: "address",
      label: d.address,
      maxLength: 300,
      saved: saved.address ?? "",
    },
    {
      name: "joinedOn",
      label: d.joinedOn,
      type: "date",
      saved: saved.joinedOn ?? "",
    },
    {
      name: "setupFee",
      label: d.setupFee,
      hint: d.setupFeeHint,
      maxLength: 12,
      saved: rupeesInput(saved.setupFeePaise),
    },
    {
      name: "notes",
      label: d.notes,
      hint: d.notesHint,
      type: "textarea",
      maxLength: 2000,
      saved: saved.notes ?? "",
    },
  ];
}
