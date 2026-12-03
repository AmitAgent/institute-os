import { AuthCard } from "@/components/auth/auth-card";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { messages } from "@/lib/messages";

export const metadata = { title: messages.auth.forgotTitle };

export default function ForgotPasswordPage() {
  return (
    <AuthCard
      title={messages.auth.forgotTitle}
      intro={messages.auth.forgotIntro}
    >
      <ForgotPasswordForm />
    </AuthCard>
  );
}
