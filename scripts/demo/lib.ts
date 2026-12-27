import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { PoolClient } from "pg";
import { createDb, type Database } from "@/lib/db";
import { resolveAccess } from "@/modules/identity-access/access";
import type { AccessContext } from "@/modules/identity-access/policy";
import { DEMO_SLUG, DEMO_URL } from "./env";

const clock = (
  globalThis as unknown as {
    __demoClock: { shift: number; realNow: () => number };
  }
).__demoClock;
if (!clock) throw new Error("Run with: node --require scripts/demo/clock.cjs");

export const handle = createDb(DEMO_URL, { max: 16 });
export const db: Database = handle.db;
export const q = async <T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
) => (await handle.pool.query(text, params)).rows as T[];

const clients = new Set<PoolClient>();
const setShift = (c: PoolClient) =>
  c
    .query("select set_config('demo.shift', $1, false)", [
      `${clock.shift} milliseconds`,
    ])
    .catch(() => {}); // An idle connection may be closing; new ones are set when they open.
handle.pool.on("connect", (c) => {
  clients.add(c);
  void setShift(c);
});
handle.pool.on("remove", (c) => void clients.delete(c));

/** Moves both clocks (this process and its own database connections) to a moment in India. */
export async function at(day: string, time = "10:00") {
  clock.shift = Date.parse(`${day}T${time}:00+05:30`) - clock.realNow();
  await Promise.all([...clients].map(setShift));
}

let seed = 20260401;
/** Repeatable random numbers, so every rebuild gives the same institute. */
export function rnd() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const reseed = (n: number) => void (seed = n);
export const pick = <T>(list: readonly T[]): T =>
  list[Math.floor(rnd() * list.length)]!;
export const chance = (p: number) => rnd() < p;
export const between = (a: number, b: number) =>
  a + Math.floor(rnd() * (b - a + 1));
export const key = () => randomUUID();

export async function eachLimit<T>(
  items: T[],
  limit: number,
  run: (item: T, index: number) => Promise<void>,
) {
  let next = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < items.length) {
        const i = next++;
        await run(items[i]!, i);
      }
    }),
  );
}

export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);
export const weekday = (day: string) =>
  new Date(`${day}T00:00:00Z`).getUTCDay() || 7;

/** Gazetted and local holidays of the demo session, and the summer break. */
export const HOLIDAYS: Record<string, string> = {
  "2026-04-03": "Good Friday",
  "2026-04-14": "Dr Ambedkar Jayanti",
  "2026-05-01": "Buddha Purnima",
  "2026-05-27": "Eid al-Adha",
  "2026-08-15": "Independence Day",
};
export const isSchoolDay = (day: string) =>
  weekday(day) !== 7 &&
  !HOLIDAYS[day] &&
  !(day >= "2026-06-01" && day <= "2026-06-30");
export function schoolDays(from: string, to: string) {
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1))
    if (isSchoolDay(d)) days.push(d);
  return days;
}

export type Klass = {
  name: string;
  order: number;
  classId: string;
  sectionId: string;
  subjects: Record<string, string>;
};
export type Pupil = {
  enrollmentId: string;
  studentId: string;
  name: string;
  klass: string;
  roll: number;
  feeAccountId: string;
  guardianId: string;
};
export type World = Awaited<ReturnType<typeof loadWorld>>;

export async function contextOf(tenantId: string, email: string) {
  const [u] = await q<{ id: string }>("select id from users where email=$1", [
    email,
  ]);
  if (!u) throw new Error(`no user ${email}`);
  const r = await resolveAccess(db, { userId: u.id, tenantId });
  if (!r.ok) throw new Error(`${email}: ${r.reason}`);
  return r.context;
}

/** Everything later steps need, read back from the database. */
export async function loadWorld() {
  const [t] = await q<{ id: string }>("select id from tenants where slug=$1", [
    DEMO_SLUG,
  ]);
  const tenantId = t!.id;
  const as = (email: string) => contextOf(tenantId, `${email}@demo.test`);
  const classes = (
    await q<{ name: string; order: number; class_id: string; id: string }>(
      `select c.name, c.sort_order "order", s.class_id, s.id from school_sections s
       join school_classes c on c.id = s.class_id where s.tenant_id=$1 order by 2`,
      [tenantId],
    )
  ).map((r) => ({
    name: r.name,
    order: r.order,
    classId: r.class_id,
    sectionId: r.id,
    subjects: {} as Record<string, string>,
  }));
  for (const r of await q<{ class_id: string; id: string; name: string }>(
    "select cs.class_id, s.id, s.name from class_subjects cs join subjects s on s.id=cs.subject_id where cs.tenant_id=$1",
    [tenantId],
  ))
    classes.find((c) => c.classId === r.class_id)!.subjects[r.name] = r.id;
  const pupils = await q<Pupil>(
    `select e.id "enrollmentId", st.id "studentId", st.full_name "name", c.name "klass",
       (row_number() over (partition by c.id order by st.full_name))::int "roll", fa.id "feeAccountId",
       (select sg.guardian_id from student_guardians sg where sg.student_id=st.id limit 1) "guardianId"
     from enrollment_placements p
     join student_enrollments e on e.id=p.enrollment_id
     join students st on st.id=e.student_id
     join school_sections s on s.id=p.section_id join school_classes c on c.id=s.class_id
     join fee_accounts fa on fa.enrollment_id=e.id
     where p.tenant_id=$1 order by c.sort_order, st.full_name`,
    [tenantId],
  );
  const teachers = await q<{
    staffId: string;
    name: string;
    email: string;
    userId: string;
  }>(
    `select s.id "staffId", s.full_name "name", split_part(u.email,'@',1) "email", u.id "userId" from staff s
     join tenant_memberships m on m.id=s.membership_id join users u on u.id=m.user_id
     where s.tenant_id=$1 and u.email like 'teacher%' order by length(u.email), u.email`,
    [tenantId],
  );
  const assignments = await q<{
    staffId: string;
    sectionId: string;
    subjectId: string | null;
    subject: string | null;
    kind: string;
  }>(
    `select a.staff_id "staffId", a.section_id "sectionId", a.subject_id "subjectId", s.name "subject", a.kind
     from teacher_assignments a left join subjects s on s.id=a.subject_id
     where a.tenant_id=$1 and a.section_id is not null and a.kind <> 'substitute'`,
    [tenantId],
  );
  const [pair] = await q<{ id: string; branch_id: string }>(
    `select bp.id, bp.branch_id from branch_programs bp join programs p on p.id=bp.program_id
     where bp.tenant_id=$1 and p.code='school'`,
    [tenantId],
  );
  const ctx = {
    owner: await as("owner"),
    principal: await as("principal"),
    accountant: await as("accounts"),
    frontdesk: await as("frontdesk"),
    coordinator: await as("coordinator"),
  };
  const teacherCtx = new Map<string, AccessContext>();
  for (const x of teachers) teacherCtx.set(x.staffId, await as(x.email));
  const klass = (name: string) => classes.find((c) => c.name === name)!;
  return {
    tenantId,
    as,
    ctx,
    classes,
    klass,
    pupils,
    inClass: (name: string) => pupils.filter((p) => p.klass === name),
    teachers,
    teacherCtx,
    /** The context of whoever teaches this subject in this class. */
    teacherOf: (className: string, subject: string) => {
      const a = assignments.find(
        (x) =>
          x.sectionId === klass(className).sectionId && x.subject === subject,
      );
      if (!a) throw new Error(`nobody teaches ${subject} in ${className}`);
      return teacherCtx.get(a.staffId)!;
    },
    classTeacherOf: (className: string) =>
      teacherCtx.get(
        assignments.find(
          (x) =>
            x.sectionId === klass(className).sectionId &&
            x.kind === "class_teacher",
        )!.staffId,
      )!,
    assignments,
    pairId: pair!.id,
    branchId: pair!.branch_id,
  };
}
export { sql };

/** Runs one part; a failure is reported and the rest still runs. Exit code 1 at the end if any part failed. */
export async function part(name: string, run: () => Promise<unknown>) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  const t = performance.now();
  try {
    await run();
    console.log(
      `ok   ${name} (${Math.round((performance.now() - t) / 100) / 10}s)`,
    );
  } catch (e) {
    process.exitCode = 1;
    const err = e as Error & { cause?: Error };
    console.log(
      `FAIL ${name}: ${err.name} ${err.message.slice(0, 500)} ${err.cause?.message ?? ""}\n${(
        err.stack ?? ""
      )
        .split("\n")
        .filter((l) => l.includes("/institute-os/s"))
        .slice(0, 4)
        .join("\n")}`,
    );
  }
}
