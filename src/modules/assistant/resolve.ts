import { sql, type SQL } from "drizzle-orm";
import type { Database } from "@/lib/db";
import {
  AccessDeniedError,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { PickNeeded, Refusal, type ToolEnv } from "./answer";
import { findGroupsByName } from "./groups";
import type { GroupRef, PickTarget } from "./memory";
import { fill } from "./text";

/**
 * People, groups and exams from what Sir said (Phase 52, ADR-0060; the Phase 48 group matcher extended). Only the
 * person's own branches are searched, and each search needs the permission of the records it reads. Hindi and
 * English spellings match (“राहुल” and “Rahul”); several matches become a pick list, never a guess. `"current"` is the
 * record on Sir's screen and `"previous"` the one asked about before (server memory); without one, Sir is asked again.
 */

// ------------------------------------------------------------------ spelling

const VOWELS: Record<string, string> = {
  अ: "a",
  आ: "aa",
  इ: "i",
  ई: "ii",
  उ: "u",
  ऊ: "uu",
  ए: "e",
  ऐ: "ai",
  ओ: "o",
  औ: "au",
  ऋ: "ri",
  "ा": "aa",
  "ि": "i",
  "ी": "ii",
  "ु": "u",
  "ू": "uu",
  "े": "e",
  "ै": "ai",
  "ो": "o",
  "ौ": "au",
  "ृ": "ri",
  "ॉ": "o",
  ऑ: "o",
};
const CONSONANTS: Record<string, string> = {
  क: "k",
  ख: "kh",
  ग: "g",
  घ: "gh",
  ङ: "n",
  च: "ch",
  छ: "chh",
  ज: "j",
  झ: "jh",
  ञ: "n",
  ट: "t",
  ठ: "th",
  ड: "d",
  ढ: "dh",
  ण: "n",
  त: "t",
  थ: "th",
  द: "d",
  ध: "dh",
  न: "n",
  प: "p",
  फ: "ph",
  ब: "b",
  भ: "bh",
  म: "m",
  य: "y",
  र: "r",
  ल: "l",
  व: "v",
  श: "sh",
  ष: "sh",
  स: "s",
  ह: "h",
  क़: "q",
  ख़: "kh",
  ग़: "g",
  ज़: "z",
  ड़: "r",
  ढ़: "rh",
  फ़: "f",
};
const SIGNS: Record<string, string> = {
  "ं": "n",
  "ँ": "n",
  "ः": "h",
  "्": "",
  "़": "",
};

/** Devanagari in Latin letters, roughly as names are usually spelled (“राहुल” → “raahul”). */
export function romanise(text: string): string {
  let out = "";
  const chars = [...text.normalize("NFC")];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    const next = chars[i + 1];
    if (c in CONSONANTS) {
      out += CONSONANTS[c];
      // The inherent "a", unless a vowel sign or virama follows, or it ends the word.
      const endsWord = next === undefined || /[\s.\-]/.test(next);
      if (
        next !== undefined &&
        !(next in VOWELS) &&
        !(next in SIGNS) &&
        !endsWord
      )
        out += "a";
      else if (next !== undefined && (next === "ं" || next === "ँ")) out += "a";
    } else if (c in VOWELS) out += VOWELS[c];
    else if (c in SIGNS) out += SIGNS[c];
    else out += c;
  }
  return out;
}

/**
 * A spelling-proof key for one word: the first letter, then the consonants, with common Indian spelling variants
 * folded together (sh/s, ph/f, w/v, z/j, aspirated letters, doubled letters).
 */
export function soundKey(word: string): string {
  let w = romanise(word)
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  if (!w) return "";
  w = w
    .replace(/chh|ch/g, "C")
    .replace(/sh/g, "s")
    .replace(/ph/g, "f")
    .replace(/([kgjtdbC])h/g, "$1")
    .replace(/ck/g, "k")
    .replace(/c/g, "k")
    .replace(/C/g, "c")
    .replace(/q/g, "k")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/x/g, "ks");
  const first = w[0]!;
  const rest = w
    .slice(1)
    .replace(/[aeiouy]/g, "")
    .replace(/(?<=[^aeiou])h/g, "");
  return (/[aeiou]/.test(first) ? "a" : first) + rest.replace(/(.)\1+/g, "$1");
}

const wordsOf = (text: string) =>
  text
    .split(/[\s.\-–/()']+/)
    .map(soundKey)
    .filter(Boolean);

/** 0: no match; 1: every word Sir said starts a word of the name; 2: same words as the full name. */
export function nameScore(said: string, name: string): 0 | 1 | 2 {
  const want = wordsOf(said);
  const have = wordsOf(name);
  if (!want.length || !have.length) return 0;
  const used = new Set<number>();
  for (const w of want) {
    const i = have.findIndex(
      (h, j) => !used.has(j) && (h === w || (w.length >= 2 && h.startsWith(w))),
    );
    if (i < 0) return 0;
    used.add(i);
  }
  return want.length === have.length && want.every((w, i) => w === have[i])
    ? 2
    : 1;
}

/**
 * A close-but-not-exact spelling (“Rahool” for “Rahul”, “Sumitt” for “Sumit”): every word Sir said is within one
 * letter (two for long words) of a different word of the name. Used only when nothing matched, as “did you mean”.
 */
export function nearName(said: string, name: string): boolean {
  const plain = (s: string) =>
    romanise(s)
      .toLowerCase()
      .split(/[\s.\-–/()']+/)
      .map((w) => w.replace(/[^a-z]/g, ""))
      .filter(Boolean);
  const want = plain(said);
  const have = plain(name);
  if (!want.length || !have.length) return false;
  const used = new Set<number>();
  for (const w of want) {
    const limit = w.length >= 7 ? 2 : w.length >= 3 ? 1 : 0;
    const i = have.findIndex(
      (h, j) =>
        !used.has(j) &&
        (levenshtein(w, h) <= limit ||
          (limit > 0 && soundKey(w) === soundKey(h))),
    );
    if (i < 0) return false;
    used.add(i);
  }
  return true;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    prev = cur;
  }
  return prev[b.length]!;
}

/** Digits only, the last ten (Indian mobile numbers with or without +91). */
export function phoneKey(text: string): string | null {
  const digits = text.replace(/\D/g, "");
  return digits.length >= 7 ? digits.slice(-10) : null;
}

const looksLikeAdmissionNumber = (text: string) =>
  /\d/.test(text) && /^[A-Za-z0-9/\-]+$/.test(text.trim()) && !phoneKey(text);

// ------------------------------------------------------------------ scope

function branchIn(context: AccessContext, column: SQL): SQL {
  const scope = context.branchScope;
  if (scope.kind === "all") return sql`true`;
  if (scope.branchIds.size === 0) return sql`false`;
  return sql`${column} in (${sql.join(
    [...scope.branchIds].map((id) => sql`${id}::uuid`),
    sql`, `,
  )})`;
}

function visibleStudent(context: AccessContext, studentColumn: SQL): SQL {
  if (context.branchScope.kind === "all") return sql`true`;
  return sql`exists (select 1 from student_enrollments e where e.tenant_id = ${context.tenantId}
    and e.student_id = ${studentColumn} and ${branchIn(context, sql`e.branch_id`)})`;
}

// ------------------------------------------------------------------ choose

function choose<T extends { label: string; score: 1 | 2 }>(
  found: T[],
  said: string,
  env: ToolEnv,
  toPick: (x: T) => PickTarget,
  notFound: string,
  near: () => PickTarget[] = () => [],
): T {
  if (found.length === 0) {
    const close = near();
    if (close.length)
      throw new PickNeeded(
        fill(env.t.didYouMean, { name: said }),
        close.slice(0, 8),
      );
    throw new Refusal(fill(notFound, { name: said }));
  }
  const exact = found.filter((f) => f.score === 2);
  const pool = exact.length ? exact : found;
  if (pool.length === 1) return pool[0]!;
  throw new PickNeeded(
    fill(env.t.pickOne, { name: said }),
    pool.slice(0, 8).map(toPick),
  );
}

const needAgain = (env: ToolEnv, what: keyof ToolEnv["t"]["slotNames"]) =>
  new Refusal(fill(env.t.askAgain, { what: env.t.slotNames[what] }));

/** “Which student?” with a real first name from this institute as the example. */
async function askForStudent(env: ToolEnv): Promise<Refusal> {
  const rows = await env.db.execute<{ full_name: string }>(sql`
    select s.full_name from students s
    where s.tenant_id = ${env.context.tenantId} and ${visibleStudent(env.context, sql`s.id`)}
    order by s.created_at desc limit 1`);
  const example = rows.rows[0]?.full_name?.trim().split(/\s+/)[0];
  return example
    ? new Refusal(fill(env.t.askAgainStudent, { example }))
    : needAgain(env, "student");
}

// ------------------------------------------------------------------ students

export type StudentRef = { id: string; label: string };

async function studentOfScreen(env: ToolEnv): Promise<StudentRef | null> {
  const r = env.screen?.records ?? {};
  let id = r.student ?? null;
  if (!id && (r.enrollment || r.feeAccount)) {
    const rows = await env.db.execute<{ student_id: string }>(
      r.enrollment
        ? sql`select student_id from student_enrollments where tenant_id = ${env.context.tenantId} and id = ${r.enrollment}::uuid`
        : sql`select e.student_id from fee_accounts a join student_enrollments e on e.tenant_id = a.tenant_id and e.id = a.enrollment_id
              where a.tenant_id = ${env.context.tenantId} and a.id = ${r.feeAccount}::uuid`,
    );
    id = rows.rows[0]?.student_id ?? null;
  }
  if (!id) return null;
  const rows = await env.db.execute<{ id: string; full_name: string }>(sql`
    select s.id, s.full_name from students s
    where s.tenant_id = ${env.context.tenantId} and s.id = ${id}::uuid
      and ${visibleStudent(env.context, sql`s.id`)}`);
  const row = rows.rows[0];
  return row ? { id: row.id, label: row.full_name } : null;
}

export async function resolveStudent(
  env: ToolEnv,
  said: string,
): Promise<StudentRef> {
  if (!can(env.context, "students.read")) throw new AccessDeniedError();
  let found: StudentRef | null = null;
  if (said === "current") {
    found = await studentOfScreen(env);
    if (!found) throw needAgain(env, "student");
  } else if (said === "previous") {
    // “उसके पापा का नंबर?”: the student asked about before, else the one on Sir's screen.
    found = env.slots.student ?? (await studentOfScreen(env));
    if (!found) throw await askForStudent(env);
  } else {
    const t = env.context.tenantId;
    const phone = phoneKey(said);
    const rows = await env.db.execute<{
      id: string;
      full_name: string;
      admission_number: string | null;
      groups: string | null;
    }>(sql`
      select s.id, s.full_name, s.admission_number,
        (select string_agg(x.label, ', ' order by x.label) from (
          select c.name || ' ' || sec.name as label from student_enrollments e
          join enrollment_placements p on p.tenant_id = e.tenant_id and p.enrollment_id = e.id and p.ended_at is null
          join school_sections sec on sec.tenant_id = p.tenant_id and sec.id = p.section_id
          join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
          where e.tenant_id = s.tenant_id and e.student_id = s.id and e.status = 'active'
          union all
          select b.name from student_enrollments e
          join enrollment_batch_assignments a on a.tenant_id = e.tenant_id and a.enrollment_id = e.id and a.ended_at is null
          join coaching_batches b on b.tenant_id = a.tenant_id and b.id = a.batch_id
          where e.tenant_id = s.tenant_id and e.student_id = s.id and e.status = 'active'
        ) x) as groups
      from students s
      where s.tenant_id = ${t} and ${visibleStudent(env.context, sql`s.id`)}
        ${
          phone
            ? sql`and exists (select 1 from student_guardians l join guardians g on g.tenant_id = l.tenant_id and g.id = l.guardian_id
                 where l.tenant_id = s.tenant_id and l.student_id = s.id and l.access_status = 'active'
                   and right(regexp_replace(g.phone, '\\D', '', 'g'), 10) = ${phone})`
            : sql``
        }
      order by s.full_name, s.id
      limit 5000`);
    const label = (r: (typeof rows.rows)[number]) =>
      [r.full_name, r.groups, r.admission_number].filter(Boolean).join(" · ");
    let matches: (StudentRef & { score: 1 | 2; name: string })[];
    if (phone)
      matches = rows.rows.map((r) => ({
        id: r.id,
        label: label(r),
        name: r.full_name,
        score: 2 as const,
      }));
    else {
      const byNumber = looksLikeAdmissionNumber(said)
        ? rows.rows.filter(
            (r) =>
              r.admission_number &&
              r.admission_number.toLowerCase().replace(/[^a-z0-9]/g, "") ===
                said.toLowerCase().replace(/[^a-z0-9]/g, ""),
          )
        : [];
      matches = (byNumber.length ? byNumber : rows.rows)
        .map((r) => ({
          id: r.id,
          label: label(r),
          name: r.full_name,
          score: byNumber.length ? 2 : nameScore(said, r.full_name),
        }))
        .filter((r): r is typeof r & { score: 1 | 2 } => r.score > 0);
    }
    const one = choose(
      matches,
      said,
      env,
      (m) => ({ kind: "student", id: m.id, label: m.label }),
      env.t.studentNotFound,
      () =>
        phone
          ? []
          : rows.rows
              .filter((r) => nearName(said, r.full_name))
              .map((r) => ({ kind: "student", id: r.id, label: label(r) })),
    );
    found = { id: one.id, label: one.name };
  }
  env.slots.student = found;
  return found;
}

// ------------------------------------------------------------------ guardians

export type GuardianRef = { id: string; label: string };

export async function resolveGuardian(
  env: ToolEnv,
  said: string,
): Promise<GuardianRef> {
  if (!can(env.context, "guardians.read")) throw new AccessDeniedError();
  if (said === "previous") {
    if (!env.slots.guardian) throw needAgain(env, "guardian");
    return env.slots.guardian;
  }
  const t = env.context.tenantId;
  const scope =
    env.context.branchScope.kind === "all"
      ? sql`true`
      : sql`exists (select 1 from student_guardians l where l.tenant_id = g.tenant_id and l.guardian_id = g.id
          and ${visibleStudent(env.context, sql`l.student_id`)})`;
  if (said === "current") {
    const id = env.screen?.records.guardian;
    if (!id) throw needAgain(env, "guardian");
    const rows = await env.db.execute<{ id: string; full_name: string }>(
      sql`select g.id, g.full_name from guardians g where g.tenant_id = ${t} and g.id = ${id}::uuid and ${scope}`,
    );
    const row = rows.rows[0];
    if (!row) throw needAgain(env, "guardian");
    env.slots.guardian = { id: row.id, label: row.full_name };
    return env.slots.guardian;
  }
  const phone = phoneKey(said);
  const rows = await env.db.execute<{
    id: string;
    full_name: string;
    children: string | null;
  }>(sql`
    select g.id, g.full_name,
      (select string_agg(s.full_name, ', ' order by s.full_name) from student_guardians l
        join students s on s.tenant_id = l.tenant_id and s.id = l.student_id
        where l.tenant_id = g.tenant_id and l.guardian_id = g.id and l.access_status = 'active') as children
    from guardians g
    where g.tenant_id = ${t} and ${scope}
      ${phone ? sql`and right(regexp_replace(g.phone, '\\D', '', 'g'), 10) = ${phone}` : sql``}
    limit 5000`);
  const matches = rows.rows
    .map((r) => ({
      id: r.id,
      name: r.full_name,
      label: [r.full_name, r.children].filter(Boolean).join(" · "),
      score: phone ? (2 as const) : nameScore(said, r.full_name),
    }))
    .filter((r): r is typeof r & { score: 1 | 2 } => r.score > 0);
  const one = choose(
    matches,
    said,
    env,
    (m) => ({ kind: "guardian", id: m.id, label: m.label }),
    env.t.guardianNotFound,
    () =>
      phone
        ? []
        : rows.rows
            .filter((r) => nearName(said, r.full_name))
            .map((r) => ({
              kind: "guardian",
              id: r.id,
              label: [r.full_name, r.children].filter(Boolean).join(" · "),
            })),
  );
  env.slots.guardian = { id: one.id, label: one.name };
  return env.slots.guardian;
}

// ------------------------------------------------------------------ staff

export type StaffRef = { id: string; label: string };

export async function resolveStaff(
  env: ToolEnv,
  said: string,
): Promise<StaffRef> {
  if (!can(env.context, "staff.read")) throw new AccessDeniedError();
  if (said === "previous") {
    if (!env.slots.staff) throw needAgain(env, "staff");
    return env.slots.staff;
  }
  const t = env.context.tenantId;
  const current = said === "current" ? env.screen?.records.staff : null;
  if (said === "current" && !current) throw needAgain(env, "staff");
  const rows = await env.db.execute<{
    id: string;
    full_name: string;
    subject_expertise: string | null;
  }>(sql`
    select st.id, st.full_name, st.subject_expertise from staff st
    where st.tenant_id = ${t} and st.archived_at is null and ${branchIn(env.context, sql`st.home_branch_id`)}
      ${current ? sql`and st.id = ${current}::uuid` : sql``}
    order by st.full_name limit 2000`);
  const matches = rows.rows
    .map((r) => ({
      id: r.id,
      name: r.full_name,
      label: [r.full_name, r.subject_expertise].filter(Boolean).join(" · "),
      score: current ? (2 as const) : nameScore(said, r.full_name),
    }))
    .filter((r): r is typeof r & { score: 1 | 2 } => r.score > 0);
  const one = choose(
    matches,
    said,
    env,
    (m) => ({ kind: "staff", id: m.id, label: m.label }),
    env.t.staffNotFound,
    () =>
      current
        ? []
        : rows.rows
            .filter((r) => nearName(said, r.full_name))
            .map((r) => ({
              kind: "staff",
              id: r.id,
              label: [r.full_name, r.subject_expertise]
                .filter(Boolean)
                .join(" · "),
            })),
  );
  env.slots.staff = { id: one.id, label: one.name };
  return env.slots.staff;
}

// ------------------------------------------------------------------ groups

export async function resolveGroup(
  env: ToolEnv,
  said: string,
): Promise<GroupRef> {
  if (said === "previous" || said === "current") {
    const r = env.screen?.records;
    const group: GroupRef | null =
      said === "previous"
        ? (env.slots.group ?? null)
        : r?.batch
          ? await batchLabel(env, r.batch)
          : r?.section
            ? await sectionLabel(env, r.section)
            : null;
    if (!group) throw needAgain(env, "group");
    env.slots.group = group;
    return group;
  }
  const found = await findGroupsByName(env.db, env.context, said, env.today);
  if (found.length === 0)
    throw new Refusal(fill(env.t.groupNotFound, { name: said }));
  const refs: GroupRef[] = found.map((f) =>
    "sectionId" in f.group && f.group.sectionId
      ? { sectionId: f.group.sectionId, label: f.label }
      : { batchId: (f.group as { batchId: string }).batchId, label: f.label },
  );
  if (refs.length > 1)
    throw new PickNeeded(
      fill(env.t.pickOne, { name: said }),
      refs.slice(0, 8).map((g) => ({ kind: "group", group: g })),
    );
  env.slots.group = refs[0]!;
  return refs[0]!;
}

async function batchLabel(env: ToolEnv, id: string): Promise<GroupRef | null> {
  const rows = await env.db.execute<{ id: string; label: string }>(sql`
    select b.id, co.name || ' – ' || b.name as label from coaching_batches b
    join coaching_courses co on co.tenant_id = b.tenant_id and co.id = b.course_id
    where b.tenant_id = ${env.context.tenantId} and b.id = ${id}::uuid and ${branchIn(env.context, sql`co.branch_id`)}`);
  const row = rows.rows[0];
  return row ? { batchId: row.id, label: row.label } : null;
}

async function sectionLabel(
  env: ToolEnv,
  id: string,
): Promise<GroupRef | null> {
  const rows = await env.db.execute<{ id: string; label: string }>(sql`
    select sec.id, c.name || ' ' || sec.name as label from school_sections sec
    join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
    where sec.tenant_id = ${env.context.tenantId} and sec.id = ${id}::uuid and ${branchIn(env.context, sql`sec.branch_id`)}`);
  const row = rows.rows[0];
  return row ? { sectionId: row.id, label: row.label } : null;
}

// ------------------------------------------------------------------ exams

export type ExamRef = { id: string; label: string };

/** An exam in the person's branches by (part of) its name, newest first; current / previous; or null = the latest. */
export async function resolveExam(
  env: ToolEnv,
  said: string | undefined,
  options: { publishedOnly?: boolean } = {},
): Promise<ExamRef | null> {
  if (!can(env.context, "exams.read")) throw new AccessDeniedError();
  if (said === "previous") {
    if (!env.slots.exam) throw needAgain(env, "exam");
    return env.slots.exam;
  }
  const t = env.context.tenantId;
  const current = said === "current" ? env.screen?.records.exam : null;
  if (said === "current" && !current) throw needAgain(env, "exam");
  const name = said && !current ? said : null;
  const pattern = name ? `%${name.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const rows = await env.db.execute<{
    id: string;
    name: string;
    on: string | null;
  }>(sql`
    select e.id, e.name, coalesce(e.starts_on::text, '') as on from examinations e
    where e.tenant_id = ${t} and e.archived_at is null and ${branchIn(env.context, sql`e.branch_id`)}
      ${current ? sql`and e.id = ${current}::uuid` : sql``}
      ${pattern ? sql`and e.name ilike ${pattern}` : sql``}
      ${
        options.publishedOnly
          ? sql`and exists (select 1 from result_publications p where p.tenant_id = e.tenant_id and p.examination_id = e.id and p.status in ('published', 'corrected'))`
          : sql``
      }
    order by e.starts_on desc nulls last, e.created_at desc
    limit 50`);
  let list = rows.rows;
  if (!list.length && name) {
    // Hindi or a different spelling of the name.
    const all = await env.db.execute<{
      id: string;
      name: string;
      on: string | null;
    }>(sql`
      select e.id, e.name, coalesce(e.starts_on::text, '') as on from examinations e
      where e.tenant_id = ${t} and e.archived_at is null and ${branchIn(env.context, sql`e.branch_id`)}
      order by e.starts_on desc nulls last, e.created_at desc limit 500`);
    list = all.rows.filter((r) => nameScore(name, r.name) > 0);
  }
  if (!list.length) {
    if (name) throw new Refusal(fill(env.t.examNotFound, { name }));
    return null;
  }
  // The same name in several branches or groups: the newest is meant unless names differ.
  const names = new Set(list.map((r) => r.name.toLowerCase()));
  if (
    name &&
    names.size > 1 &&
    !list.some((r) => r.name.toLowerCase() === name.toLowerCase())
  )
    throw new PickNeeded(
      fill(env.t.pickOne, { name }),
      list.slice(0, 8).map((r) => ({
        kind: "exam",
        id: r.id,
        label: [r.name, r.on].filter(Boolean).join(" · "),
      })),
    );
  const exact = list.find(
    (r) => name && r.name.toLowerCase() === name.toLowerCase(),
  );
  const row = exact ?? list[0]!;
  env.slots.exam = { id: row.id, label: row.name };
  return env.slots.exam;
}

/** Puts a tapped pick into memory as the "previous" record, so the same calls can run again for it. */
export function applyPick(env: ToolEnv, pick: PickTarget): void {
  if (pick.kind === "group") env.slots.group = pick.group;
  else
    env.slots[pick.kind] = { id: pick.id, label: pick.label.split(" · ")[0]! };
}

export { branchIn, visibleStudent };
export type { Database };
