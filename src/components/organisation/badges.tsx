import { messages } from "@/lib/messages";

const m = messages.organisation;

export function StatusBadge({ archived }: { archived: boolean }) {
  return (
    <span
      className={
        archived
          ? "inline-block rounded-full border border-slate-500 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-800"
          : "inline-block rounded-full border border-green-700 bg-green-50 px-2 py-0.5 text-xs font-medium text-green-950"
      }
    >
      {archived ? m.archived : m.active}
    </span>
  );
}

export function modelLabel(model: "school" | "coaching"): string {
  return model === "school" ? m.modelSchoolShort : m.modelCoachingShort;
}
