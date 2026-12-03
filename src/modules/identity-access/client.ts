"use client";
import { createAuthClient } from "better-auth/react";

/** Browser client. No baseURL on purpose: it calls /api/auth on whichever tenant host served the page. */
export const authClient = createAuthClient();
