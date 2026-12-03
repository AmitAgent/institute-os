import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { messages } from "@/lib/messages";
import { sectionLabel, type Role } from "@/lib/navigation";

export function ExperienceHome({ title, role }: { title: string; role: Role }) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <Alert variant="info">
        {messages.experiences[role]}: {messages.states.emptyBody}
      </Alert>
    </div>
  );
}

export function SectionPlaceholder({
  role,
  slug,
}: {
  role: Role;
  slug: string;
}) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{sectionLabel(role, slug)}</h1>
      <EmptyState />
    </div>
  );
}
