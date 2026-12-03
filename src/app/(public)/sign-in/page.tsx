import { redirect } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { SignInForm } from "@/components/auth/sign-in-form";
import { messages } from "@/lib/messages";
import { safeNextPath } from "@/modules/identity-access";
import { getCurrentSession } from "@/modules/identity-access/session";

export const metadata = { title: messages.auth.signInTitle };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next: rawNext } = await searchParams;
  const next = safeNextPath(Array.isArray(rawNext) ? rawNext[0] : rawNext);
  if (await getCurrentSession()) redirect(next);
  return (
    <AuthCard
      title={messages.auth.signInTitle}
      intro={messages.auth.signInIntro}
    >
      <SignInForm next={next} />
    </AuthCard>
  );
}
