import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";
import { MockEmail } from "@/integrations/email/mock";
import { offEmail } from "@/integrations/email/types";

const url = "postgresql://user:pass@localhost:5432/institute_os";
const prod = {
  DATABASE_URL: url,
  APP_ENV: "production",
  AUTH_SECRET: "x".repeat(32),
  AUTH_BASE_URL: "https://institute.example.in",
  STORAGE_DRIVER: "s3",
  S3_ENDPOINT: "https://s3.example.in",
  S3_BUCKET: "bucket",
  S3_ACCESS_KEY_ID: "id",
  S3_SECRET_ACCESS_KEY: "secret",
};

describe("notification email (26B)", () => {
  it("is off by default and the mock is refused in production", () => {
    expect(parseEnv({ DATABASE_URL: url }).EMAIL_DRIVER).toBe("off");
    expect(() => parseEnv({ ...prod, EMAIL_DRIVER: "mock" })).toThrow(
      /EMAIL_DRIVER/,
    );
    expect(parseEnv(prod).EMAIL_DRIVER).toBe("off");
  });

  it("off sends nothing and says why; the mock records and fails on request", async () => {
    const mail = { to: "a@example.in", subject: "s", text: "t" };
    expect(await offEmail.send(mail)).toEqual({
      ok: false,
      code: "channel_off",
      retryable: false,
    });
    const mock = new MockEmail();
    mock.failNext("provider_error", true);
    expect(await mock.send(mail)).toMatchObject({ ok: false, retryable: true });
    expect(await mock.send(mail)).toMatchObject({ ok: true });
    expect(mock.sent).toHaveLength(1);
  });

  it("the auth Mailer keeps its one method, so the auth tests' mailers still fit", () => {
    const source = readFileSync(
      "src/modules/identity-access/mailer.ts",
      "utf8",
    );
    const body = source.slice(
      source.indexOf("export interface Mailer"),
      source.indexOf("}", source.indexOf("export interface Mailer")),
    );
    expect(body.match(/\(/g)).toHaveLength(1);
    expect(body).toContain("sendPasswordReset");
  });

  it("every receipt and reminder channel has a handler, and the senders never log", () => {
    const handlers = readFileSync("src/jobs/handlers.ts", "utf8");
    for (const key of [
      "receipt.whatsapp",
      "receipt.email",
      "reminder.whatsapp",
      "reminder.email",
    ])
      expect(handlers).toContain(`"${key}"`);
    for (const file of [
      "src/modules/notifications/deliver.ts",
      "src/modules/notifications/receipt-job.ts",
      "src/modules/notifications/reminders.ts",
      "src/modules/notifications/history.ts",
      "src/integrations/email/mock.ts",
    ])
      expect(readFileSync(file, "utf8"), file).not.toMatch(/console\.\w+\(/);
  });
});
