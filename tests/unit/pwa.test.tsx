import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InstallApp } from "@/components/shared/install-app";
import { messages } from "@/lib/messages";
import { appIconKey, initials } from "@/modules/pwa/icon";
import { appManifest } from "@/modules/pwa/manifest";
import { offlinePage, serviceWorkerSource } from "@/modules/pwa/service-worker";
import { parseTenantRecord } from "@/modules/tenancy/validators";
import { record } from "./tenancy/fixtures";

const tenant = (branding: Record<string, unknown> = {}) => {
  const parsed = parseTenantRecord(
    record({ branding: { ...record().branding!, ...branding } }),
  );
  if (parsed.kind !== "ok") throw new Error("fixture must be valid");
  return parsed.config;
};

/** Phase 102 (ADR-0103). */
describe("the manifest", () => {
  it("carries the institute's own name, colour and icons, and nothing private", () => {
    const t = tenant({ shortName: "Asha", primaryColor: "#0f2347" });
    const manifest = appManifest(t);
    expect(manifest).toMatchObject({
      name: t.name,
      short_name: "Asha",
      theme_color: "#0f2347",
      start_url: "/sign-in",
      scope: "/",
      display: "standalone",
    });
    expect(manifest.icons!.map((i) => `${i.sizes} ${i.purpose}`)).toEqual([
      "192x192 any",
      "512x512 any",
      "192x192 maskable",
      "512x512 maskable",
    ]);
    expect(Object.keys(manifest).sort()).toEqual(
      "background_color description display icons id lang name scope short_name start_url theme_color".split(
        " ",
      ),
    );
  });

  it("a new logo, colour or name gives the icons a new address", () => {
    const base = {
      logoPath: "/a.png",
      primaryColor: "#0f2347",
      shortName: "A",
    };
    const keys = [
      base,
      { ...base, logoPath: "/b.png" },
      { ...base, primaryColor: "#112233" },
      { ...base, shortName: "B" },
    ].map((b) => appIconKey(tenant(b)));
    expect(new Set(keys).size).toBe(4);
    expect(appIconKey(tenant(base))).toBe(keys[0]);
  });

  it("uses only plain letters on an icon without a logo", () => {
    expect(initials(tenant({ shortName: "Asha Public School" }))).toBe("AP");
    expect(initials(tenant({ shortName: "आशा स्कूल" }))).toBe("");
  });
});

type Handler = (event: unknown) => void;
/** Runs the real worker with a pretend browser around it. */
function worker(fetchAnswer: (url: string) => Response | Error) {
  const handlers: Record<string, Handler> = {};
  const stored = new Map<string, Response>();
  const names = new Set(["old-cache", "app-shell-v1"]);
  const asked: string[] = [];
  const cache = {
    match: async (r: { url: string }) => stored.get(r.url)?.clone(),
    put: async (r: { url: string }, a: Response) => void stored.set(r.url, a),
    keys: async () => [...stored.keys()].map((url) => ({ url })),
    delete: async (r: { url: string }) => stored.delete(r.url),
  };
  runInNewContext(serviceWorkerSource(), {
    self: {
      addEventListener: (name: string, run: Handler) => (handlers[name] = run),
      location: { origin: "https://a.test" },
      skipWaiting: () => {},
      clients: { claim: async () => {} },
    },
    caches: {
      open: async () => cache,
      keys: async () => [...names],
      delete: async (n: string) => names.delete(n),
    },
    fetch: async (r: { url: string }) => {
      asked.push(r.url);
      const answer = fetchAnswer(r.url);
      if (answer instanceof Error) throw answer;
      Object.defineProperty(answer, "type", { value: "basic" });
      return answer;
    },
    URL,
    Response,
  });
  /** What the worker answers, or null when it leaves the request to the browser. */
  const get = async (path: string, over: Record<string, unknown> = {}) => {
    const later: Promise<unknown>[] = [];
    let answer: Promise<Response> | null = null;
    handlers.fetch!({
      request: {
        url: new URL(path, "https://a.test").href,
        method: "GET",
        mode: "cors",
        ...over,
      },
      respondWith: (a: Promise<Response>) => (answer = a),
      waitUntil: (p: Promise<unknown>) => later.push(p),
    });
    const response = await (answer as Promise<Response> | null);
    await Promise.all(later);
    return response;
  };
  return { handlers, stored, names, asked, get };
}
const file = (cache = "public, max-age=31536000, immutable", status = 200) =>
  new Response("x", { status, headers: { "cache-control": cache } });

describe("the service worker", () => {
  it("keeps program files, and asks for each only once", async () => {
    const w = worker(() => file());
    await w.get("/_next/static/chunks/a.js");
    await w.get("/_next/static/chunks/a.js");
    expect(w.asked).toHaveLength(1);
    expect([...w.stored.keys()]).toEqual([
      "https://a.test/_next/static/chunks/a.js",
    ]);
  });

  it("never keeps a page, an answer, a photo or a PDF", async () => {
    const w = worker(() => file());
    for (const path of [
      "/admin/students?q=asha",
      "/parent",
      "/student?_rsc=1",
      "/api/session",
      "/api/auth/get-session",
      "/admin/fees/payments/1/receipt",
      "/branding/logo/a.png",
      "/_next/image?url=/x.png",
      "/admin/_next/static/a.js",
    ]) {
      expect(await w.get(path)).toBeNull();
      expect((await w.get(path, { mode: "navigate" }))!.status).toBe(200);
    }
    expect(w.stored.size).toBe(0);
  });

  it("leaves forms and other addresses alone, and keeps no error or changing file", async () => {
    const w = worker(() => file());
    expect(
      await w.get("/admin", { method: "POST", mode: "navigate" }),
    ).toBeNull();
    expect(await w.get("https://b.test/_next/static/a.js")).toBeNull();
    const bad = worker((url) =>
      url.endsWith("gone.js") ? file(undefined, 404) : file("no-store"),
    );
    await bad.get("/_next/static/gone.js");
    await bad.get("/_next/static/dev.js");
    expect(bad.stored.size).toBe(0);
  });

  it("without a connection a page is a plain notice, and it is not kept", async () => {
    const w = worker(() => new Error("offline"));
    const answer = await w.get("/parent", { mode: "navigate" });
    expect(answer!.status).toBe(503);
    expect(await answer!.text()).toBe(offlinePage());
    expect(w.stored.size).toBe(0);
  });

  it("removes caches of older versions and keeps at most 200 files", async () => {
    const w = worker(() => file());
    await new Promise<void>((done) =>
      w.handlers.activate!({
        waitUntil: (p: Promise<unknown>) => void p.then(() => done()),
      }),
    );
    expect([...w.names]).toEqual(["app-shell-v1"]);
    for (let i = 0; i < 205; i++) await w.get(`/_next/static/${i}.js`);
    expect(w.stored.size).toBe(200);
    expect(w.stored.has("https://a.test/_next/static/204.js")).toBe(true);
  });
});

describe("Install app", () => {
  afterEach(() => cleanup());
  // jsdom has no showModal.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  const { title, switchTo, guide } = messages.installApp;
  const m = guide.en;
  const stepsOf = (lang: "en" | "hi") => [
    ...guide[lang].androidSteps,
    ...guide[lang].iphoneSteps,
  ];
  const openIt = () =>
    fireEvent.click(screen.getByRole("button", { name: title }));
  const phoneSpeaks = (language: string) =>
    vi.spyOn(navigator, "language", "get").mockReturnValue(language);
  afterEach(() => vi.restoreAllMocks());

  it("shows the steps for Android and iPhone", () => {
    render(<InstallApp language="en" />);
    openIt();
    for (const step of stepsOf("en"))
      expect(screen.getByText(step)).toBeTruthy();
    expect(screen.queryByRole("button", { name: m.installNow })).toBeNull();
  });

  it.each([
    ["the institute", "hi", "en-IN"],
    ["the phone", "en", "hi-IN"],
  ] as const)("is in Hindi when %s is set to Hindi", (_who, institute, own) => {
    phoneSpeaks(own);
    render(<InstallApp language={institute} />);
    openIt();
    for (const step of stepsOf("hi"))
      expect(screen.getByText(step)).toBeTruthy();
    expect(screen.queryByText(m.androidSteps[0]!)).toBeNull();
  });

  it("shows the other language at a tap, and back", () => {
    render(<InstallApp language="en" />);
    openIt();
    fireEvent.click(screen.getByRole("button", { name: switchTo.hi }));
    expect(
      screen.getByText(guide.hi.intro).closest<HTMLElement>("[lang]")!.lang,
    ).toBe("hi");
    fireEvent.click(screen.getByRole("button", { name: switchTo.en }));
    expect(screen.getByText(m.intro)).toBeTruthy();
  });

  it("has every step in both languages", () => {
    expect(stepsOf("hi")).toHaveLength(stepsOf("en").length);
    for (const step of stepsOf("hi")) expect(step).toMatch(/[\u0900-\u097F]/);
  });

  it("offers Chrome's own install button when there is one, once", () => {
    render(<InstallApp language="en" />);
    const prompt = vi.fn(async () => {});
    const event = Object.assign(
      new Event("beforeinstallprompt", { cancelable: true }),
      { prompt },
    );
    act(() => void window.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    openIt();
    fireEvent.click(screen.getByRole("button", { name: m.installNow }));
    expect(prompt).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: m.installNow })).toBeNull();
  });

  it("is in the menu of the staff, parent and student screens only", () => {
    expect(
      readFileSync("src/components/shared/portal-shell.tsx", "utf8"),
    ).toContain("<InstallApp language=");
    expect(
      readFileSync("src/components/shared/app-shell.tsx", "utf8"),
    ).not.toContain("InstallApp");
  });
});
