import { ExperienceHome } from "@/components/shared/placeholders";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";

export default async function StudentHome() {
  await requirePermission("portal.student.access");
  return <ExperienceHome title={messages.experiences.student} role="student" />;
}
