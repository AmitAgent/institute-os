import { sql } from "drizzle-orm";
import { boolean, check, pgTable, text, unique } from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { tenantIdColumn } from "./tenancy";

export const SERVICE_KINDS = ["whatsapp", "ai", "payments"] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

/**
 * An institute's own paid accounts (Phase 79, ADR-0091): WhatsApp (Meta), AI (xAI) and fee payments (Razorpay). One
 * row per service. `sealed` holds every value, encrypted with INSTITUTE_SECRETS_KEY and bound to this institute and
 * service, so it opens nowhere else. `hint` is safe to show ("…4321", "test mode"). No row, or switched off, means the
 * service is off: there is never another account to fall back to.
 */
export const instituteServiceAccounts = pgTable(
  "institute_service_accounts",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    service: text("service").$type<ServiceKind>().notNull(),
    enabled: boolean("enabled").notNull().default(true),
    sealed: text("sealed").notNull(),
    hint: text("hint").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("institute_service_accounts_service_key").on(t.tenantId, t.service),
    check(
      "institute_service_accounts_valid",
      sql`${t.service} IN ('whatsapp', 'ai', 'payments')
        AND ${t.sealed} ~ '^v1[.][0-9a-f]{8}[.]'
        AND char_length(${t.hint}) BETWEEN 1 AND 100`,
    ),
  ],
);
