import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";
import { GrokTextProvider } from "@/integrations/ai-providers/grok";
import { MockTextProvider } from "@/integrations/ai-providers/mock";
import {
  costMicroUsd,
  offTextProvider,
  worstCaseMicroUsd,
} from "@/integrations/ai-providers/types";

const url = "postgresql://user:pass@localhost:5432/institute_os";
const pricing = { inputUsdPerMTok: 0.2, outputUsdPerMTok: 0.5 };
const request = {
  system: "Be brief.",
  prompt: "Say hello.",
  maxOutputTokens: 50,
};

function fakeFetch(response: Response | Error) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = async (u: string, init: RequestInit) => {
    calls.push({ url: u, init });
    if (response instanceof Error) throw response;
    return response;
  };
  return { calls, fetcher };
}
const grok = (fetcher: (u: string, i: RequestInit) => Promise<Response>) =>
  new GrokTextProvider(
    {
      apiKey: "xai-test-key-not-real-000000",
      model: "grok-test",
      baseUrl: "https://api.x.ai/v1/",
      pricing,
    },
    fetcher,
  );

describe("cost (29B)", () => {
  it("prices tokens in micro dollars, rounding up", () => {
    expect(costMicroUsd(pricing, 1_000_000, 0)).toBe(200_000);
    expect(costMicroUsd(pricing, 1, 1)).toBe(1);
    expect(costMicroUsd(pricing, 0, 0)).toBe(0);
  });
  it("the worst case is never below a realistic call", () => {
    const worst = worstCaseMicroUsd(pricing, request);
    const realistic = costMicroUsd(
      pricing,
      Math.ceil((request.system.length + request.prompt.length) / 4),
      request.maxOutputTokens,
    );
    expect(worst).toBeGreaterThan(realistic);
  });
});

describe("Grok adapter (29B)", () => {
  it("sends one chat completion with the key in the header and reads the usage", async () => {
    const { calls, fetcher } = fakeFetch(
      Response.json({
        model: "grok-test-0101",
        choices: [{ message: { content: "Hello!" } }],
        usage: { prompt_tokens: 12, completion_tokens: 3 },
      }),
    );
    const result = await grok(fetcher).generate(request);
    expect(result).toEqual({
      ok: true,
      text: "Hello!",
      inputTokens: 12,
      outputTokens: 3,
      model: "grok-test-0101",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.x.ai/v1/chat/completions");
    expect(
      (calls[0]!.init.headers as Record<string, string>).Authorization,
    ).toBe("Bearer xai-test-key-not-real-000000");
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body).toMatchObject({
      model: "grok-test",
      max_tokens: 50,
      stream: false,
      messages: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "Say hello." },
      ],
    });
  });

  it("maps failures to codes and never returns the provider's text", async () => {
    const cases: [Response | Error, string, boolean][] = [
      [new Response("slow down", { status: 429 }), "rate_limited", true],
      [new Response("oops", { status: 503 }), "provider_error", true],
      [
        new Response("secret detail", { status: 401 }),
        "bad_credentials",
        false,
      ],
      [new Response("bad", { status: 400 }), "rejected_400", false],
      [Response.json({ choices: [] }), "bad_response", true],
      [
        Response.json({
          choices: [{ message: { content: "x" } }],
          usage: { prompt_tokens: -1, completion_tokens: 1 },
        }),
        "bad_response",
        true,
      ],
      [new TypeError("fetch failed"), "network", true],
    ];
    for (const [response, code, retryable] of cases) {
      const { fetcher } = fakeFetch(response);
      const result = await grok(fetcher).generate(request);
      expect(result, code).toEqual({ ok: false, code, retryable });
    }
  });
});

describe("mock and off providers", () => {
  it("off never answers", async () => {
    expect(await offTextProvider.generate(request)).toEqual({
      ok: false,
      code: "provider_off",
      retryable: false,
    });
  });
  it("the mock answers, fails and throws on request, and caps output", async () => {
    const mock = new MockTextProvider();
    mock.failNext("rate_limited", true);
    mock.throwNext();
    mock.answerNext("x".repeat(1000));
    expect(await mock.generate(request)).toMatchObject({ ok: false });
    await expect(mock.generate(request)).rejects.toThrow();
    expect(await mock.generate(request)).toMatchObject({
      ok: true,
      outputTokens: 50,
    });
    expect(await mock.generate(request)).toMatchObject({
      ok: true,
      text: "MOCK: Say hello.",
    });
  });
});

describe("AI environment (29B)", () => {
  it("is off by default; grok needs the secrets key, a model and both prices", () => {
    expect(parseEnv({ DATABASE_URL: url }).AI_TEXT_DRIVER).toBe("off");
    expect(() =>
      parseEnv({ DATABASE_URL: url, AI_TEXT_DRIVER: "grok" }),
    ).toThrow(/XAI_MODEL[\s\S]*XAI_INPUT_USD_PER_MTOK/);
    const env = parseEnv({
      DATABASE_URL: url,
      AI_TEXT_DRIVER: "grok",
      INSTITUTE_SECRETS_KEY: Buffer.alloc(32, 7).toString("base64"),
      XAI_MODEL: "grok-test",
      XAI_INPUT_USD_PER_MTOK: "0.20",
      XAI_OUTPUT_USD_PER_MTOK: "0.5",
    });
    expect(env.XAI_INPUT_USD_PER_MTOK).toBe(0.2);
    expect(env.XAI_OUTPUT_USD_PER_MTOK).toBe(0.5);
  });
  it("refuses the mock in staging and production", () => {
    expect(() =>
      parseEnv({
        DATABASE_URL: url,
        APP_ENV: "production",
        AUTH_SECRET: "x".repeat(32),
        AUTH_BASE_URL: "https://example.in",
        STORAGE_DRIVER: "s3",
        S3_ENDPOINT: "https://s3.example.in",
        S3_BUCKET: "bucket",
        S3_ACCESS_KEY_ID: "id",
        S3_SECRET_ACCESS_KEY: "secret",
        AI_TEXT_DRIVER: "mock",
      }),
    ).toThrow(/AI_TEXT_DRIVER/);
  });
});

describe("no content in logs", () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
  it("CarryON and its providers never call console", () => {
    const files = [
      ...walk("src/modules/ai-carryon"),
      ...walk("src/integrations/ai-providers"),
    ];
    for (const f of files)
      expect(readFileSync(f, "utf8"), f).not.toMatch(/console\.\w+\(/);
  });
});
