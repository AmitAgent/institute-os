import { and, desc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getControlDb, schema } from "@/lib/db";
import { PROVIDER_SUPPORT_STATUSES } from "@/lib/db/schema";
import {
  answerSupportRequest,
  providerSupportQueue,
  SupportNotFoundError,
} from "@/modules/growth/support";
import { auditedAction, type ProviderActor } from "./audit";
import {
  parseInput,
  pastDay,
  requiredText,
  SuperInputError,
  wholeNumber,
} from "./input";
import { readInstitutes, withInstitute } from "./institutes";

/**
 * Support by phone or visit (Phase 84, ADR-0095): what was asked, who helped, how long it took. The provider's own notes,
 * apart from the requests an institute writes inside its admin site (Phase 66).
 */
const ps = schema.providerSupportRequests;
const ph = schema.providerHelpers;

const progress = {
  /** The helper's number, or empty for nobody. */
  helper: z.string().regex(/^\d{0,6}$/, "Choose a helper."),
  technical: z.boolean(),
  status: z.enum(PROVIDER_SUPPORT_STATUSES, "Choose a status."),
  minutes: wholeNumber(100_000),
  km: wholeNumber(100_000),
};
const progressSchema = z.object(progress);
const requestSchema = z.object({
  ...progress,
  openedOn: pastDay,
  problem: requiredText(1000),
});
export type SupportProgress = z.input<typeof progressSchema>;
export type SupportInput = z.input<typeof requestSchema>;

async function columns(data: z.output<typeof progressSchema>) {
  let helperId: string | null = null;
  if (data.helper) {
    const [row] = await getControlDb()
      .select({ id: ph.id })
      .from(ph)
      .where(eq(ph.number, Number(data.helper)));
    if (!row)
      throw new SuperInputError("Choose a helper.", {
        helper: "Choose a helper.",
      });
    helperId = row.id;
  }
  return {
    helperId,
    technical: data.technical,
    status: data.status,
    minutesSpent: data.minutes,
    travelKm: data.km,
  };
}

export async function addSupportRequest(
  actor: ProviderActor,
  slug: string,
  input: SupportInput,
): Promise<void> {
  const data = parseInput(requestSchema, input);
  await withInstitute(slug, async () => {});
  await auditedAction(
    getControlDb(),
    actor,
    { action: "support.add", instituteSlug: slug },
    async () => {
      await getControlDb()
        .insert(ps)
        .values({
          instituteSlug: slug,
          openedOn: data.openedOn,
          problem: data.problem,
          ...(await columns(data)),
        });
    },
  );
}

export async function saveSupportRequest(
  actor: ProviderActor,
  id: string,
  input: SupportProgress,
): Promise<void> {
  const data = parseInput(progressSchema, input);
  if (!z.uuid().safeParse(id).success)
    throw new SuperInputError("This request was not found.");
  await auditedAction(
    getControlDb(),
    actor,
    {
      action: "support.save",
      instituteSlug: null,
      details: { requestId: id, status: data.status, minutes: data.minutes },
    },
    async () => {
      const rows = await getControlDb()
        .update(ps)
        .set(await columns(data))
        .where(eq(ps.id, id))
        .returning({ id: ps.id });
      if (!rows.length)
        throw new SuperInputError("This request was not found.");
    },
  );
}

/** Not finished first, then the newest. */
export const listSupport = () =>
  getControlDb()
    .select({
      id: ps.id,
      instituteSlug: ps.instituteSlug,
      openedOn: ps.openedOn,
      problem: ps.problem,
      technical: ps.technical,
      status: ps.status,
      minutesSpent: ps.minutesSpent,
      travelKm: ps.travelKm,
      helperNumber: ph.number,
      helperName: ph.name,
    })
    .from(ps)
    .leftJoin(ph, eq(ph.id, ps.helperId))
    .orderBy(sql`${ps.status} = 'done'`, desc(ps.openedOn), desc(ps.createdAt))
    .limit(200);

export async function countOpenSupport(slug: string): Promise<number> {
  const [row] = await getControlDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(ps)
    .where(and(eq(ps.instituteSlug, slug), ne(ps.status, "done")));
  return row!.n;
}

/**
 * What institutes asked for about their website's look (Phase 83, ADR-0096), written on their own Help and support
 * screen. Only this topic: the others may describe a student and stay with `npm run support`.
 */
export async function listWebsiteRequests() {
  const found = await readInstitutes((db, slug) =>
    providerSupportQueue(db, "website").then((rows) =>
      rows.filter((r) => slug === undefined || r.institute === slug),
    ),
  );
  return found
    .flatMap((f) => f.rows ?? [])
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

export async function answerWebsiteRequest(
  actor: ProviderActor,
  slug: string,
  input: { id: string; response: string },
): Promise<void> {
  const { response } = parseInput(
    z.object({ response: requiredText(2000).pipe(z.string().min(2)) }),
    input,
  );
  await auditedAction(
    getControlDb(),
    actor,
    {
      action: "request.answer",
      instituteSlug: slug,
      details: { requestId: input.id },
    },
    () =>
      withInstitute(slug, (db) =>
        answerSupportRequest(db, {
          id: input.id,
          response,
          source: "app",
          topic: "website",
        }).catch((error: unknown) => {
          if (error instanceof SupportNotFoundError)
            throw new SuperInputError("This request was closed or not found.");
          throw error;
        }),
      ),
  );
}
