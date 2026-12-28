"use client";
import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";

const m = messages.verifyGuardians;
export type Option = { value: string; label: string; count?: number };

/** A class whose last guardian was just verified stays in its filter, with 0, for as long as it is chosen. */
const withChosen = (options: Option[], chosen: Option | undefined) =>
  !chosen || options.some((o) => o.value === chosen.value)
    ? options
    : [...options, { ...chosen, count: 0 }];

export function Choice({
  label,
  every,
  value,
  options,
  onChange,
}: {
  label: string;
  every: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex w-full flex-col gap-1 sm:w-60">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-11 w-full rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
      >
        <option value="">{every}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.count === undefined
              ? o.label
              : fill(m.choice, { label: o.label, count: o.count })}
          </option>
        ))}
      </select>
    </div>
  );
}

type Query = {
  status?: string;
  group?: string;
  added?: string;
  search?: string;
};

/** Class or batch, day added and search: the filters of both guardian lists (Phases 109 and 112). */
export function GuardianFilters({
  groups,
  days,
  query,
  searchLabel,
  onChange,
  children,
}: {
  groups: Option[];
  days: Option[];
  query: Query;
  searchLabel: string;
  onChange: (query: Query) => void;
  /** A filter of one list only. It comes first. */
  children?: ReactNode;
}) {
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<{ group?: Option; added?: Option }>({});
  return (
    <div className="flex flex-wrap items-end gap-3">
      {children}
      <Choice
        label={m.group}
        every={m.allGroups}
        value={query.group ?? ""}
        options={withChosen(groups, picked.group)}
        onChange={(group) => {
          setPicked({
            ...picked,
            group: groups.find((o) => o.value === group),
          });
          onChange({ ...query, group });
        }}
      />
      <Choice
        label={m.added}
        every={m.allDays}
        value={query.added ?? ""}
        options={withChosen(days, picked.added)}
        onChange={(added) => {
          setPicked({ ...picked, added: days.find((o) => o.value === added) });
          onChange({ ...query, added });
        }}
      />
      <form
        className="flex w-full flex-wrap items-end gap-2 sm:w-auto"
        onSubmit={(event) => {
          event.preventDefault();
          onChange({ ...query, search });
        }}
      >
        <div className="w-full sm:w-60">
          <FormField
            label={searchLabel}
            type="search"
            maxLength={100}
            autoComplete="off"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <Button type="submit" variant="secondary">
          {m.searchButton}
        </Button>
        {query.status || query.group || query.added || query.search ? (
          <Button
            variant="ghost"
            onClick={() => {
              setSearch("");
              setPicked({});
              onChange({});
            }}
          >
            {m.clear}
          </Button>
        ) : null}
      </form>
    </div>
  );
}
