import { redirect } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import {
  ProviderSignOut,
  ProviderTwoStepSetup,
} from "@/components/super/provider-auth";
import { messages } from "@/lib/messages";
import {
  getProviderSession,
  SUPER_SIGN_IN,
} from "@/modules/super-admin/session";

/** The only page a provider session opens before two-step sign-in is on. */
export default async function ProviderSecurityPage() {
  const session = await getProviderSession();
  if (!session) redirect(SUPER_SIGN_IN);
  if (session.user.twoFactorEnabled) redirect("/super");
  const m = messages.superAdmin;
  return (
    <main>
      <AuthCard title={m.setupTitle} intro={m.setupIntro}>
        <ProviderTwoStepSetup />
        <ProviderSignOut />
      </AuthCard>
    </main>
  );
}
