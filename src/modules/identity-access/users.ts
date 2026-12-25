import { z } from "zod";
import type { Auth } from "./auth";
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
