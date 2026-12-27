import { redirect } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { SignInScreen } from "@/components/auth/sign-in-screen";
import { SignInForm } from "@/components/auth/sign-in-form";
import { messages } from "@/lib/messages";
import { safeNextPath } from "@/modules/identity-access";
import { getCurrentSession } from "@/modules/identity-access/session";
import { requireTenant } from "@/modules/tenancy/current";

export const metadata = { title: messages.auth.signInTitle };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next: rawNext } = await searchParams;
  const next = safeNextPath(Array.isArray(rawNext) ? rawNext[0] : rawNext);
  if (await getCurrentSession()) redirect(next);
  const { name, branding } = await requireTenant();
  return (
    <SignInScreen
      name={name}
      tagline={branding.tagline}
      welcomeLine={branding.welcomeLine}
      logoUrl={branding.logoPath}
      photoUrl={branding.signInPhotoPath}
    >
      <AuthCard
        title={messages.auth.signInTitle}
        intro={messages.auth.signInIntro}
      >
        <SignInForm next={next} />
      </AuthCard>
    </SignInScreen>
  );
}
