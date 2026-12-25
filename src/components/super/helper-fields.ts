import { messages } from "@/lib/messages";
import { rupeesInput } from "./detail-fields";
import type { Field } from "./fields";

const h = messages.superAdmin.helpers;

export const helperFields = (saved?: {
  name: string;
  phone: string;
  language: string;
  joiningPercent: number;
  monthlyPaise: number;
}): Field[] => [
  {
    name: "name",
    label: h.name,
    maxLength: 120,
    required: true,
    saved: saved?.name,
  },
  {
    name: "phone",
    label: h.phone,
    type: "tel",
    maxLength: 20,
    required: true,
    saved: saved ? `+${saved.phone}` : "",
  },
  {
    name: "language",
    label: h.language,
    maxLength: 40,
    required: true,
    saved: saved?.language ?? "Hindi",
  },
  {
    name: "joiningPercent",
    label: h.joiningPercent,
    hint: h.joiningHint,
    type: "number",
    min: 0,
    max: 100,
    required: true,
    saved: String(saved?.joiningPercent ?? 30),
  },
  {
    name: "monthly",
    label: h.monthly,
    hint: h.monthlyHint,
    maxLength: 12,
    required: true,
    saved: rupeesInput(saved?.monthlyPaise ?? 40_000),
  },
];
