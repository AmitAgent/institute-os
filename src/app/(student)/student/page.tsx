import { ExperienceHome } from "@/components/shared/placeholders";
import { messages } from "@/lib/messages";
import { requireSession } from "@/modules/identity-access/session";

export default async function StudentHome() {
  await requireSession();
  return <ExperienceHome title={messages.experiences.student} role="student" />;
}
