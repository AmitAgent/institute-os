import { ExperienceHome } from "@/components/shared/placeholders";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";

export default async function ParentHome() {
  await requirePermission("portal.parent.access");
  return <ExperienceHome title={messages.experiences.parent} role="parent" />;
}
