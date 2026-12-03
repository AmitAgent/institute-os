import { AuthCard } from "@/components/auth/auth-card";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { messages } from "@/lib/messages";
import { NO_ACCESS_PATH } from "@/modules/identity-access/routes";
import { requireSession } from "@/modules/identity-access/session";

export const metadata = { title: messages.noAccess.title };

/** Where a signed-in person lands when they have no access. Needs a session only: it shows no institute data. */
export default async function NoAccessPage() {
  const session = await requireSession(NO_ACCESS_PATH);
  return (
    <AuthCard title={messages.noAccess.title} intro={messages.noAccess.body}>
      <p className="text-sm text-slate-700">
        {messages.noAccess.signedInAs} {session.user.email}
      </p>
      <div>
        <SignOutButton />
      </div>
    </AuthCard>
  );
}
