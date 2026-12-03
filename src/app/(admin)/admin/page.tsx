import { ExperienceHome } from "@/components/shared/placeholders";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";

export default async function AdminHome() {
  await requirePermission("portal.admin.access");
  return <ExperienceHome title={messages.experiences.admin} role="admin" />;
}
