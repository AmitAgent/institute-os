import { hashPassword } from "better-auth/crypto";
import { and, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getControlDb, schema } from "@/lib/db";
import { getEnv } from "@/lib/env";
import {
  emailSchema,
  passwordSchema,
} from "@/modules/identity-access/password-policy";
import { isSuperAdminHost, normalizeHost } from "@/modules/tenancy/host";
import { listPresets } from "@/modules/tenancy/presets";
import { auditedAction, type ProviderActor } from "./audit";
import { detailsFields } from "./details";
import {
  parseInput,
  requiredText,
  SuperInputError,
  wholeNumber,
} from "./input";

/**
 * Asking for a new institute (Phase 83, ADR-0096). This only stores the request. The server job makes the institute; the
 * website has no right to create databases.
 */
const pj = schema.providerInstituteJobs;

const formSchema = z
  .object({
    ...detailsFields,
    name: requiredText(120).pipe(z.string().min(2, "This is too short.")),
    slug: z
      .string()
      .trim()
      .regex(
        /^[a-z0-9]+(-[a-z0-9]+)*$/,
        "Use small letters, digits and dashes, for example sunrise-school.",
      )
      .min(2, "This is too short.")
      .max(55, "At most 55 characters.")
      // /super/institutes/new is this form.
      .refine((v) => v !== "new", "Choose another short name."),
    presetKey: z.string().min(1, "Choose the board and classes."),
    domain: z
      .string()
      .trim()
      .transform((v, ctx) => {
        if (!v) return null;
        const host = normalizeHost(v);
        if (host?.includes(".")) return host;
        ctx.addIssue({
          code: "custom",
          message: "Give a domain such as school.example.in.",
        });
        return z.NEVER;
      }),
    branchName: requiredText(80),
    ownerName: requiredText(120),
    ownerEmail: z
      .string()
      .refine(
        (v) => emailSchema.safeParse(v).success,
        "Give a full email address.",
      )
      .transform((v) => emailSchema.parse(v)),
    ownerPassword: passwordSchema,
    freeMonths: wholeNumber(12).refine((n) => n >= 1, "At least 1 month."),
    helper: z
      .string()
      .regex(/^\d{0,6}$/, "Choose a helper.")
      .transform((v) => (v ? Number(v) : null)),
  })
  .superRefine((v, ctx) => {
    if (v.kind !== "customer" && v.setupFee !== null)
      ctx.addIssue({
        code: "custom",
        path: ["setupFee"],
        message: "Only a customer pays the one-time fee.",
      });
    if (v.kind === "customer" && v.freeMonths !== 1)
      ctx.addIssue({
        code: "custom",
        path: ["freeMonths"],
        message: "A customer gets 1 free month. The monthly payment follows.",
      });
  });
export type NewInstituteInput = z.input<typeof formSchema>;

export const listFormPresets = () => listPresets(getControlDb());

/** The short name and domain must be free, also among erased institutes and other requests. */
async function checkFree(slug: string, domain: string | null) {
  const control = getControlDb();
  const errors: Record<string, string> = {};
  const t = schema.tenants;
  const r = schema.instituteDatabases;
  const same = domain
    ? {
        t: or(eq(t.slug, slug), eq(t.primaryDomain, domain)),
        r: or(eq(r.slug, slug), eq(r.primaryDomain, domain)),
      }
    : { t: eq(t.slug, slug), r: eq(r.slug, slug) };
  const used = [
    ...(await control
      .select({ slug: t.slug, domain: t.primaryDomain })
      .from(t)
      .where(same.t)),
    ...(await control
      .select({ slug: r.slug, domain: r.primaryDomain })
      .from(r)
      .where(same.r)),
    ...(await control
      .select({
        slug: pj.slug,
        domain: sql<string | null>`${pj.input}->>'domain'`,
      })
      .from(pj)
      .where(
        or(
          eq(pj.slug, slug),
          and(
            ne(pj.status, "done"),
            sql`${pj.input}->>'domain' = ${domain ?? ""}`,
          ),
        ),
      )),
  ];
  if (used.some((u) => u.slug === slug))
    errors.slug = "This short name is already used. Choose another.";
  if (domain && used.some((u) => u.domain === domain))
    errors.domain = "This domain is already used by another institute.";
  if (domain && isSuperAdminHost(domain, getEnv().SUPER_ADMIN_HOST))
    errors.domain = "This is the address of this site.";
  return errors;
}

export async function requestInstitute(
  actor: ProviderActor,
  input: NewInstituteInput,
  startYear: number,
): Promise<void> {
  const data = parseInput(formSchema, input);
  const errors = await checkFree(data.slug, data.domain);
  if (!(await listFormPresets()).some((p) => p.key === data.presetKey))
    errors.presetKey = "Choose the board and classes.";
  if (Object.keys(errors).length)
    throw new SuperInputError(Object.values(errors)[0]!, errors);
  const ownerPasswordHash = await hashPassword(data.ownerPassword);
  await auditedAction(
    getControlDb(),
    actor,
    {
      action: "institute.request",
      instituteSlug: data.slug,
      details: {
        name: data.name,
        preset: data.presetKey,
        domain: data.domain,
        kind: data.kind,
        setupFeePaise: data.setupFee,
        freeMonths: data.freeMonths,
        helper: data.helper,
      },
    },
    async () => {
      const rows = await getControlDb()
        .insert(pj)
        .values({
          slug: data.slug,
          name: data.name,
          ownerPasswordHash,
          requestedBy: actor.email,
          input: {
            presetKey: data.presetKey,
            domain: data.domain,
            branchName: data.branchName,
            startYear,
            ownerEmail: data.ownerEmail,
            ownerName: data.ownerName,
            freeMonths: data.freeMonths,
            helper: data.helper,
            details: {
              kind: data.kind,
              contactName: data.contactName,
              contactPhone: data.contactPhone,
              address: data.address,
              joinedOn: data.joinedOn,
              setupFeePaise: data.setupFee,
              notes: data.notes,
            },
          },
        })
        .onConflictDoNothing()
        .returning({ id: pj.id });
      // A double click: the first one is already waiting.
      if (!rows.length)
        throw new SuperInputError("This institute was already asked for.", {
          slug: "This short name is already used. Choose another.",
        });
    },
  );
}

/** Not ready yet, newest first. */
export const listInstituteJobs = () =>
  getControlDb()
    .select({
      id: pj.id,
      slug: pj.slug,
      name: pj.name,
      status: pj.status,
      problem: pj.problem,
      createdAt: pj.createdAt,
    })
    .from(pj)
    .where(ne(pj.status, "done"))
    .orderBy(desc(pj.createdAt));

/** Tries a failed one again, or forgets it. What was already made stays. */
export async function changeInstituteJob(
  actor: ProviderActor,
  slug: string,
  change: "retry" | "remove",
): Promise<void> {
  await auditedAction(
    getControlDb(),
    actor,
    { action: `institute.request_${change}`, instituteSlug: slug },
    async () => {
      const failed = and(eq(pj.slug, slug), inArray(pj.status, ["failed"]));
      const control = getControlDb();
      const rows =
        change === "retry"
          ? await control
              .update(pj)
              .set({ status: "waiting", problem: null })
              .where(failed)
              .returning({ id: pj.id })
          : await control.delete(pj).where(failed).returning({ id: pj.id });
      if (!rows.length)
        throw new SuperInputError(
          "This changed since the page was opened. Check the list.",
        );
    },
  );
}
