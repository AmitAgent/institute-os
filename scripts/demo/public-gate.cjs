/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * The only door from the public link to the demo (this Mac, port 3101). Passes pages on to the app; keeps provider,
 * cron, webhook and test addresses closed; and serves a stored file only through a link the app gave out in the last
 * five minutes. The file store itself is never public.
 */
const http = require("node:http");
const OPEN_API = /^\/api\/(auth\/|session$|health$)/;
const files = new Map();
function closed(raw) {
  let path;
  try {
    path = decodeURIComponent(raw.split("?")[0])
      .toLowerCase()
      .replace(/[\\/]+/g, "/");
  } catch {
    return true;
  }
  if (path.includes("/../") || path.includes("%")) return true;
  if (/^\/(super|dev)(\/|$)/.test(path)) return true;
  return /^\/api(\/|$)/.test(path) && !OPEN_API.test(path);
}
const send = (res, status, text) =>
  res.writeHead(status, { "content-type": "text/plain" }).end(text);
http
  .createServer((req, res) => {
    const isFile = req.url.startsWith("/demo-files/");
    if (isFile) {
      if (
        !["GET", "HEAD"].includes(req.method) ||
        !((files.get(req.url) ?? 0) > Date.now())
      )
        return send(res, 404, "Not found");
    } else if (closed(req.url)) return send(res, 404, "Not found");
    const headers = { ...req.headers };
    for (const h of Object.keys(headers))
      if (/^(x-forwarded|forwarded$|x-real-ip$|x-middleware|cf-)/.test(h))
        delete headers[h];
    headers["x-forwarded-for"] = req.headers["cf-connecting-ip"] ?? "127.0.0.1";
    headers["x-forwarded-proto"] = "https";
    const up = http.request(
      {
        host: "127.0.0.1",
        port: isFile ? 3199 : 3100,
        method: req.method,
        path: req.url,
        headers,
      },
      (r) => {
        const out = { ...r.headers, "x-robots-tag": "noindex, nofollow" };
        const store = "http://127.0.0.1:3199/";
        if (out.location?.startsWith(store)) {
          const link = "/" + out.location.slice(store.length);
          const now = Date.now();
          for (const [k, until] of files) if (until < now) files.delete(k);
          files.set(link, now + 300_000);
          out.location = link;
          out["cache-control"] = "no-store";
        }
        // Next.js names its own local address when it sends a signed-out visitor to the sign-in page.
        if (out.location)
          out.location =
            out.location.replace(
              /^https?:\/\/(localhost|127\.0\.0\.1):3100(?=\/|$)/,
              "",
            ) || "/";
        res.writeHead(r.statusCode, out);
        r.pipe(res);
      },
    );
    up.on("error", () =>
      res.headersSent
        ? res.destroy()
        : send(res, 502, "The demo is not running."),
    );
    res.on("close", () => up.destroy());
    req.pipe(up);
  })
  .listen(3101, "127.0.0.1", () => console.log("gate on 3101"));
