"use client";
import { useState } from "react";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.superAdmin.record;

/** The fields of a paid or a free recharge. The server checks them again. */
export function RechargeFields() {
  const [kind, setKind] = useState("paid");
  return (
    <>
      <fieldset className="flex gap-6">
        <legend className="text-sm font-medium">{m.kind}</legend>
        {(["paid", "free"] as const).map((k) => (
          <label key={k} className="flex min-h-11 items-center gap-2">
            <input
              type="radio"
              name="kind"
              value={k}
              checked={kind === k}
              onChange={() => setKind(k)}
            />
            {m[k]}
          </label>
        ))}
      </fieldset>
      <FormField
        label={m.months}
        name="months"
        type="number"
        min={1}
        max={12}
        defaultValue={1}
        required
      />
      {kind === "paid" ? (
        <>
          <FormField label={m.paidOn} name="paidOn" type="date" required />
          <FormField
            label={m.reference}
            name="reference"
            maxLength={100}
            required
          />
        </>
      ) : null}
      <FormField
        label={m.note}
        hint={kind === "free" ? m.noteHint : undefined}
        name="note"
        maxLength={300}
        required={kind === "free"}
      />
    </>
  );
}
