import { randomBytes } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("server-only", () => ({}));
const live = vi.hoisted(() => ({ env: null as unknown }));
vi.mock("@/lib/env", async (original) => ({
  ...(await original<typeof import("@/lib/env")>()),
  getEnv: () => live.env,
}));

import { setTextProviderForTests } from "@/integrations/ai-providers";
import { parseEnv } from "@/lib/env";
import { assistantReadiness, setAssistantBudget } from "@/modules/assistant";
import {
  saveServiceAccount,
  serviceKeys,
  setServiceAccountEnabled,
} from "@/modules/service-accounts";
import { educationWorld, type EducationWorld } from "./education-setup";

/**
 * Phase 99 (ADR-0060, point 16): the assistant is offered only while the institute has working AI: a real driver on the
 * server, its own account switched on, and a monthly budget above 0. Nothing here reaches a provider.
 */
let w: EducationWorld;
const key = randomBytes(32).toString("base64");
const setEnv = (extra: Record<string, string> = {}) => {
  live.env = parseEnv({
    DATABASE_URL: w.url,
    APP_ENV: "local",
    AI_TEXT_DRIVER: "grok",
    XAI_MODEL: "grok-test",
    XAI_INPUT_USD_PER_MTOK: "1",
    XAI_OUTPUT_USD_PER_MTOK: "1",
    INSTITUTE_SECRETS_KEY: key,
    ...extra,
  });
};
const state = (tenant = w.ids.alpha!) =>
  assistantReadiness(w.handle.db, tenant);

beforeAll(async () => {
  w = await educationWorld("p99");
  setEnv();
}, 180_000);
afterEach(() => {
  setTextProviderForTests(undefined);
  setEnv();
});
afterAll(() => w?.close());

describe("Phase 99: is there an assistant to offer?", () => {
  it("needs an AI account, then a budget; each shows at once", async () => {
    const { owner } = w.ctx;
    expect(await state()).toBe("no_ai");
    // A budget alone is not enough.
    await setAssistantBudget(w.handle.db, owner, "5");
    expect(await state()).toBe("no_ai");
    await saveServiceAccount(w.handle.db, serviceKeys(), w.ids.alpha!, "ai", {
      apiKey: "xai-made-up-key-for-this-test",
    });
    expect(await state()).toBe("ready");
    // Only this institute.
    expect(await state(w.ids.beta!)).toBe("no_ai");

    await setAssistantBudget(w.handle.db, owner, "0");
    expect(await state()).toBe("no_budget");
    await setAssistantBudget(w.handle.db, owner, "5");
    expect(await state()).toBe("ready");
  });

  it("goes when the account is switched off, and comes back when it is on again", async () => {
    await setServiceAccountEnabled(w.handle.db, w.ids.alpha!, "ai", false);
    expect(await state()).toBe("no_ai");
    await setServiceAccountEnabled(w.handle.db, w.ids.alpha!, "ai", true);
    expect(await state()).toBe("ready");
  });

  it("the server's driver off, or the local mock, is not working AI even with an account", async () => {
    for (const AI_TEXT_DRIVER of ["off", "mock"]) {
      setEnv({ AI_TEXT_DRIVER });
      expect(await state()).toBe("no_ai");
      setTextProviderForTests(undefined);
    }
  });
});
