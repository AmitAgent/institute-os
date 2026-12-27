/* eslint-disable @typescript-eslint/no-require-imports */
/** The demo's private file store: keeps uploads in a folder and answers the few S3 calls the app makes. This Mac only. */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(process.argv[2]);
const port = Number(process.argv[3]);
fs.mkdirSync(root, { recursive: true });
http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const file = path.join(
      root,
      encodeURIComponent(decodeURIComponent(url.pathname)),
    );
    if (req.method === "PUT") {
      const out = fs.createWriteStream(file);
      req.pipe(out);
      out.on("finish", () => res.writeHead(200).end());
      return;
    }
    if (!fs.existsSync(file)) return void res.writeHead(404).end();
    if (req.method === "DELETE") {
      fs.unlinkSync(file);
      return void res.writeHead(204).end();
    }
    const headers = {
      "content-length": fs.statSync(file).size,
      "content-type":
        url.searchParams.get("response-content-type") ??
        "application/octet-stream",
    };
    const name = url.searchParams.get("response-content-disposition");
    if (name) headers["content-disposition"] = name;
    res.writeHead(200, headers);
    if (req.method === "HEAD") return void res.end();
    fs.createReadStream(file).pipe(res);
  })
  .listen(port, "127.0.0.1", () => console.log(`demo files on ${port}`));
