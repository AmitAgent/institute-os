import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  decryptToken,
  encryptToken,
  parseKey,
  type KeyRing,
} from "@/integrations/youtube/token-crypto";
import { schema, type Database } from "@/lib/db";
import {
  SERVICE_KINDS,
  type ServiceKind,
} from "@/lib/db/schema/service-accounts";
import { getEnv, type ServerEnv } from "@/lib/env";
import { writeAuditLog } from "@/modules/audit";

/**
 * Each institute's own paid accounts (Phase 79, ADR-0091). Only the provider writes them
 * (`npm run service-accounts`); the app reads them on the server, for the institute it is working for, and nothing here
 * returns or logs a secret except `loadServiceAccount`, which the integrations use.
 */
export { SERVICE_KINDS, type ServiceKind };

const sa = schema.instituteServiceAccounts;
const secret = (min: number) =>
  z
    .string()
    .trim()
    .min(min, `must be at least ${min} characters`)
    .max(2000, "is too long")
    .regex(/^[\x21-\x7e]+$/, "must not contain spaces");

const SCHEMAS = {
  whatsapp: z.object({
    phoneNumberId: z
      .string()
      .trim()
      .regex(/^\d{5,30}$/, "must be digits"),
    accessToken: secret(20),
    appSecret: secret(16),
    verifyToken: secret(16),
  }),
  ai: z.object({ apiKey: secret(20) }),
  payments: z.object({
    keyId: z
      .string()
      .trim()
      .regex(
        /^rzp_(test|live)_[A-Za-z0-9]{6,40}$/,
        "must be a Razorpay key id",
      ),
    keySecret: secret(10),
    webhookSecret: secret(10),
  }),
} as const;

export type ServiceAccounts = {
  [K in ServiceKind]: z.infer<(typeof SCHEMAS)[K]>;
};

/** The fields of each service, in form order. */
export const SERVICE_FIELDS: {
  [K in ServiceKind]: readonly (keyof ServiceAccounts[K] & string)[];
} = {
  whatsapp: ["phoneNumberId", "accessToken", "appSecret", "verifyToken"],
  ai: ["apiKey"],
  payments: ["keyId", "keySecret", "webhookSecret"],
};

export class ServiceAccountError extends Error {
  constructor(
    message: string,
    readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message);
    this.name = "ServiceAccountError";
  }
}

/** The encryption keys, or null when none is set: then no institute has a working account. */
export function serviceKeys(
  env: Pick<
    ServerEnv,
    "INSTITUTE_SECRETS_KEY" | "INSTITUTE_SECRETS_KEY_PREVIOUS"
  > = getEnv(),
): KeyRing | null {
  if (!env.INSTITUTE_SECRETS_KEY) return null;
  return {
    current: parseKey(env.INSTITUTE_SECRETS_KEY),
    previous: env.INSTITUTE_SECRETS_KEY_PREVIOUS
      ? parseKey(env.INSTITUTE_SECRETS_KEY_PREVIOUS)
      : undefined,
  };
}

const contextOf = (tenantId: string, service: ServiceKind) =>
  `service-account:${tenantId}:${service}`;

function hintOf<K extends ServiceKind>(service: K, value: ServiceAccounts[K]) {
  if (service === "whatsapp")
    return `phone number ID …${(value as ServiceAccounts["whatsapp"]).phoneNumberId.slice(-4)}`;
  if (service === "payments") {
    const { keyId } = value as ServiceAccounts["payments"];
    return `${keyId.startsWith("rzp_live_") ? "live" : "test"} key …${keyId.slice(-4)}`;
  }
  return `key …${(value as ServiceAccounts["ai"]).apiKey.slice(-4)}`;
}

type Actor = { source: "script" | "app"; note?: string };

/** Saves (or replaces) an institute's account for one service and switches it on. All values are given together. */
export async function saveServiceAccount<K extends ServiceKind>(
  db: Database,
  keys: KeyRing | null,
  tenantId: string,
  service: K,
  input: unknown,
  actor: Actor = { source: "script" },
): Promise<{ hint: string }> {
  if (!keys)
    throw new ServiceAccountError(
      "INSTITUTE_SECRETS_KEY is not set on the server.",
    );
  const parsed = SCHEMAS[service].safeParse(input);
  if (!parsed.success) {
    // Field names and fixed messages only: never the value that was refused.
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues)
      fieldErrors[String(issue.path[0] ?? "")] ??=
        issue.code === "invalid_type" ? "is required" : issue.message;
    throw new ServiceAccountError(
      Object.entries(fieldErrors)
        .map(([k, v]) => `${k} ${v}`)
        .join("; "),
      fieldErrors,
    );
  }
  const value = parsed.data as ServiceAccounts[K];
  const hint = hintOf(service, value);
  const sealed = encryptToken(
    keys,
    JSON.stringify(value),
    contextOf(tenantId, service),
  );
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(sa)
      .values({ tenantId, service, sealed, hint, enabled: true })
      .onConflictDoUpdate({
        target: [sa.tenantId, sa.service],
        set: { sealed, hint, enabled: true },
      })
      .returning({ id: sa.id });
    await writeAuditLog(tx, {
      tenantId,
      actorUserId: null,
      source: actor.source,
      action: "service_account.saved",
      resourceType: "institute_service_account",
      resourceId: row!.id,
      newValues: { service, hint },
      reason: actor.note ?? null,
    });
  });
  return { hint };
}

/** Switches a service off (the values stay) or on again. */
export async function setServiceAccountEnabled(
  db: Database,
  tenantId: string,
  service: ServiceKind,
  enabled: boolean,
  actor: Actor = { source: "script" },
): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(sa)
      .set({ enabled })
      .where(and(eq(sa.tenantId, tenantId), eq(sa.service, service)))
      .returning({ id: sa.id });
    if (!row)
      throw new ServiceAccountError("This institute has no such account.");
    await writeAuditLog(tx, {
      tenantId,
      actorUserId: null,
      source: actor.source,
      action: enabled ? "service_account.enabled" : "service_account.disabled",
      resourceType: "institute_service_account",
      resourceId: row.id,
      newValues: { service, enabled },
      reason: actor.note ?? null,
    });
  });
}

export type ServiceAccountView = {
  service: ServiceKind;
  configured: boolean;
  enabled: boolean;
  hint: string | null;
  updatedAt: Date | null;
};

/** What may be shown: never a secret. */
export async function describeServiceAccounts(
  db: Database,
  tenantId: string,
): Promise<ServiceAccountView[]> {
  const rows = await db
    .select({
      service: sa.service,
      enabled: sa.enabled,
      hint: sa.hint,
      updatedAt: sa.updatedAt,
    })
    .from(sa)
    .where(eq(sa.tenantId, tenantId));
  return SERVICE_KINDS.map((service) => {
    const row = rows.find((r) => r.service === service);
    return {
      service,
      configured: Boolean(row),
      enabled: row?.enabled ?? false,
      hint: row?.hint ?? null,
      updatedAt: row?.updatedAt ?? null,
    };
  });
}

/**
 * One institute's account, opened, or null: none saved, switched off, or not readable with the server's keys (then one
 * log line says so, without any value). Never cached, so switching off works at once.
 */
export async function loadServiceAccount<K extends ServiceKind>(
  db: Database,
  tenantId: string,
  service: K,
  keys: KeyRing | null = serviceKeys(),
): Promise<ServiceAccounts[K] | null> {
  if (!keys) return null;
  const [row] = await db
    .select({ sealed: sa.sealed })
    .from(sa)
    .where(
      and(
        eq(sa.tenantId, tenantId),
        eq(sa.service, service),
        eq(sa.enabled, true),
      ),
    );
  if (!row) return null;
  try {
    const { plaintext } = decryptToken(
      keys,
      row.sealed,
      contextOf(tenantId, service),
    );
    return SCHEMAS[service].parse(JSON.parse(plaintext)) as ServiceAccounts[K];
  } catch {
    console.error(
      JSON.stringify({
        level: "error",
        kind: "service_account_unreadable",
        service,
      }),
    );
    return null;
  }
}

/**
 * Would a message to parents on this channel leave the server for this institute? The same decision as `whatsAppFor`
 * and `getEmail`, without making a provider, so a preview does not promise messages that cannot be sent.
 */
export async function canMessageParents(
  db: Database,
  tenantId: string,
  channel: "whatsapp" | "email",
): Promise<boolean> {
  const env = getEnv();
  if (env.APP_ENV === "test") return true;
  if (channel === "email") return env.EMAIL_DRIVER !== "off";
  if (env.WHATSAPP_DRIVER !== "cloud") return env.WHATSAPP_DRIVER === "mock";
  return (await loadServiceAccount(db, tenantId, "whatsapp")) !== null;
}

/** After a key rotation: seals every account of this database with the current key. Returns how many changed. */
export async function resealServiceAccounts(
  db: Database,
  keys: KeyRing,
): Promise<number> {
  const rows = await db.select().from(sa);
  let changed = 0;
  for (const row of rows) {
    const context = contextOf(row.tenantId, row.service);
    const { plaintext, usedPrevious } = decryptToken(keys, row.sealed, context);
    if (!usedPrevious) continue;
    const done = await db
      .update(sa)
      .set({ sealed: encryptToken(keys, plaintext, context) })
      // Unless someone saved new values meanwhile.
      .where(and(eq(sa.id, row.id), eq(sa.sealed, row.sealed)))
      .returning({ id: sa.id });
    changed += done.length;
  }
  return changed;
}
