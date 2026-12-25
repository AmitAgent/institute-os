import { and, asc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getControlDb, schema, type Database } from "@/lib/db";
import type { ProviderActor } from "./audit";
import { SuperInputError } from "./input";
import { lockLedger, partnerAccount } from "./ledger";

/**
 * The partners who own the business (Phase 86, ADR-0097). A provider account sees finance only when it belongs to an
 * active partner; for any other account those pages do not exist.
 */
const p = schema.partners;

export type Partner = typeof p.$inferSelect;
export type PartnerActor = ProviderActor & {
  partnerId: string;
  partnerName: string;
};

export async function findPartner(providerUserId: string) {
  const [row] = await getControlDb()
    .select()
    .from(p)
    .where(and(eq(p.providerUserId, providerUserId), eq(p.active, true)));
  return row ?? null;
}

/** Every finance page and action calls this right after `requireProvider` (a test enforces it). */
export async function requirePartner(
  provider: ProviderActor,
): Promise<PartnerActor> {
  const partner = await findPartner(provider.id);
  if (!partner) notFound();
  return { ...provider, partnerId: partner.id, partnerName: partner.name };
}

/** For the menu only: `requirePartner` decides who gets in. */
export async function isPartnerEmail(email: string): Promise<boolean> {
  const u = schema.providerUsers;
  const rows = await getControlDb()
    .select({ id: p.id })
    .from(p)
    .innerJoin(u, eq(u.id, p.providerUserId))
    .where(and(eq(u.email, email), eq(p.active, true)));
  return rows.length > 0;
}

export const listPartners = (db: Database = getControlDb()) =>
  db
    .select()
    .from(p)
    .where(eq(p.active, true))
    .orderBy(asc(p.createdAt), asc(p.name));

/** Once, from the server (`npm run provider:partners`). Changing shares later needs a decision by both. */
export async function setUpPartners(
  db: Database,
  input: { email: string; name: string; sharePercent: number }[],
): Promise<void> {
  if (input.reduce((sum, x) => sum + x.sharePercent, 0) !== 100)
    throw new SuperInputError("The shares must add up to 100.");
  await db.transaction(async (tx) => {
    await lockLedger(tx);
    if ((await tx.select({ id: p.id }).from(p).limit(1)).length)
      throw new SuperInputError("The partners are already set up.");
    for (const x of input) {
      const u = schema.providerUsers;
      const [user] = await tx
        .select({ id: u.id })
        .from(u)
        .where(eq(u.email, x.email.trim().toLowerCase()));
      if (!user)
        throw new SuperInputError(
          `${x.email} has no account. Make it first with npm run provider:user.`,
        );
      const [row] = await tx
        .insert(p)
        .values({
          providerUserId: user.id,
          name: x.name,
          shareBps: Math.round(x.sharePercent * 100),
        })
        .returning({ id: p.id });
      await tx.insert(schema.ledgerAccounts).values(
        (["capital", "drawings", "current", "owed"] as const).map((kind) => ({
          code: partnerAccount(kind, row!.id),
          type: kind === "owed" ? ("liability" as const) : ("equity" as const),
          partnerId: row!.id,
        })),
      );
    }
  });
}

/** A partner whose account was removed gets a new one. */
export async function linkPartner(
  db: Database,
  input: { name: string; email: string },
): Promise<void> {
  const u = schema.providerUsers;
  const [user] = await db
    .select({ id: u.id })
    .from(u)
    .where(eq(u.email, input.email.trim().toLowerCase()));
  if (!user) throw new SuperInputError(`${input.email} has no account.`);
  const rows = await db
    .update(p)
    .set({ providerUserId: user.id })
    .where(eq(p.name, input.name))
    .returning({ id: p.id });
  if (!rows.length) throw new SuperInputError("No partner has this name.");
}
