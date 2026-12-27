import { readdirSync, readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

/**
 * Migration 0102 on a database where the retired CarryON parts were still at work (ADR-0101): everything running is
 * closed, finished work is untouched, and the tables are read-only afterwards.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const name = `institute_os_p92m_${process.pid}_${Date.now()}`;
let c: Client;
const apply = async (file: string) => {
  for (const part of readFileSync(`drizzle/${file}`, "utf8").split(
    "--> statement-breakpoint",
  ))
    if (part.trim()) await c.query(part);
};
const admin = async (text: string) => {
  const a = new Client({ connectionString: adminUrl });
  await a.connect();
  await a.query(text);
  await a.end();
};
const add = async (table: string, values: Record<string, unknown>) => {
  const keys = Object.keys(values);
  const { rows } = await c.query(
    `insert into ${table} (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning id`,
    Object.values(values),
  );
  return rows[0].id as string;
};

beforeAll(async () => {
  await admin(`CREATE DATABASE "${name}"`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  c = new Client({ connectionString: url.toString() });
  await c.connect();
  const files = readdirSync("drizzle")
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort();
  for (const f of files.filter((f) => f < "0102")) await apply(f);
}, 60_000);
afterAll(async () => {
  await c?.end();
  await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
});

it("closes running work and keeps the rest", async () => {
  const user = await add("users", { name: "O", email: "o@example.in" });
  const t = await add("tenants", { slug: "alpha", name: "Alpha" });
  const base = { tenant_id: t };
  const by = { ...base, created_by_user_id: user };
  // Only the rows' own CHECK rules matter here, so their usual order of steps is skipped while they are put in place.
  await c.query("set session_replication_role = replica");
  const ws = await add("carryon_workspaces", { ...by, name: "W" });
  const project = () =>
    add("carryon_content_projects", {
      ...by,
      workspace_id: ws,
      content_type: "long_form",
      topic: "Ohm",
    });
  await add("carryon_autopilot_settings", {
    ...base,
    workspace_id: ws,
    enabled: true,
    acting_user_id: user,
    run_budget_micro_usd: 1,
    month_budget_micro_usd: 1,
    topic_categories: ["physics"],
  });
  await add("carryon_autopilot_runs", {
    ...base,
    workspace_id: ws,
    week: "2026-W52",
    language: "en",
    planned_for: new Date(),
  });
  const upload = (state: string, over = {}) =>
    project().then((project_id) =>
      add("carryon_uploads", {
        ...by,
        project_id,
        metadata_version: 1,
        source: "direct",
        state,
        privacy: "private",
        file_name: "a.mp4",
        size_bytes: 10,
        content_type: "video/mp4",
        ...over,
      }),
    );
  await upload("uploading", { session_encrypted: "v1.00000000.abc" });
  const ready = await upload("ready", { youtube_video_id: "abcdefghijk" });
  const broadcast = await add("carryon_live_broadcasts", {
    ...base,
    project_id: await project(),
    metadata_version: 1,
    scheduled_start_at: new Date(),
    privacy: "private",
    stream_id: "s1",
    confirmed_by_user_id: user,
    state: "creating",
  });
  await add("carryon_chat_sessions", {
    ...base,
    broadcast_id: broadcast,
    live_chat_id: "chat",
    mode: "draft_only",
    lesson_context: "Ohm",
    max_drafts: 5,
    started_by_user_id: user,
  });
  await add("carryon_transcripts", {
    ...by,
    project_id: await project(),
    source: "youtube_captions",
    next_attempt_at: new Date(),
    youtube_video_id: "abcdefghijk",
    state: "waiting",
  });
  const recording = await add("carryon_recordings", {
    ...by,
    project_id: await project(),
    storage_key: `tenants/${t}/recording/a.mp4`,
    file_name: "a.mp4",
    size_bytes: 10,
    content_type: "video/mp4",
    state: "uploading",
  });
  for (const state of ["queued", "claimed"])
    await add("carryon_render_jobs", {
      ...by,
      candidate_id: state === "queued" ? broadcast : recording,
      recording_id: recording,
      captions: "",
      output_key: `tenants/${t}/clip/${state}.mp4`,
      state,
      lease_hash: state === "claimed" ? "0".repeat(64) : null,
      lease_expires_at: state === "claimed" ? new Date() : null,
    });
  await c.query("set session_replication_role = origin");

  await c.query("begin");
  await apply("0102_promo_shorts.sql");
  await c.query("commit");

  const states = async (table: string) =>
    (await c.query(`select state from ${table} order by state`)).rows.map(
      (r) => r.state,
    );
  expect(
    (await c.query("select enabled from carryon_autopilot_settings")).rows,
  ).toEqual([{ enabled: false }]);
  expect(await states("carryon_autopilot_runs")).toEqual(["cancelled"]);
  expect(await states("carryon_chat_sessions")).toEqual(["stopped"]);
  expect(await states("carryon_live_broadcasts")).toEqual(["failed"]);
  expect(await states("carryon_transcripts")).toEqual(["failed"]);
  expect(await states("carryon_recordings")).toEqual(["failed"]);
  expect(await states("carryon_render_jobs")).toEqual([
    "cancelled",
    "cancelled",
  ]);
  expect(await states("carryon_uploads")).toEqual(["cancelled", "ready"]);
  expect(
    (
      await c.query(
        "select youtube_video_id from carryon_uploads where id = $1",
        [ready],
      )
    ).rows[0].youtube_video_id,
  ).toBe("abcdefghijk");
  await expect(
    c.query("update carryon_autopilot_settings set audience = 'x'"),
  ).rejects.toThrow(/retired/);
  await expect(
    c.query("update carryon_content_projects set topic = 'x'"),
  ).rejects.toThrow(/retired/);
});
