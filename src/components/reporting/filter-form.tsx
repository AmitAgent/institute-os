type Option = { id: string; name: string };
const selectClass =
  "min-h-11 rounded-md border border-slate-400 bg-white px-3 text-base";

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
          <input
            type={i.type}
            name={i.name}
            defaultValue={i.value}
            max={i.max}
            className={selectClass}
          />
        </label>
      ))}
      {selects.map((s) => (
        <label key={s.name} className="flex flex-col gap-1 text-sm font-medium">
          {s.label}
          <select name={s.name} defaultValue={s.value} className={selectClass}>
            {s.emptyLabel !== undefined ? (
              <option value="">{s.emptyLabel}</option>
            ) : null}
            {s.options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      ))}
      <button
        type="submit"
        className="min-h-11 rounded-md bg-indigo-700 px-4 font-medium text-white hover:bg-indigo-800"
      >
        {submitLabel}
      </button>
    </form>
  );
}
