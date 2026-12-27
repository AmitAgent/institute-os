import { Badge } from "@/components/ui/badge";
import { messages } from "@/lib/messages";

const m = messages.organisation;

export function StatusBadge({ archived }: { archived: boolean }) {
  return (
    <Badge tone={archived ? "neutral" : "success"}>
      {archived ? m.archived : m.active}
    </Badge>
  );
}

export function modelLabel(model: "school" | "coaching"): string {
  return model === "school" ? m.modelSchoolShort : m.modelCoachingShort;
}
