import { describe, expect, it } from "vitest";
import { classifyPath } from "@/modules/identity-access/routes";

describe("classifyPath", () => {
  it.each([
    ["/admin", "protected-page"],
    ["/admin/", "protected-page"],
    ["/admin/fees", "protected-page"],
    ["//admin//fees", "protected-page"],
    ["/parent", "protected-page"],
    ["/student/results", "protected-page"],
    ["/api/session", "private-api"],
    ["/api", "private-api"],
    ["/api/students/1", "private-api"],
    ["/api/authx", "private-api"], // a look-alike of /api/auth is NOT public
    ["/api/auth", "public-api"],
    ["/api/auth/sign-in/email", "public-api"],
    ["/api/cron/jobs", "public-api"],
    ["/api/webhooks/whatsapp", "public-api"],
    ["/api/super/auth/sign-in/email", "public-api"],
    ["/api/super", "private-api"],
    ["/api/cronx", "private-api"],
    ["/api/worker/claim", "public-api"],
    ["/api/worker/jobs/1/complete", "public-api"],
    ["/api/workers", "private-api"],
    ["/api/storage/mock-upload", "public-api"],
    ["/dev/components", "dev"],
    ["/", "open"],
    ["/sign-in", "open"],
    ["/administrator", "open"],
    ["/admissions", "open"],
  ])("%s -> %s", (path, kind) => {
    expect(classifyPath(path)).toBe(kind);
  });
});
