import { messages } from "@/lib/messages";

/**
 * The service worker (Phase 102, ADR-0103). It keeps only the app shell: the program files under /_next/static, which
 * are the same for everyone and never change under one address. A page, an API answer, a photo or a PDF is never
 * kept, so nothing about a person stays on a shared phone after signing out. Without a connection a page shows a
 * plain notice.
 */
const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function offlinePage(): string {
  const m = messages.installApp;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(m.offlineTitle)}</title><body style="font-family:system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-content:center;padding:1.5rem;text-align:center"><h1 style="font-size:1.25rem">${escape(m.offlineTitle)}</h1><p>${escape(m.offlineText)}</p><p><a href="" style="display:inline-block;padding:.75rem 1rem">${escape(m.offlineRetry)}</a></p></body></html>`;
}

export function serviceWorkerSource(): string {
  return `const SHELL = "app-shell-v1";
const MOST = 200;
const OFFLINE = ${JSON.stringify(offlinePage())};
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== SHELL) await caches.delete(name);
    await self.clients.claim();
  })());
});
async function keep(request, answer) {
  const cache = await caches.open(SHELL);
  await cache.put(request, answer);
  const kept = await cache.keys();
  for (const old of kept.slice(0, Math.max(0, kept.length - MOST))) await cache.delete(old);
}
async function shell(event) {
  const hit = await (await caches.open(SHELL)).match(event.request, { ignoreVary: true });
  if (hit) return hit;
  const answer = await fetch(event.request);
  if (answer.status === 200 && answer.type === "basic" && /immutable/.test(answer.headers.get("cache-control") || ""))
    event.waitUntil(keep(event.request, answer.clone()).catch(() => {}));
  return answer;
}
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate")
    event.respondWith(fetch(request).catch(() => new Response(OFFLINE, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } })));
  else if (url.pathname.startsWith("/_next/static/")) event.respondWith(shell(event));
});
`;
}
