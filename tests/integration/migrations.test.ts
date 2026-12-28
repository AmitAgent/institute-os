import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "@/lib/db";
import {
  createDrizzleTenantRepository,
  createTenantService,
} from "@/modules/tenancy";

/**
 * Builds a brand-new database from migrations, seeds it, and checks the Phase 03 acceptance criteria.
 * Needs DATABASE_URL pointing at a PostgreSQL server where the user may CREATE DATABASE
 * (the database named in the URL is only used to connect; a throwaway database is created and dropped).
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_test_${process.pid}_${Date.now()}`;
const testUrl = (() => {
  const url = new URL(adminUrl);
  url.pathname = `/${testDbName}`;
  return url.toString();
})();

function runScript(script: string, extraEnv: Record<string, string> = {}) {
  return execFileSync("npx", ["tsx", script], {
    env: {
      ...process.env,
      DATABASE_URL: testUrl,
      APP_ENV: "test",
      NODE_ENV: "test",
      ...extraEnv,
    },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function withTestDb<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: testUrl });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${testDbName}"`);
  await admin.end();
});

afterAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("clean database rebuild", () => {
  it("applies all migrations to an empty database, and re-running is a no-op", async () => {
    runScript("scripts/migrate.ts");
    runScript("scripts/migrate.ts");
    await withTestDb(async (client) => {
      const tables = await client.query(
        "select table_name from information_schema.tables where table_schema = 'public' order by 1",
      );
      expect(tables.rows.map((r) => r.table_name)).toEqual([
        "absence_alerts",
        "academic_years",
        "accounts",
        "activity_assignments",
        "activity_choice_sets",
        "activity_templates",
        "admission_applications",
        "admission_documents",
        "admission_enquiries",
        "admission_number_counters",
        "age_band_question_types",
        "age_bands",
        "ai_budgets",
        "ai_usage_logs",
        "app_meta",
        "approval_policies",
        "approval_requests",
        "assessment_evidence",
        "assistant_budgets",
        "assistant_context",
        "assistant_question_requests",
        "assistant_recent_questions",
        "assistant_settings",
        "assistant_usage",
        "attempt_feedback",
        "attendance_corrections",
        "attendance_records",
        "attendance_sessions",
        "audit_logs",
        "authorised_pickups",
        "branch_permissions",
        "branch_programs",
        "branches",
        "carryon_autopilot_runs",
        "carryon_autopilot_settings",
        "carryon_autopilot_stages",
        "carryon_branding_profiles",
        "carryon_channel_settings",
        "carryon_chat_messages",
        "carryon_chat_sessions",
        "carryon_content_projects",
        "carryon_learning_drafts",
        "carryon_live_broadcasts",
        "carryon_metadata_drafts",
        "carryon_promo_settings",
        "carryon_promo_shorts",
        "carryon_promo_versions",
        "carryon_recordings",
        "carryon_render_jobs",
        "carryon_reply_drafts",
        "carryon_short_candidates",
        "carryon_thumbnails",
        "carryon_transcripts",
        "carryon_uploads",
        "carryon_workspaces",
        "certificates",
        "class_cover_notices",
        "class_subjects",
        "class_test_share_messages",
        "class_test_shares",
        "classrooms",
        "coaching_batch_slots",
        "coaching_batches",
        "coaching_course_subjects",
        "coaching_courses",
        "concept_prerequisites",
        "concepts",
        "creative_tasks",
        "document_serials",
        "early_warning_flags",
        "early_warning_settings",
        "education_ai_budgets",
        "education_ai_usage",
        "enquiry_activities",
        "enquiry_followups",
        "enrollment_batch_assignments",
        "enrollment_history",
        "enrollment_placements",
        "erased_institutes",
        "examination_subjects",
        "examinations",
        "expense_categories",
        "expenses",
        "family_request_messages",
        "family_requests",
        "fee_accounts",
        "fee_adjustments",
        "fee_billing_runs",
        "fee_billing_settings",
        "fee_concession_types",
        "fee_concessions",
        "fee_heads",
        "fee_invoice_cancellations",
        "fee_invoice_counters",
        "fee_invoice_items",
        "fee_invoices",
        "fee_refunds",
        "fee_structures",
        "finance_approvals",
        "gateway_events",
        "gateway_refunds",
        "grade_scale_bands",
        "grade_scales",
        "group_age_bands",
        "growth_dimensions",
        "growth_rubrics",
        "growth_snapshot_entries",
        "growth_snapshot_versions",
        "growth_snapshots",
        "guardian_notification_preferences",
        "guardians",
        "home_tips",
        "impact_evaluation_changes",
        "impact_evaluations",
        "impact_feedback_forms",
        "impact_feedback_responses",
        "impact_measurements",
        "impact_reports",
        "improvement_plan_items",
        "insight_settings",
        "institute_databases",
        "institute_departures",
        "institute_feature_flags",
        "institute_logos",
        "institute_presets",
        "institute_profiles",
        "institute_service_accounts",
        "institute_signin_photos",
        "intervention_records",
        "intervention_students",
        "intervention_versions",
        "inventory_items",
        "inventory_movements",
        "learning_activities",
        "learning_items",
        "learning_objectives",
        "learning_recommendations",
        "leave_requests",
        "leave_types",
        "ledger_accounts",
        "ledger_entries",
        "ledger_transactions",
        "lesson_concept_references",
        "lesson_concepts",
        "lesson_progress",
        "lesson_record_versions",
        "lesson_records",
        "maintenance_contacts",
        "maintenance_orders",
        "maintenance_recharges",
        "maintenance_reminders",
        "mark_corrections",
        "mark_sheets",
        "marks",
        "message_templates",
        "misconception_summaries",
        "notice_audiences",
        "notices",
        "notification_deliveries",
        "notification_event_channels",
        "notification_jobs",
        "notification_opt_outs",
        "notification_settings",
        "onboarding_confirmations",
        "ops_heartbeats",
        "parent_communication_records",
        "parent_update_opt_outs",
        "parent_update_settings",
        "parent_updates",
        "partners",
        "payment_allocation_reversals",
        "payment_allocations",
        "payment_intents",
        "payment_reversals",
        "payments",
        "permission_grants",
        "permissions",
        "pickup_records",
        "practice_settings",
        "programs",
        "promo_fee_highlights",
        "promo_openings",
        "promo_photo_students",
        "promo_photos",
        "promo_toppers",
        "provider_accounts",
        "provider_audit_logs",
        "provider_costs",
        "provider_helper_links",
        "provider_helper_payments",
        "provider_helpers",
        "provider_institute_jobs",
        "provider_institutes",
        "provider_rate_limits",
        "provider_sessions",
        "provider_support_requests",
        "provider_two_factors",
        "provider_users",
        "provider_verifications",
        "ptm_bookings",
        "ptm_days",
        "ptm_sittings",
        "public_announcements",
        "rate_limit_counters",
        "rate_limits",
        "rating_suggestions",
        "receipt_counters",
        "receipt_lines",
        "receipts",
        "repair_request_events",
        "repair_requests",
        "report_card_remarks",
        "report_card_templates",
        "report_cards",
        "resource_assignments",
        "resource_references",
        "result_distribution_batches",
        "result_notification_deliveries",
        "result_notify_rules",
        "result_publication_students",
        "result_publications",
        "result_settings",
        "retention_checks",
        "role_permissions",
        "roles",
        "salaries",
        "salary_advance_recoveries",
        "salary_advances",
        "salary_settings",
        "salary_setup_items",
        "salary_setups",
        "school_classes",
        "school_sections",
        "security_alerts",
        "sessions",
        "shared_resources",
        "sign_in_events",
        "staff",
        "staff_assignments",
        "staff_attendance",
        "stored_files",
        "student_activity_record_versions",
        "student_activity_records",
        "student_attempts",
        "student_enrollments",
        "student_guardians",
        "student_id_cards",
        "student_interests",
        "student_reflections",
        "students",
        "subjects",
        "support_path_steps",
        "support_paths",
        "support_requests",
        "support_suggestions",
        "syllabus_units",
        "task_attachments",
        "tasks",
        "teacher_assignments",
        "teacher_observations",
        "tenant_branding",
        "tenant_memberships",
        "tenant_settings",
        "tenants",
        "timetable_sessions",
        "timetable_slots",
        "two_factors",
        "user_role_assignments",
        "users",
        "verifications",
        "visitor_entries",
        "visitor_settings",
        "website_photos",
        "weekly_learning_notes",
        "youtube_channels",
        "youtube_credentials",
      ]);
      const applied = await client.query(
        "select count(*)::int as n from drizzle.__drizzle_migrations",
      );
      expect(applied.rows[0].n).toBe(112);
      const version = await client.query(
        "select value from app_meta where key = 'schema.conventions_version'",
      );
      expect(version.rows[0].value).toBe("1");
    });
  });

  it("seeds reproducibly: seeding twice creates no duplicates and does not touch updated_at", async () => {
    runScript("scripts/seed.ts");
    const first = await withTestDb(
      async (c) =>
        (
          await c.query(
            "select key, value, updated_at from app_meta order by key",
          )
        ).rows,
    );
    runScript("scripts/seed.ts");
    const second = await withTestDb(
      async (c) =>
        (
          await c.query(
            "select key, value, updated_at from app_meta order by key",
          )
        ).rows,
    );
    expect(second).toEqual(first);
    // Seeding also gives the pilot institute its role templates, once (Phase 06).
    const roles = await withTestDb(
      async (c) =>
        (await c.query("select count(*)::int as n from roles")).rows[0].n,
    );
    expect(roles).toBe(8);
    expect(first.map((r) => r.key)).toEqual([
      "schema.access_version",
      "schema.admission_enquiries_version",
      "schema.conventions_version",
      "schema.enrollment_version",
      "schema.identity_version",
      "schema.organisation_version",
      "schema.public_site_version",
      "schema.school_academics_version",
      "schema.students_version",
      "schema.tenancy_version",
      "seed.data_classification",
      "seed.dataset",
    ]);
  });

  it("refuses to seed when the production flag is set, and writes nothing", async () => {
    await withTestDb((c) =>
      c.query("delete from app_meta where key like 'seed.%'"),
    );
    expect(() =>
      runScript("scripts/seed.ts", { APP_ENV: "production" }),
    ).toThrow(/production/);
    expect(() =>
      runScript("scripts/seed.ts", { NODE_ENV: "production" }),
    ).toThrow(/production/);
    const rows = await withTestDb(
      async (c) =>
        (await c.query("select key from app_meta where key like 'seed.%'"))
          .rows,
    );
    expect(rows).toEqual([]);
  });

  it("refuses to reset when the production flag is set", () => {
    expect(() =>
      runScript("scripts/db-reset.ts", { APP_ENV: "production" }),
    ).toThrow(/production/);
  });
});

describe("tenancy foundation", () => {
  const seedTenantTimes = (c: Client) =>
    c.query(
      `select t.slug, t.created_at, t.updated_at, b.updated_at as b_updated, s.updated_at as s_updated
         from tenants t
         join tenant_branding b on b.tenant_id = t.id
         join tenant_settings s on s.tenant_id = t.id`,
    );

  it("seeds the pilot tenant once, with settings and branding, and re-seeding changes nothing", async () => {
    runScript("scripts/seed.ts");
    const first = await withTestDb(
      async (c) => (await seedTenantTimes(c)).rows,
    );
    runScript("scripts/seed.ts");
    const second = await withTestDb(
      async (c) => (await seedTenantTimes(c)).rows,
    );
    expect(first).toHaveLength(1);
    expect(second).toEqual(first);
    expect(first[0].slug).toBe("amit-coaching-hansi");
    // No-op upserts must not touch updated_at.
    expect(first[0].updated_at).toEqual(first[0].created_at);
  });

  it("loads the seeded tenant through the real repository and service", async () => {
    const { db, pool } = createDb(testUrl, { max: 1 });
    try {
      const service = createTenantService(createDrizzleTenantRepository(db), {
        appEnv: "local",
        defaultTenantSlug: "amit-coaching-hansi",
      });
      const result = await service.getByHost("localhost:3000");
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.config.name).toBe("Amit Coaching Institute Hansi");
      expect(result.config.branding.logoPath).toBe(
        "/tenants/amit-coaching-hansi/logo.png",
      );
      expect(result.config.settings.timezone).toBe("Asia/Kolkata");
      expect(result.config.domain).toBeNull();
    } finally {
      await pool.end();
    }
  });

  it("a second tenant resolves by domain with its own branding, and unknown hosts get nothing", async () => {
    await withTestDb(async (c) => {
      const { rows } = await c.query(
        `insert into tenants (slug, name, primary_domain) values ('test-institute-b', 'Test Institute B', 'institute-b.example') returning id`,
      );
      await c.query(`insert into tenant_settings (tenant_id) values ($1)`, [
        rows[0].id,
      ]);
      await c.query(
        `insert into tenant_branding (tenant_id, brand_name, primary_color, accent_color, logo_path)
         values ($1, 'B Brand', '#aa0000', '#00aa00', '/tenants/b/logo.png')`,
        [rows[0].id],
      );
    });
    const { db, pool } = createDb(testUrl, { max: 1 });
    try {
      const service = createTenantService(createDrizzleTenantRepository(db), {
        appEnv: "production",
      });
      const b = await service.getByHost("www.Institute-B.example:443");
      if (!b.ok) throw new Error("expected tenant B");
      expect(b.config.name).toBe("Test Institute B");
      expect(b.config.branding.primaryColor).toBe("#aa0000");
      expect(b.config.branding.brandName).toBe("B Brand");
      // The seeded pilot tenant has no domain, so production cannot reach it by accident.
      expect(await service.getByHost("localhost:3000")).toEqual({
        ok: false,
        reason: "not_found",
      });
      expect(await service.getByHost("nobody.example")).toEqual({
        ok: false,
        reason: "not_found",
      });
    } finally {
      await pool.end();
    }
  });

  it("reports a tenant without settings or branding as misconfigured and a suspended one as inactive", async () => {
    await withTestDb(async (c) => {
      await c.query(
        `insert into tenants (slug, name, primary_domain) values ('bare-tenant', 'Bare', 'bare.example')`,
      );
      await c.query(
        `insert into tenants (slug, name, primary_domain, status) values ('paused-tenant', 'Paused', 'paused.example', 'suspended')`,
      );
      const { rows } = await c.query(
        `select id from tenants where slug = 'paused-tenant'`,
      );
      await c.query(`insert into tenant_settings (tenant_id) values ($1)`, [
        rows[0].id,
      ]);
      await c.query(`insert into tenant_branding (tenant_id) values ($1)`, [
        rows[0].id,
      ]);
    });
    const { db, pool } = createDb(testUrl, { max: 1 });
    try {
      const service = createTenantService(createDrizzleTenantRepository(db), {
        appEnv: "production",
      });
      expect(await service.getByHost("bare.example")).toEqual({
        ok: false,
        reason: "misconfigured",
      });
      expect(await service.getByHost("paused.example")).toEqual({
        ok: false,
        reason: "inactive",
      });
    } finally {
      await pool.end();
    }
  });

  it("loads a tenant whose optional fields are all empty (no brand name, no contact details)", async () => {
    await withTestDb(async (c) => {
      const { rows } = await c.query(
        `insert into tenants (slug, name, primary_domain) values ('plain-tenant', 'Plain Institute', 'plain.example') returning id`,
      );
      await c.query(`insert into tenant_settings (tenant_id) values ($1)`, [
        rows[0].id,
      ]);
      await c.query(`insert into tenant_branding (tenant_id) values ($1)`, [
        rows[0].id,
      ]);
    });
    const { db, pool } = createDb(testUrl, { max: 1 });
    try {
      const service = createTenantService(createDrizzleTenantRepository(db), {
        appEnv: "production",
      });
      const result = await service.getByHost("plain.example");
      if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
      expect(result.config.branding.brandName).toBeNull();
      expect(result.config.branding.primaryColor).toBe("#1e3a8a");
      expect(result.config.settings.contactPhone).toBeNull();
      // The internal join key must not leak into the config.
      expect(result.config.branding).not.toHaveProperty("id");
      expect(result.config.settings).not.toHaveProperty("id");
    } finally {
      await pool.end();
    }
  });

  const rejects = (sql: string, params: unknown[], constraint: RegExp) =>
    withTestDb(async (c) => {
      await expect(c.query(sql, params)).rejects.toThrow(constraint);
    });

  it("enforces unique slug and unique domain", async () => {
    await rejects(
      `insert into tenants (slug, name) values ('amit-coaching-hansi', 'Dup')`,
      [],
      /tenants_slug_key/,
    );
    await rejects(
      `insert into tenants (slug, name, primary_domain) values ('dup-domain', 'Dup', 'institute-b.example')`,
      [],
      /tenants_primary_domain_key/,
    );
  });

  it("rejects malformed slugs, domains, status, colours and logo paths", async () => {
    const t = (slug: string, domain: string | null, status = "active") =>
      rejects(
        `insert into tenants (slug, name, primary_domain, status) values ($1, 'X', $2, $3)`,
        [slug, domain, status],
        /violates check constraint/,
      );
    await t("Bad Slug", null);
    await t("-bad", null);
    await t("ok-slug", "WWW.Upper.example");
    await t("ok-slug", "www.example.in");
    await t("ok-slug", "no-tld");
    await t("ok-slug", "evil.com/path");
    await t("ok-slug", null, "deleted");

    const { id } = await withTestDb(
      async (c) =>
        (await c.query(`select id from tenants where slug = 'bare-tenant'`))
          .rows[0],
    );
    const b = (col: string, value: string) =>
      rejects(
        `insert into tenant_branding (tenant_id, ${col}) values ($1, $2)`,
        [id, value],
        /violates check constraint/,
      );
    await b("primary_color", "red");
    await b("accent_color", "#12345");
    await b("primary_color", "#ggg000");
    await b("logo_path", "https://evil.example/logo.png");
    await b("logo_path", "//evil.example/logo.png");
    await b("logo_path", "/tenants/../../etc/passwd");
    await b("logo_path", "logo.png");
  });

  it("allows one settings row and one branding row per tenant", async () => {
    const { id } = await withTestDb(
      async (c) =>
        (
          await c.query(
            `select id from tenants where slug = 'amit-coaching-hansi'`,
          )
        ).rows[0],
    );
    await rejects(
      `insert into tenant_settings (tenant_id) values ($1)`,
      [id],
      /tenant_settings_tenant_id_key/,
    );
    await rejects(
      `insert into tenant_branding (tenant_id) values ($1)`,
      [id],
      /tenant_branding_tenant_id_key/,
    );
  });

  it("rejects rows that point at a tenant that does not exist", async () => {
    const ghost = "00000000-0000-4000-8000-000000000000";
    await rejects(
      `insert into tenant_settings (tenant_id) values ($1)`,
      [ghost],
      /foreign key/,
    );
    await rejects(
      `insert into tenant_branding (tenant_id) values ($1)`,
      [ghost],
      /foreign key/,
    );
  });

  it("establishes the UNIQUE (tenant_id, id) pattern later tables will reference", async () => {
    await withTestDb(async (c) => {
      const { rows } = await c.query(
        `select conrelid::regclass::text as tbl, pg_get_constraintdef(oid) as def
           from pg_constraint
          where contype = 'u' and conname in ('tenant_settings_tenant_id_id_key', 'tenant_branding_tenant_id_id_key')
          order by 1`,
      );
      expect(rows).toEqual([
        { tbl: "tenant_branding", def: "UNIQUE (tenant_id, id)" },
        { tbl: "tenant_settings", def: "UNIQUE (tenant_id, id)" },
      ]);
    });
  });

  it("keeps updated_at honest on all three tables", async () => {
    await withTestDb(async (c) => {
      for (const table of ["tenants", "tenant_settings", "tenant_branding"]) {
        await c.query(
          `update ${table} set created_at = now() - interval '1 day', updated_at = now() - interval '1 day'`,
        );
      }
      await c.query(
        `update tenants set name = name || ' ' where slug = 'bare-tenant'`,
      );
      await c.query(`update tenant_settings set timezone = timezone`);
      await c.query(`update tenant_branding set tagline = 'x'`);
      for (const table of ["tenants", "tenant_settings", "tenant_branding"]) {
        const { rows } = await c.query(
          `select bool_or(updated_at > created_at + interval '12 hours') as bumped from ${table}`,
        );
        expect(rows[0].bumped, table).toBe(true);
      }
    });
  });
});

describe("conventions", () => {
  it("set_updated_at trigger bumps updated_at even for raw SQL updates", async () => {
    await withTestDb(async (c) => {
      await c.query(
        "insert into app_meta (key, value) values ('test.trigger', 'a')",
      );
      await c.query(
        "update app_meta set created_at = now() - interval '1 day', updated_at = now() - interval '1 day' where key = 'test.trigger'",
      );
      // The trigger overrides an explicit updated_at on UPDATE; check a plain value update too.
      await c.query(
        "update app_meta set value = 'b' where key = 'test.trigger'",
      );
      const { rows } = await c.query(
        "select updated_at > created_at + interval '12 hours' as bumped from app_meta where key = 'test.trigger'",
      );
      expect(rows[0].bumped).toBe(true);
    });
  });

  it("the documented down paths remove everything, newest migration first", async () => {
    const down12 = readFileSync(
      "drizzle/down/0012_coaching_integrity_subject_links.down.sql",
      "utf8",
    );
    const down11 = readFileSync(
      "drizzle/down/0011_coaching_courses_batches.down.sql",
      "utf8",
    );
    const down44 = readFileSync(
      "drizzle/down/0044_youtube_channels.down.sql",
      "utf8",
    );
    const down43 = readFileSync(
      "drizzle/down/0043_ai_usage_logs.down.sql",
      "utf8",
    );
    const down42 = readFileSync(
      "drizzle/down/0042_carryon_workspaces.down.sql",
      "utf8",
    );
    const down41 = readFileSync("drizzle/down/0041_approvals.down.sql", "utf8");
    const down40 = readFileSync(
      "drizzle/down/0040_permission_grants.down.sql",
      "utf8",
    );
    const down39 = readFileSync("drizzle/down/0039_tasks.down.sql", "utf8");
    const down38 = readFileSync(
      "drizzle/down/0038_notification_settings.down.sql",
      "utf8",
    );
    const down37 = readFileSync(
      "drizzle/down/0037_deliveries.down.sql",
      "utf8",
    );
    const down36 = readFileSync(
      "drizzle/down/0036_notification_jobs.down.sql",
      "utf8",
    );
    const down35 = readFileSync(
      "drizzle/down/0035_syllabus_progress.down.sql",
      "utf8",
    );
    const down34 = readFileSync("drizzle/down/0034_timetable.down.sql", "utf8");
    const down33 = readFileSync(
      "drizzle/down/0033_learning_items.down.sql",
      "utf8",
    );
    const down32 = readFileSync(
      "drizzle/down/0032_stored_files.down.sql",
      "utf8",
    );
    const down31 = readFileSync(
      "drizzle/down/0031_mark_states.down.sql",
      "utf8",
    );
    const down30 = readFileSync("drizzle/down/0030_marks.down.sql", "utf8");
    const down29 = readFileSync(
      "drizzle/down/0029_examinations.down.sql",
      "utf8",
    );
    const down28 = readFileSync(
      "drizzle/down/0028_notification_preferences.down.sql",
      "utf8",
    );
    const down27 = readFileSync("drizzle/down/0027_notices.down.sql", "utf8");
    const down26 = readFileSync(
      "drizzle/down/0026_attendance.down.sql",
      "utf8",
    );
    const down25 = readFileSync(
      "drizzle/down/0025_enrollment_guardian_visibility.down.sql",
      "utf8",
    );
    const down24 = readFileSync(
      "drizzle/down/0024_guardian_portal_access.down.sql",
      "utf8",
    );
    const down23 = readFileSync("drizzle/down/0023_receipts.down.sql", "utf8");
    const down22 = readFileSync(
      "drizzle/down/0022_payment_reversals.down.sql",
      "utf8",
    );
    const down21 = readFileSync(
      "drizzle/down/0021_payment_allocations.down.sql",
      "utf8",
    );
    const down20 = readFileSync("drizzle/down/0020_payments.down.sql", "utf8");
    const down19 = readFileSync(
      "drizzle/down/0019_fee_invoice_cancellations.down.sql",
      "utf8",
    );
    const down18 = readFileSync(
      "drizzle/down/0018_fee_invoices.down.sql",
      "utf8",
    );
    const down17 = readFileSync(
      "drizzle/down/0017_fee_accounts.down.sql",
      "utf8",
    );
    const down16 = readFileSync(
      "drizzle/down/0016_fee_configuration.down.sql",
      "utf8",
    );
    const down15 = readFileSync(
      "drizzle/down/0015_teacher_assignments.down.sql",
      "utf8",
    );
    const down14 = readFileSync(
      "drizzle/down/0014_staff_records.down.sql",
      "utf8",
    );
    const down13 = readFileSync(
      "drizzle/down/0013_enrollment_batch_assignments.down.sql",
      "utf8",
    );
    const down10 = readFileSync(
      "drizzle/down/0010_enrollment_placements.down.sql",
      "utf8",
    );
    const down9 = readFileSync(
      "drizzle/down/0009_school_academic_structure.down.sql",
      "utf8",
    );
    const down8 = readFileSync(
      "drizzle/down/0008_admissions_enrollment.down.sql",
      "utf8",
    );
    const down7 = readFileSync(
      "drizzle/down/0007_students_guardians.down.sql",
      "utf8",
    );
    const down6 = readFileSync(
      "drizzle/down/0006_admission_enquiries.down.sql",
      "utf8",
    );
    const down5 = readFileSync(
      "drizzle/down/0005_public_site.down.sql",
      "utf8",
    );
    const down4 = readFileSync(
      "drizzle/down/0004_branches_programs.down.sql",
      "utf8",
    );
    const down3 = readFileSync(
      "drizzle/down/0003_memberships_permissions.down.sql",
      "utf8",
    );
    const down2 = readFileSync(
      "drizzle/down/0002_authentication.down.sql",
      "utf8",
    );
    const down1 = readFileSync(
      "drizzle/down/0001_tenant_foundation.down.sql",
      "utf8",
    );
    const down0 = readFileSync(
      "drizzle/down/0000_baseline_conventions.down.sql",
      "utf8",
    );
    // CarryON phases 31 onwards and later phases, newest first.
    const newerDowns = [
      "0045_carryon_content",
      "0046_carryon_uploads",
      "0047_carryon_thumbnails",
      "0048_carryon_live_broadcasts",
      "0049_carryon_live_chat",
      "0050_carryon_learning",
      "0051_carryon_shorts",
      "0052_carryon_autopilot",
      "0053_carryon_chat_auto_reply",
      "0054_absence_alerts",
      "0055_result_publications",
      "0056_report_cards",
      "0057_refunds_adjustments_expenses",
      "0058_concessions",
      "0059_staff_leave",
      "0060_family_desk",
      "0061_student_portal",
      "0062_assistant",
      "0063_online_payments",
      "0064_class_cover_notices",
      "0065_parent_teacher_meetings",
      "0066_assistant_everywhere",
      "0067_maintenance_charges",
      "0068_go_live_gate",
      "0069_lesson_records",
      "0070_curriculum",
      "0071_learning_activities",
      "0072_maintenance_recharges",
      "0073_student_practice",
      "0074_understanding_evidence",
      "0075_interventions_parent_notes",
      "0076_impact_pilot",
      "0077_repeatability_growth",
      "0078_student_activity_history",
      "0079_growth_profile",
      "0080_support_paths",
      "0081_student_experience",
      "0082_parent_updates",
      "0083_early_warning",
      "0084_certificates",
      "0085_inventory_repairs",
      "0086_visitors_pickups",
      "0087_two_factor",
      "0088_security_alerts",
      "0089_institute_departures",
      "0090_maintenance_online",
      "0091_row_level_security",
      "0092_institute_databases",
      "0093_class_subjects",
      "0094_service_accounts",
      "0095_super_admin",
      "0096_institute_logos",
      "0097_website_templates",
      "0098_provider_business",
      "0099_add_institute_and_reports",
      "0100_class_test_shares",
      "0101_partnership_ledger",
      "0102_promo_shorts",
      "0103_role_assistants",
      "0104_ui_themes",
      "0105_pay_overdue",
      "0106_student_import",
      "0107_fee_automation",
      "0108_fee_run_accounts",
      "0109_staff_types",
      "0110_salary_setup",
      "0111_salary_run",
    ]
      .reverse()
      .map((name) => readFileSync(`drizzle/down/${name}.down.sql`, "utf8"));
    await withTestDb(async (c) => {
      for (const down of newerDowns) await c.query(down);
      await c.query(down44);
      await c.query(down43);
      await c.query(down42);
      const carryonTables = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND (table_name LIKE 'carryon%' OR table_name = 'ai_budgets')",
      );
      expect(carryonTables.rows).toHaveLength(0);
      await c.query(down41);
      await c.query(down40);
      await c.query(down39);
      await c.query(down38);
      await c.query(down37);
      await c.query(down36);
      await c.query(down35);
      await c.query(down34);
      await c.query(down33);
      await c.query(down32);
      await c.query(down31);
      await c.query(down30);
      await c.query(down29);
      await c.query(down28);
      const preferenceTables = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'guardian_notification_preferences'",
      );
      expect(preferenceTables.rows).toHaveLength(0);
      await c.query(down27);
      const noticeTables = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'notice%'",
      );
      expect(noticeTables.rows).toHaveLength(0);
      await c.query(down26);
      const attendanceTables = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'attendance_%'",
      );
      expect(attendanceTables.rows).toHaveLength(0);
      await c.query(down25);
      const visibility = await c.query(
        "SELECT 1 FROM information_schema.columns WHERE table_name = 'student_enrollments' AND column_name = 'visible_to_guardians'",
      );
      expect(visibility.rows).toHaveLength(0);
      await c.query(down24);
      const portalColumn = await c.query(
        "SELECT 1 FROM information_schema.columns WHERE table_name = 'guardians' AND column_name = 'membership_id'",
      );
      expect(portalColumn.rows).toHaveLength(0);
      await c.query(down23);
      const receiptTables = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'receipt%'",
      );
      expect(receiptTables.rows).toHaveLength(0);
      await c.query(down22);
      const reversalTables = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('payment_reversals', 'payment_allocation_reversals')",
      );
      expect(reversalTables.rows).toHaveLength(0);
      await c.query(down21);
      const allocationParts = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'payment_allocations' UNION ALL SELECT 1 FROM pg_proc WHERE proname IN ('payment_allocation_is_live', 'payment_is_reversed', 'fee_invoice_cancellations_unallocated')",
      );
      expect(allocationParts.rows).toHaveLength(0);
      await c.query(down20);
      const paymentTables = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'payments'",
      );
      expect(paymentTables.rows).toHaveLength(0);
      await c.query(down19);
      const cancellationParts = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'fee_invoice_cancellations' UNION ALL SELECT 1 FROM information_schema.columns WHERE table_name = 'fee_invoices' AND column_name = 'revision'",
      );
      expect(cancellationParts.rows).toHaveLength(0);
      await c.query(down18);
      const invoiceTables = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'fee_invoice%'",
      );
      expect(invoiceTables.rows).toHaveLength(0);
      await c.query(down17);
      const accounts = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'fee_accounts'",
      );
      expect(accounts.rows).toHaveLength(0);
      await c.query(down16);
      const feeTables = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('fee_heads', 'fee_structures')",
      );
      expect(feeTables.rows).toHaveLength(0);
      await c.query(down15);
      const assignmentTables = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('staff_assignments', 'teacher_assignments')",
      );
      expect(assignmentTables.rows).toHaveLength(0);
      const sectionKey = await c.query(
        "SELECT 1 FROM pg_constraint WHERE conname = 'school_sections_tenant_id_pair_branch_key'",
      );
      expect(sectionKey.rows).toHaveLength(0);
      await c.query(down14);
      const staffTables = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'staff'",
      );
      expect(staffTables.rows).toHaveLength(0);
      await c.query(down13);
      const batchAssignmentTables = await c.query(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'enrollment_batch_assignments'",
      );
      expect(batchAssignmentTables.rows).toHaveLength(0);
      const batchAssignmentKeys = await c.query(
        "SELECT conname FROM pg_constraint WHERE conname IN ('coaching_batches_tenant_id_id_course_key', 'coaching_courses_tenant_id_id_pair_branch_key')",
      );
      expect(batchAssignmentKeys.rows).toHaveLength(0);
      await c.query(down12);
      const coachingLinks = await c.query(
        "select 1 from information_schema.tables where table_name = 'coaching_course_subjects'",
      );
      expect(coachingLinks.rows).toHaveLength(0);
      const coachingTrigger = await c.query(
        "select 1 from pg_proc where proname = 'coaching_courses_require_coaching_model'",
      );
      expect(coachingTrigger.rows).toHaveLength(0);

      await c.query(down11);
      await c.query(down10);
      const placementTables = await c.query(
        "select 1 from information_schema.tables where table_name = 'enrollment_placements'",
      );
      expect(placementTables.rows).toHaveLength(0);
      const placementFunctions = await c.query(
        "select 1 from pg_proc where proname like 'enrollment_placements_%'",
      );
      expect(placementFunctions.rows).toHaveLength(0);
      const placementKey = await c.query(
        "select 1 from pg_constraint where conname = 'student_enrollments_tenant_id_pair_branch_key'",
      );
      expect(placementKey.rows).toHaveLength(0);
      const academicsMarkerV1 = await c.query(
        "select value from app_meta where key = 'schema.school_academics_version'",
      );
      expect(academicsMarkerV1.rows[0].value).toBe("1");

      await c.query(down9);
      const academicsTables = await c.query(
        "select 1 from information_schema.tables where table_name in ('academic_years', 'school_classes', 'school_sections', 'subjects')",
      );
      expect(academicsTables.rows).toHaveLength(0);
      const academicsMarker = await c.query(
        "select count(*)::int as n from app_meta where key = 'schema.school_academics_version'",
      );
      expect(academicsMarker.rows[0].n).toBe(0);
      const academicsFunctions = await c.query(
        "select 1 from pg_proc where proname in ('school_classes_require_school_program', 'school_classes_identity_is_fixed', 'school_sections_identity_is_fixed', 'subjects_identity_is_fixed', 'academic_years_identity_is_fixed')",
      );
      expect(academicsFunctions.rows).toHaveLength(0);

      await c.query(down8);
      const enrollmentTables = await c.query(
        "select 1 from information_schema.tables where table_name in ('admission_applications', 'admission_documents', 'student_enrollments', 'enrollment_history', 'admission_number_counters')",
      );
      expect(enrollmentTables.rows).toHaveLength(0);
      const enrollmentColumns = await c.query(
        "select 1 from information_schema.columns where column_name in ('admission_number', 'admission_approval_required')",
      );
      expect(enrollmentColumns.rows).toHaveLength(0);
      const enrollmentMarker = await c.query(
        "select count(*)::int as n from app_meta where key = 'schema.enrollment_version'",
      );
      expect(enrollmentMarker.rows[0].n).toBe(0);
      const enrollmentFunctions = await c.query(
        "select 1 from pg_proc where proname in ('enrollment_history_reject_change', 'student_enrollments_identity_is_fixed', 'admission_applications_identity_is_fixed', 'students_admission_number_is_fixed')",
      );
      expect(enrollmentFunctions.rows).toHaveLength(0);

      await c.query(down7);
      const studentTables = await c.query(
        "select 1 from information_schema.tables where table_name in ('students', 'guardians', 'student_guardians')",
      );
      expect(studentTables.rows).toHaveLength(0);
      const studentMarker = await c.query(
        "select count(*)::int as n from app_meta where key = 'schema.students_version'",
      );
      expect(studentMarker.rows[0].n).toBe(0);
      const studentFunction = await c.query(
        "select 1 from pg_proc where proname = 'student_guardians_identity_is_fixed'",
      );
      expect(studentFunction.rows).toHaveLength(0);

      await c.query(down6);
      const enquiryTables = await c.query(
        "select 1 from information_schema.tables where table_name in ('admission_enquiries', 'rate_limit_counters')",
      );
      expect(enquiryTables.rows).toHaveLength(0);
      const enquiryMarker = await c.query(
        "select count(*)::int as n from app_meta where key = 'schema.admission_enquiries_version'",
      );
      expect(enquiryMarker.rows[0].n).toBe(0);
      const enquiryFunction = await c.query(
        "select 1 from pg_proc where proname = 'admission_enquiries_only_status_changes'",
      );
      expect(enquiryFunction.rows).toHaveLength(0);

      await c.query(down5);
      const publicColumns = await c.query(
        "select 1 from information_schema.columns where column_name in ('public_listed', 'public_summary', 'public_about', 'public_intro', 'public_contact_approved')",
      );
      expect(publicColumns.rows).toHaveLength(0);
      const publicMarker = await c.query(
        "select count(*)::int as n from app_meta where key = 'schema.public_site_version'",
      );
      expect(publicMarker.rows[0].n).toBe(0);

      await c.query(down4);
      const afterOrganisation = await c.query(
        "select table_name from information_schema.tables where table_schema = 'public' order by 1",
      );
      expect(afterOrganisation.rows.map((r) => r.table_name)).not.toEqual(
        expect.arrayContaining(["branches", "programs", "branch_programs"]),
      );
      const scopeColumn = await c.query(
        "select 1 from information_schema.columns where table_name = 'tenant_memberships' and column_name = 'branch_scope'",
      );
      expect(scopeColumn.rows).toHaveLength(0);
      const organisationMarker = await c.query(
        "select count(*)::int as n from app_meta where key = 'schema.organisation_version'",
      );
      expect(organisationMarker.rows[0].n).toBe(0);

      await c.query(down3);
      const afterAccess = await c.query(
        "select table_name from information_schema.tables where table_schema = 'public' order by 1",
      );
      expect(afterAccess.rows.map((r) => r.table_name)).toEqual([
        "accounts",
        "app_meta",
        "rate_limits",
        "sessions",
        "tenant_branding",
        "tenant_settings",
        "tenants",
        "users",
        "verifications",
      ]);
      const accessMarker = await c.query(
        "select count(*)::int as n from app_meta where key = 'schema.access_version'",
      );
      expect(accessMarker.rows[0].n).toBe(0);

      await c.query(down2);
      const afterIdentity = await c.query(
        "select table_name from information_schema.tables where table_schema = 'public' order by 1",
      );
      expect(afterIdentity.rows.map((r) => r.table_name)).toEqual([
        "app_meta",
        "tenant_branding",
        "tenant_settings",
        "tenants",
      ]);
      const identityMarker = await c.query(
        "select count(*)::int as n from app_meta where key = 'schema.identity_version'",
      );
      expect(identityMarker.rows[0].n).toBe(0);

      await c.query(down1);
      const afterTenancy = await c.query(
        "select table_name from information_schema.tables where table_schema = 'public' order by 1",
      );
      expect(afterTenancy.rows.map((r) => r.table_name)).toEqual(["app_meta"]);
      const marker = await c.query(
        "select count(*)::int as n from app_meta where key = 'schema.tenancy_version'",
      );
      expect(marker.rows[0].n).toBe(0);

      await c.query(down0);
      const objects = await c.query(
        `select
           (select count(*)::int from information_schema.tables where table_schema = 'public') as tables,
           (select count(*)::int from pg_proc where proname = 'set_updated_at') as functions`,
      );
      expect(objects.rows[0]).toEqual({ tables: 0, functions: 0 });
    });
  });
});
