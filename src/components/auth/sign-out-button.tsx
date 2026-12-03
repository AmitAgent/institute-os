"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { messages } from "@/lib/messages";
import { authClient } from "@/modules/identity-access/client";

export function SignOutButton() {
  const [busy, setBusy] = useState(false);
  async function signOut() {
    setBusy(true);
    try {
      await authClient.signOut();
    } finally {
      // Full navigation: drops any cached portal pages for the signed-out user.
      window.location.assign("/sign-in");
    }
  }
  return (
    <Button variant="secondary" onClick={signOut} disabled={busy}>
      {messages.auth.signOut}
    </Button>
  );
}
