import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { AuthCard } from "@/components/auth/auth-card";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { messages } from "@/lib/messages";

export const metadata = {
  title: messages.auth.resetTitle,
  // The URL carries a live token: keep it out of search indexes and referrers.
  robots: { index: false },
  referrer: "no-referrer",
};

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; error?: string }>;
}) {
  const { token, error } = await searchParams;
  return (
    <AuthCard title={messages.auth.resetTitle}>
      {token && !error ? (
        <ResetPasswordForm token={token} />
      ) : (
        <div className="flex flex-col gap-4">
          <Alert variant="error">{messages.auth.resetInvalid}</Alert>
          <Link
            href="/forgot-password"
            className="min-h-11 py-2 font-medium text-brand underline underline-offset-4"
          >
            {messages.auth.forgotTitle}
          </Link>
        </div>
      )}
    </AuthCard>
  );
}
