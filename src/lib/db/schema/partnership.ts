import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn } from "../conventions";
import { providerUsers } from "./provider";

/**
 * Partnership Finance (Phases 86 to 90, ADR-0097): the provider's own double-entry ledger, in the control database only.
 * It is not `src/modules/finance`, which is an institute's student fees. Triggers in the migration keep the rules: a
 * transaction and its entries are never changed or deleted, debits equal credits, balances are worked out by the
 * database, and business cash never goes below zero.
 */
const paise = (name: string) => bigint(name, { mode: "number" });

/** Active shares add up to 10,000 (100%). */
export const partners = pgTable(
  "partners",
  {
    id: idColumn(),
    /** The account that signs in for this partner. Empty when the account was removed. */
    providerUserId: uuid("provider_user_id").references(
      () => providerUsers.id,
      { onDelete: "set null" },
    ),
    name: text("name").notNull(),
    shareBps: integer("share_bps").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: createdAtColumn(),
  },
  (t) => [
    uniqueIndex("partners_provider_user_key").on(t.providerUserId),
    check(
      "partners_valid",
      sql`btrim(${t.name}) <> '' AND ${t.shareBps} BETWEEN 1 AND 10000`,
    ),
  ],
);

export const LEDGER_ACCOUNT_TYPES = [
  "asset",
  "liability",
  "equity",
  "income",
  "expense",
] as const;

export const ledgerAccounts = pgTable(
  "ledger_accounts",
  {
    id: idColumn(),
    /** cash, revenue:setup, revenue:maintenance, expense, retained; per partner capital:, drawings:, current:, owed: */
    code: text("code").notNull(),
    type: text("type").$type<(typeof LEDGER_ACCOUNT_TYPES)[number]>().notNull(),
    partnerId: uuid("partner_id").references(() => partners.id),
    /** Changed by the trigger on `ledger_entries` only. Assets and expenses grow by debit, the others by credit. */
    balancePaise: paise("balance_paise").notNull().default(0),
  },
  (t) => [
    uniqueIndex("ledger_accounts_code_key").on(t.code),
    check(
      "ledger_accounts_type_valid",
      sql`${t.type} IN ('asset', 'liability', 'equity', 'income', 'expense')`,
    ),
    check(
      "ledger_accounts_not_below_zero",
      sql`${t.balancePaise} >= 0 OR ${t.type} NOT IN ('asset', 'liability')`,
    ),
  ],
);

export const LEDGER_TYPES = [
  "investment",
  "withdrawal",
  "expense",
  "partner_expense",
  "reimbursement",
  "setup_payment",
  "maintenance_payment",
  "profit_share",
  "distribution",
  "reversal",
] as const;
export type LedgerType = (typeof LEDGER_TYPES)[number];
export const LEDGER_METHODS = [
  "upi",
  "bank",
  "cash",
  "cheque",
  "online",
] as const;
export type LedgerMethod = (typeof LEDGER_METHODS)[number];

export const ledgerTransactions = pgTable(
  "ledger_transactions",
  {
    id: idColumn(),
    /** Shown as TXN-000001. No gaps. */
    number: integer("number").notNull(),
    type: text("type").$type<LedgerType>().notNull(),
    effectiveOn: date("effective_on", { mode: "string" }).notNull(),
    amountPaise: paise("amount_paise").notNull(),
    partnerId: uuid("partner_id").references(() => partners.id),
    instituteSlug: text("institute_slug"),
    purpose: text("purpose").notNull(),
    description: text("description"),
    reference: text("reference"),
    method: text("method").$type<LedgerMethod>(),
    /** What it was posted from, such as a recharge in an institute's database: posted once. */
    sourceType: text("source_type"),
    sourceId: text("source_id"),
    reversesId: uuid("reverses_id").references(
      (): AnyPgColumn => ledgerTransactions.id,
    ),
    /** One per opened form: a second click records nothing. */
    idempotencyKey: text("idempotency_key"),
    /** Null: the server. */
    createdBy: uuid("created_by"),
    createdByName: text("created_by_name").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    uniqueIndex("ledger_transactions_number_key").on(t.number),
    uniqueIndex("ledger_transactions_source_key").on(t.sourceType, t.sourceId),
    uniqueIndex("ledger_transactions_reverses_key").on(t.reversesId),
    uniqueIndex("ledger_transactions_idempotency_key").on(t.idempotencyKey),
    index("ledger_transactions_effective_on_idx").on(t.effectiveOn),
    check(
      "ledger_transactions_valid",
      sql`${t.type} IN ('investment', 'withdrawal', 'expense', 'partner_expense', 'reimbursement', 'setup_payment', 'maintenance_payment', 'profit_share', 'distribution', 'reversal')
        AND ${t.amountPaise} > 0 AND btrim(${t.purpose}) <> ''
        AND (${t.method} IS NULL OR ${t.method} IN ('upi', 'bank', 'cash', 'cheque', 'online'))
        AND (${t.type} = 'reversal') = (${t.reversesId} IS NOT NULL)
        AND (${t.sourceType} IS NULL) = (${t.sourceId} IS NULL)`,
    ),
  ],
);

export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: idColumn(),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => ledgerTransactions.id),
    accountId: uuid("account_id")
      .notNull()
      .references(() => ledgerAccounts.id),
    debitPaise: paise("debit_paise").notNull().default(0),
    creditPaise: paise("credit_paise").notNull().default(0),
    /** Both set by a trigger, whatever is given. */
    balanceBeforePaise: paise("balance_before_paise").notNull().default(0),
    balanceAfterPaise: paise("balance_after_paise").notNull().default(0),
  },
  (t) => [
    uniqueIndex("ledger_entries_once_key").on(t.transactionId, t.accountId),
    index("ledger_entries_account_idx").on(t.accountId),
    check(
      "ledger_entries_one_side",
      sql`${t.debitPaise} >= 0 AND ${t.creditPaise} >= 0 AND (${t.debitPaise} = 0) <> (${t.creditPaise} = 0)`,
    ),
  ],
);

export const PARTNER_APPROVAL_ACTIONS = [
  "reversal",
  "profit_share",
  "distribution",
  "decision",
] as const;
export type PartnerApprovalAction = (typeof PARTNER_APPROVAL_ACTIONS)[number];
export const PARTNER_APPROVAL_STATUSES = [
  "waiting",
  "approved",
  "refused",
  "withdrawn",
] as const;
export type PartnerApprovalStatus = (typeof PARTNER_APPROVAL_STATUSES)[number];
export type PartnerApprovalPayload = {
  /** Reversal: the transaction. */
  transactionId?: string;
  /** Profit share (negative: a loss) and distribution. */
  amountPaise?: number;
  /** Distribution: who is paid, how. */
  partnerId?: string;
  method?: LedgerMethod;
  reference?: string | null;
};

/** What needs both partners. The one who asks can never be the one who agrees. */
export const financeApprovals = pgTable(
  "finance_approvals",
  {
    id: idColumn(),
    action: text("action").$type<PartnerApprovalAction>().notNull(),
    payload: jsonb("payload").$type<PartnerApprovalPayload>().notNull(),
    note: text("note").notNull(),
    status: text("status")
      .$type<PartnerApprovalStatus>()
      .notNull()
      .default("waiting"),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => partners.id),
    decidedBy: uuid("decided_by").references(() => partners.id),
    decidedAt: timestamp("decided_at", { withTimezone: true, precision: 3 }),
    createdAt: createdAtColumn(),
  },
  (t) => [
    check(
      "finance_approvals_valid",
      sql`${t.action} IN ('reversal', 'profit_share', 'distribution', 'decision')
        AND ${t.status} IN ('waiting', 'approved', 'refused', 'withdrawn')
        AND (${t.status} = 'waiting') = (${t.decidedBy} IS NULL)
        AND (${t.decidedBy} IS NULL) = (${t.decidedAt} IS NULL)
        AND btrim(${t.note}) <> ''`,
    ),
    check(
      "finance_approvals_two_partners",
      sql`${t.status} = 'waiting' OR (${t.status} = 'withdrawn') = (${t.decidedBy} = ${t.requestedBy})`,
    ),
  ],
);
