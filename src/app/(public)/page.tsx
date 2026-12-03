import { ExperienceHome } from "@/components/shared/placeholders";
import { messages } from "@/lib/messages";

export default function Home() {
  return <ExperienceHome title={messages.appName} role="public" />;
}
