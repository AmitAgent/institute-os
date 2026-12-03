import { z } from "zod";
import type { Auth } from "./auth";
import { emailSchema, nameSchema, passwordSchema } from "./password-policy";

export class UserAlreadyExistsError extends Error {
  constructor() {
    super("A user with this email address already exists.");
    this.name = "UserAlreadyExistsError";
  }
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
 * an existing user. Tenant membership and the owner role are attached in Phase 06.
 */
export async function createUserWithPassword(
  auth: Auth,
  input: CreateUserInput,
): Promise<{ id: string; email: string }> {
  const { name, email, password } = createUserSchema.parse(input);
  const ctx = await auth.$context;
  if (await ctx.internalAdapter.findUserByEmail(email)) {
    throw new UserAlreadyExistsError();
  }
  const passwordHash = await ctx.password.hash(password);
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
