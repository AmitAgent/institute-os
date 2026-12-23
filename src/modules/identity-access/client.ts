"use client";
import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/**
 * Browser client. No baseURL on purpose: it calls /api/auth on whichever tenant host served the page.
 * The two-factor plugin (Phase 56) adds `authClient.twoFactor.*`; the sign-in form handles the code step itself.
 */
export const authClient = createAuthClient({ plugins: [twoFactorClient()] });
