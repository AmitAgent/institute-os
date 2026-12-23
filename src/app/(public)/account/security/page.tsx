import { AuthCard } from "@/components/auth/auth-card";
import { TwoFactorSettings } from "@/components/auth/two-factor-settings";
import { Alert } from "@/components/ui/alert";
import { messages } from "@/lib/messages";
import { requireSession } from "@/modules/identity-access/session";

export const dynamic = "force-dynamic";
export const metadata = { title: messages.auth.security.title };

/**
 * Sign-in security for the signed-in person (Phase 56, ADR-0084). Outside the admin layout on purpose: when the
 * institute requires two-factor, this is the one page an owner or principal without it can still open.
 */
export default async function SecurityPage({
  searchParams,
}: {
  searchParams: Promise<{ required?: string }>;
}) {
  const session = await requireSession("/account/security");
  const { required } = await searchParams;
  const enabled =
    (session.user as { twoFactorEnabled?: boolean | null }).twoFactorEnabled ===
    true;
  return (
    <AuthCard
      title={messages.auth.security.title}
      intro={messages.auth.security.intro}
    >
      {required === "1" && !enabled ? (
        <Alert variant="info">{messages.auth.security.required}</Alert>
      ) : null}
      <TwoFactorSettings
        enabled={enabled}
        next={required === "1" ? "/admin" : null}
      />
    </AuthCard>
  );
}
