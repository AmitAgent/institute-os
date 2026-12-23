import { describe, expect, it } from "vitest";
import { loadCards } from "@/components/attendance/student-card";

/** Phase 68: whatever the cards route does, the register carries on. */
describe("loading the attendance card", () => {
  const respond = (status: number, body?: unknown) =>
    (async () =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
      })) as unknown as typeof fetch;

  it("off, failed, broken and slow answers never throw", async () => {
    expect(await loadCards("/x", respond(204))).toEqual({ status: "off" });
    expect(await loadCards("/x", respond(500))).toEqual({ status: "failed" });
    expect(await loadCards("/x", respond(404))).toEqual({ status: "failed" });
    expect(await loadCards("/x", respond(200, { nope: true }))).toEqual({
      status: "failed",
    });
    const thrown = (async () => {
      throw new TypeError("network down");
    }) as unknown as typeof fetch;
    expect(await loadCards("/x", thrown)).toEqual({ status: "failed" });
    const hanging = ((_: string, init: RequestInit) =>
      new Promise((_, reject) =>
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        ),
      )) as unknown as typeof fetch;
    expect(await loadCards("/x", hanging, 20)).toEqual({ status: "failed" });
  });

  it("a good answer is used as it is", async () => {
    const data = {
      mode: "compact",
      lastLesson: null,
      homework: null,
      students: [],
    };
    expect(await loadCards("/x", respond(200, data))).toEqual({
      status: "ready",
      data,
    });
  });
});
