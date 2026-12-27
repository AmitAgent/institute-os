import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";

type Option = { id: string; name: string };

/** A plain GET form of selects and date inputs: the page reads the query string on the server. */
export function GetFilterForm({
  selects,
  inputs = [],
  hidden = {},
  submitLabel,
}: {
  selects: {
    name: string;
    label: string;
    value: string;
    options: Option[];
    emptyLabel?: string;
  }[];
  inputs?: {
    name: string;
    label: string;
    type: "date" | "month";
    value: string;
    max?: string;
  }[];
  hidden?: Record<string, string>;
  submitLabel: string;
}) {
  return (
    <form method="get" className="flex flex-wrap items-end gap-3">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {inputs.map((i) => (
        <label key={i.name} className="flex flex-col gap-1 text-sm font-medium">
          {i.label}
          <Input
            type={i.type}
            name={i.name}
            defaultValue={i.value}
            max={i.max}
          />
        </label>
      ))}
      {selects.map((s) => (
        <label key={s.name} className="flex flex-col gap-1 text-sm font-medium">
          {s.label}
          <Select name={s.name} defaultValue={s.value}>
            {s.emptyLabel !== undefined ? (
              <option value="">{s.emptyLabel}</option>
            ) : null}
            {s.options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </Select>
        </label>
      ))}
      <Button type="submit" variant="secondary">
        {submitLabel}
      </Button>
    </form>
  );
}
