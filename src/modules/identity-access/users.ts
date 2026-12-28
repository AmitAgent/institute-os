import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Auth } from "./auth";
import type { InviteMailer, InviteResult } from "./mailer";
import { emailSchema, nameSchema, passwordSchema } from "./password-policy";

export class UserAlreadyExistsError extends Error {
  constructor() {
    super("A user with this email address already exists.");
    this.name = "UserAlreadyExistsError";
  }
}

/** Looks a user up by email (any letter case). Returns null when there is none. */
export async function findUserByEmail(
  auth: Auth,
  email: string,
): Promise<{ id: string; email: string; name: string } | null> {
  const normalised = emailSchema.parse(email);
  const ctx = await auth.$context;
  const found = await ctx.internalAdapter.findUserByEmail(normalised);
  return found
    ? {
        id: found.user.id,
        email: found.user.email,
        name: found.user.name,
      }
    : null;
}

const createUserSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});

export type CreateUserInput = z.input<typeof createUserSchema>;

/**
 * Creates a global user with a password login. This is the ONLY way an account is created in Phase 05
 * (the public sign-up endpoint is disabled). It is used by `scripts/create-owner.ts`. It never overwrites
 * an existing user. Tenant membership and the owner role are attached by `bootstrapOwnerUnchecked` (Phase 06).
 */
export async function createUserWithPassword(
  auth: Auth,
  input: CreateUserInput,
): Promise<{ id: string; email: string }> {
  const { password, ...person } = createUserSchema.parse(input);
  const ctx = await auth.$context;
  return createUserWithPasswordHash(auth, {
    ...person,
    passwordHash: await ctx.password.hash(password),
  });
}

/** The same with a password that was hashed earlier, by the same library (Phase 83: an institute asked for by form). */
export async function createUserWithPasswordHash(
  auth: Auth,
  input: { name: string; email: string; passwordHash: string },
): Promise<{ id: string; email: string }> {
  const { passwordHash } = input;
  const name = nameSchema.parse(input.name);
  const email = emailSchema.parse(input.email);
  const ctx = await auth.$context;
  if (await ctx.internalAdapter.findUserByEmail(email)) {
    throw new UserAlreadyExistsError();
  }
  const user = await ctx.internalAdapter.createUser(
    { name, email, emailVerified: true },
    { method: "admin" },
  );
  await ctx.internalAdapter.linkAccount({
    userId: user.id,
    providerId: "credential",
    accountId: user.id,
    password: passwordHash,
  });
  return { id: user.id, email: user.email };
}

/**
 * Accounts for the parent portal (Phase 19A.1, ADR-0024). A new account has NO password: the person chooses one
 * through the setup link, which is the ordinary password-reset link (single use, one hour). Existing accounts are
 * reused as they are and never changed here.
 */
export function createPortalAccounts(auth: Auth) {
  return {
    async findOrCreateUser(input: {
      email: string;
      name: string;
    }): Promise<{ id: string; created: boolean }> {
      const email = emailSchema.parse(input.email);
      const name = nameSchema.parse(input.name);
      const ctx = await auth.$context;
      const found = await ctx.internalAdapter.findUserByEmail(email);
      if (found) return { id: found.user.id, created: false };
      const user = await ctx.internalAdapter.createUser(
        { name, email, emailVerified: false },
        { method: "admin" },
      );
      return { id: user.id, created: true };
    },
    async sendSetupLink(email: string): Promise<void> {
      await auth.api.requestPasswordReset({
        body: {
          email: emailSchema.parse(email),
          redirectTo: "/reset-password",
        },
      });
    },
  };
}

/** An invitation is opened in the evening or at the weekend, so its link lasts longer than the hour of a reset. */
export const INVITE_TTL_DAYS = 7;

export type PortalInviter = {
  send(person: { userId: string; email: string }): Promise<InviteResult>;
};

/**
 * Sends one invitation to the parent portal and says whether it went out (Phase 112, ADR-0107). A person without a
 * password gets a link to choose one: the same single-use token as a reset. Someone who already has a password is only
 * told to sign in: a link that lasts for days must never open an account that is in use.
 */
export function createPortalInviter(
  auth: Auth,
  mailer: InviteMailer,
  institute: { origin: string; name: string },
): PortalInviter {
  return {
    async send({ userId, email }) {
      const { internalAdapter } = await auth.$context;
      const known = (await internalAdapter.findAccounts(userId)).some(
        (account) => account.providerId === "credential" && account.password,
      );
      let setupUrl: string | null = null;
      if (!known) {
        const token = randomBytes(24).toString("base64url");
        await internalAdapter.createVerificationValue({
          identifier: `reset-password:${token}`,
          value: userId,
          expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000),
        });
        setupUrl = `${institute.origin}/reset-password?token=${token}`;
      }
      return mailer.sendInvite({
        to: email,
        institute: institute.name,
        signInUrl: `${institute.origin}/sign-in`,
        setupUrl,
      });
    },
  };
}
