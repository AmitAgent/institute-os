import { afterEach, expect, test, vi } from "vitest";
import { middleware } from "@/middleware";

afterEach(() => vi.unstubAllEnvs());

test("dev pages return 404 in production", () => {
  vi.stubEnv("NODE_ENV", "production");
  expect(middleware().status).toBe(404);
});

test("dev pages are allowed outside production", () => {
  vi.stubEnv("NODE_ENV", "development");
  expect(middleware().status).toBe(200);
});
