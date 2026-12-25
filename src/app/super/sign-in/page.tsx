import { redirect } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { ProviderSignIn } from "@/components/super/provider-auth";
import { messages } from "@/lib/messages";
import { getProviderSession } from "@/modules/super-admin/session";

export default async function ProviderSignInPage() {
  if (await getProviderSession()) redirect("/super");
  const m = messages.superAdmin;
  return (
    <main>
      <AuthCard title={m.signInTitle} intro={m.signInIntro}>
        <ProviderSignIn />
      </AuthCard>
    </main>
  );
}
