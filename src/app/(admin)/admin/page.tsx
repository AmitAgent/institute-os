import { ExperienceHome } from "@/components/shared/placeholders";
import { messages } from "@/lib/messages";

export default function AdminHome() {
  return <ExperienceHome title={messages.experiences.admin} role="admin" />;
}
