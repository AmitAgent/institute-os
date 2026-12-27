/** Signs in as each role, opens every page (every route with real ids, and every link found), and writes what came back. */
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import pg from "pg";
const BASE = "http://localhost:3100",
  OUT = process.argv[2];
const db = new pg.Client(
  "postgresql://institute:institute_local@127.0.0.1:5432/institute_os_demo",
);
await db.connect();
const ROLES = [
  ["public", null],
  ["owner", "owner"],
  ["principal", "principal"],
  ["accountant", "accounts"],
  ["frontdesk", "frontdesk"],
  ["coordinator", "coordinator"],
  ["class teacher", "teacher14"],
  ["maths teacher", "teacher9"],
  ["drawing teacher", "teacher15"],
  ["student", "student.class10.001"],
  ["student (small)", "student.class5.001"],
];
const parent = async (k) =>
  (
    await db.query(
      `select split_part(u.email,'@',1) e from enrollment_placements p join student_enrollments e on e.id=p.enrollment_id join student_guardians sg on sg.student_id=e.student_id join guardians g on g.id=sg.guardian_id join tenant_memberships m on m.id=g.membership_id join users u on u.id=m.user_id join school_sections s on s.id=p.section_id join school_classes c on c.id=s.class_id join students st on st.id=e.student_id where c.name=$1 order by st.full_name limit 1`,
      [k],
    )
  ).rows[0].e;
const two = (
  await db.query(
    `select split_part(u.email,'@',1) e from student_guardians sg join guardians g on g.id=sg.guardian_id join tenant_memberships m on m.id=g.membership_id join users u on u.id=m.user_id group by u.email having count(distinct sg.student_id)>=2 order by u.email limit 1`,
  )
).rows[0].e;
ROLES.push(
  ["parent", await parent("Class 10")],
  ["parent (small child)", await parent("Nursery")],
  ["parent of two", two],
);
const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const pat = (u) =>
  u
    .split("?")[0]
    .replace(/section(:|%3A)[^/]+/g, "[group]")
    .replace(/batch(:|%3A)[^/]+/g, "[group]")
    .replace(uuid, "[id]")
    .replace(/\/files?\/[^/]+\.\w+$/, "/[file]");
const routes = execFileSync("git", ["ls-files", "src/app"], {
  encoding: "utf8",
})
  .split("\n")
  .filter((f) => /page\.tsx$/.test(f))
  .map(
    (f) =>
      f
        .replace("src/app", "")
        .replace("/page.tsx", "")
        .replace(/\/\([^)]+\)/g, "") || "/",
  );
const statics = routes.filter(
  (r) => !r.includes("[") && !r.startsWith("/super"),
);
const only = process.argv[3]?.split(",");
async function crawl([role, user]) {
  const jar = new Map();
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  const go = async (path) => {
    const t = performance.now();
    const r = await fetch(BASE + path, {
      redirect: "manual",
      headers: { cookie: cookie() },
      signal: AbortSignal.timeout(30000),
    });
    const type = r.headers.get("content-type") ?? "";
    const buf = Buffer.from(await r.arrayBuffer());
    return {
      status: r.status,
      to: r.headers.get("location"),
      type,
      size: buf.length,
      ms: Math.round(performance.now() - t),
      text: /html|json|text/.test(type) ? buf.toString("utf8") : "",
      head: buf.subarray(0, 4).toString("latin1"),
    };
  };
  if (user) {
    let r;
    for (let n = 0; n < 8; n++) {
      r = await fetch(BASE + "/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE },
        body: JSON.stringify({
          email: `${user}@demo.test`,
          password: "Demo@12345",
        }),
      });
      if (r.status !== 429) break;
      await new Promise((d) =>
        setTimeout(d, 1000 * (Number(r.headers.get("x-retry-after")) || 10)),
      );
    }
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(";");
      jar.set(kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1));
    }
    if (!r.ok)
      return [
        {
          role,
          user,
          path: "/sign-in",
          status: r.status,
          verdict: "SIGN-IN FAILED",
        },
      ];
  }
  const home = !user
    ? /^\/(?!admin|parent|student|account|super|dev)/
    : role.startsWith("parent")
      ? /^\/(parent|account)/
      : role.startsWith("student")
        ? /^\/(student|account)/
        : /^\/(admin|account)/;
  const queue = statics
      .filter((r) => home.test(r))
      .map((p) => ({ p, from: "route list" })),
    seen = new Set(queue.map((x) => x.p)),
    perPattern = new Map(),
    out = [];
  const other = !user
    ? ["/admin", "/parent", "/student"]
    : ["/admin", "/parent", "/student"].filter((p) => !home.test(p));
  const work = async () => {
    while (queue.length) {
      const { p, from } = queue.shift();
      let r;
      try {
        r = await go(p);
      } catch (e) {
        out.push({
          role,
          user,
          path: p,
          pattern: pat(p),
          from,
          verdict: "NO ANSWER " + e.message,
        });
        continue;
      }
      const main = r.text.split("<script")[0].length > 200 ? r.text : r.text;
      const text = main
        .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&#x27;/g, "'")
        .replace(/\s+/g, " ");
      const h1 = (/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(main)?.[1] ?? "")
        .replace(/<[^>]+>/g, "")
        .trim();
      const verdict =
        r.status >= 500 ||
        /data-dgst|Something went wrong|Application error/.test(
          text + (main.match(/<template data-dgst[^>]*>/)?.[0] ?? ""),
        )
          ? "ERROR"
          : r.status === 404 ||
              /This page could not be found|Page not found/i.test(text)
            ? "NOT FOUND"
            : r.status >= 300 && r.status < 400
              ? /no-access/.test(r.to)
                ? "no access"
                : /sign-in/.test(r.to)
                  ? "sign-in"
                  : "redirect"
              : r.status === 403 || /NEXT_HTTP_ERROR_FALLBACK;403/.test(main)
                ? "no access"
                : r.status >= 400
                  ? "HTTP " + r.status
                  : /switched off|turned off for this institute/i.test(text) &&
                      text.length < 1500
                    ? "feature off"
                    : "ok";
      out.push({
        role,
        user,
        path: p,
        pattern: pat(p),
        from,
        status: r.status,
        to: r.to,
        ms: r.ms,
        size: r.size,
        type: r.type.split(";")[0],
        pdf: r.head === "%PDF",
        h1,
        words: text.split(" ").length,
        verdict,
      });
      if (r.to && !/^http/.test(r.to)) add(r.to, p);
      if (r.type.includes("html"))
        for (const m of main.matchAll(/href="([^"#]+)/g))
          add(m[1].replace(/&amp;/g, "&"), p);
    }
  };
  const one = async (sql) => (await db.query(sql)).rows[0]?.p;
  const extra =
    role === "owner"
      ? [
          "select '/admin/activities/'||id||'/preview' p from learning_activities where status='published' limit 1",
          "select '/admin/exams/'||examination_id||'/distribution/'||id p from result_distribution_batches limit 1",
          "select '/admin/exams/analysis/student/'||enrollment_id p from enrollment_placements limit 1",
          "select '/admin/pickups/'||student_id p from authorised_pickups limit 1",
          "select '/admin/timetable/section:'||id||'/progress' p from school_sections limit 1",
        ]
      : role === "public"
        ? [
            "select '/branches/'||code p from branches limit 1",
            "select '/programs/'||code p from programs limit 1",
          ]
        : [];
  for (const s of extra) {
    const p = await one(s);
    if (p) {
      queue.push({ p, from: "database" });
      seen.add(p);
    }
  }
  const add = (href, from) => {
    if (
      !href.startsWith("/") ||
      !home.test(href) ||
      /^\/(_next|api)/.test(href) ||
      seen.has(href)
    )
      return;
    const k =
      pat(href) +
      (href.includes("?")
        ? "?" + [...new URLSearchParams(href.split("?")[1]).keys()].sort()
        : "");
    const n = perPattern.get(k) ?? 0;
    if (n >= 2) return;
    perPattern.set(k, n + 1);
    seen.add(href);
    queue.push({ p: href, from });
  };
  while (queue.length) await Promise.all([work(), work(), work()]);
  for (const p of other) {
    const r = await go(p);
    out.push({
      role,
      user,
      path: p,
      pattern: p,
      from: "other area",
      status: r.status,
      to: r.to,
      verdict:
        r.status >= 300 && r.status < 400
          ? "kept out"
          : r.status === 200
            ? "OPENED OTHER AREA"
            : "kept out",
    });
  }
  return out;
}
const list = ROLES.filter(([r]) => !only || only.includes(r));
const all = [];
let i = 0;
await Promise.all(
  [0, 1, 2, 3].map(async () => {
    while (i < list.length) all.push(...(await crawl(list[i++])));
  }),
);
fs.writeFileSync(OUT, JSON.stringify(all, null, 1));
const by = {};
for (const r of all) {
  const k = r.role;
  by[k] ??= {};
  by[k][r.verdict] = (by[k][r.verdict] ?? 0) + 1;
}
console.table(by);
const covered = new Set(
  all
    .filter((r) => r.verdict === "ok")
    .map((r) => r.pattern.replace(/\[(id|group|file)\]/g, "[]")),
);
console.log(
  "routes never opened with success:\n" +
    routes
      .filter(
        (r) =>
          !r.startsWith("/super") &&
          !covered.has(r.replace(/\[[^\]]+\]/g, "[]")),
      )
      .join("\n"),
);
await db.end();
