/* eslint-disable @typescript-eslint/no-require-imports */
/** Turns the page checker's results into a clickable list:  node scripts/demo/make-page-list.cjs results.json out.html */
const fs = require("node:fs");
const all = JSON.parse(fs.readFileSync(process.argv[2]));
const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
const roles = [
  "owner",
  "principal",
  "accountant",
  "frontdesk",
  "coordinator",
  "class teacher",
  "maths teacher",
  "drawing teacher",
  "student",
  "student (small)",
  "parent",
  "parent (small child)",
  "parent of two",
  "public",
];
const note = {
  ok: "Opens",
  ERROR: "CRASHES",
  redirect: "Opens (forwards)",
  "NOT FOUND": "Page not found",
};
let html = `<!doctype html><meta charset="utf-8"><title>Demo pages by role</title><style>body{font:15px system-ui;margin:24px;max-width:1100px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:5px 8px;text-align:left}.bad{background:#fde2e2}.warn{background:#fff4d6}h2{margin-top:36px}nav a{margin-right:12px}</style><h1>Demo pages by role</h1><p>Start the demo first. Sign in at <a href="http://localhost:3100/sign-in">localhost:3100/sign-in</a>, password <b>Demo@12345</b> for every login. Use one private window per role. About 10 sign-ins are allowed every 5 minutes.</p><nav>${roles.map((r) => `<a href="#${r.replace(/\W/g, "")}">${r}</a>`).join("")}</nav>`;
for (const role of roles) {
  const mine = all.filter(
    (r) => r.role === role && note[r.verdict] && r.from !== "other area",
  );
  const rank = (r) => ({ ERROR: 0, ok: 1, redirect: 2 })[r.verdict] ?? 3;
  const rows = [
    ...new Map(
      mine.sort((a, b) => rank(b) - rank(a)).map((r) => [r.pattern, r]),
    ).values(),
  ].sort((a, b) => a.pattern.localeCompare(b.pattern));
  html += `<h2 id="${role.replace(/\W/g, "")}">${role} ${mine[0].user ? `· ${mine[0].user}@demo.test` : "· no login"} (${rows.length} pages)</h2><table><tr><th>Page</th><th>Link</th><th>Tested result</th></tr>`;
  for (const r of rows) {
    const nf = r.verdict === "NOT FOUND";
    const text = nf
      ? r.from === "route list"
        ? "Opens only from another page's button, or not for this role"
        : "BROKEN LINK: shown on the student page, but page not found"
      : note[r.verdict] + (r.pdf ? " (PDF)" : "");
    html += `<tr class="${r.verdict === "ERROR" ? "bad" : nf ? "warn" : ""}"><td>${esc(r.h1 || r.pattern)}</td><td><a target="_blank" href="http://localhost:3100${esc(r.path)}">${esc(r.pattern)}</a></td><td>${text}</td></tr>`;
  }
  html += "</table>";
}
fs.writeFileSync(process.argv[4] ?? process.argv[3], html);
