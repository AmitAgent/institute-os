// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

const across = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/across", () => ({ acrossAllInstitutes: () => across }));

import { GET } from "@/app/api/health/route";

afterEach(() => across.mockReset());

describe("GET /api/health", () => {
  it("answers a visitor without looking up, or naming, any institute", async () => {
    const response = await GET(new Request("http://x/api/health"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
    expect(across).not.toHaveBeenCalled();
  });

  it("passes a request with a secret on to the full check", async () => {
    across.mockResolvedValue(new Response(null, { status: 401 }));
    const response = await GET(
      new Request("http://x/api/health", {
        headers: { authorization: "Bearer wrong" },
      }),
    );
    expect(response.status).toBe(401);
  });
});
