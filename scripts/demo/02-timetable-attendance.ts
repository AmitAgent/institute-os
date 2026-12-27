import {
  addDraftSlot,
  createClassroom,
  createPeriod,
  createSyllabusUnit,
  publishGroupTimetable,
  recordLessonProgress,
} from "@/modules/timetable";
import {
  openAttendanceSession,
  submitAttendanceSession,
  saveAttendanceDraft,
  correctAttendanceMark,
} from "@/modules/attendance";
import {
  createLeaveType,
  requestLeave,
  decideLeave,
  leaveCover,
  assignSubstitute,
  markStaffAttendance,
} from "@/modules/staff";
import { DEMO_TODAY } from "./env";
import {
  at,
  chance,
  db,
  eachLimit,
  handle,
  loadWorld,
  q,
  reseed,
  rnd,
  schoolDays,
  addDays,
} from "./lib";
import { CLASSES, weeklyPeriods } from "./plan";
import { UNITS } from "./syllabus";

const log = (t: string) =>
  console.log(`[timetable] ${(performance.now() / 1000).toFixed(0)}s ${t}`);
const TIMES: [string, string, string][] = [
  ["Period 1", "08:15", "08:55"],
  ["Period 2", "08:55", "09:35"],
  ["Period 3", "09:35", "10:15"],
  ["Period 4", "10:35", "11:15"],
  ["Period 5", "11:15", "11:55"],
  ["Period 6", "11:55", "12:35"],
  ["Period 7", "12:35", "13:15"],
];

/** Fills every class's week so that no teacher is in two rooms at once and a subject is spread over the days. */
function solve(teacherKey: (k: string, s: string) => string) {
  reseed(77);
  const width = (k: string) => (CLASSES.indexOf(k) < 3 ? 5 : 7);
  const grid = new Map<string, string[][]>(); // class -> day -> period -> subject
  for (const k of CLASSES) {
    const w = weeklyPeriods(k);
    const days: string[][] = Array.from({ length: 6 }, () => []);
    let d = 0;
    for (const s of Object.keys(w).sort((a, b) => w[b]! - w[a]!))
      for (let i = 0; i < w[s]!; i++) {
        while (days[d % 6]!.length >= width(k)) d++;
        days[d++ % 6]!.push(s);
      }
    grid.set(k, days);
  }
  const busy = new Map<string, number>();
  const slot = (t: string, d: number, p: number) => `${t}|${d}|${p}`;
  const add = (k: string, d: number, p: number, n: number) => {
    const x = slot(teacherKey(k, grid.get(k)![d]![p]!), d, p);
    busy.set(x, (busy.get(x) ?? 0) + n);
  };
  for (const k of CLASSES)
    grid.get(k)!.forEach((day, d) => day.forEach((_, p) => add(k, d, p, 1)));
  const clashAt = (k: string, d: number, p: number) =>
    (busy.get(slot(teacherKey(k, grid.get(k)![d]![p]!), d, p)) ?? 0) > 1;
  const cost = (k: string, d: number, p: number) => {
    const day = grid.get(k)![d]!;
    const same = day.filter((s) => s === day[p]).length;
    return (
      ((busy.get(slot(teacherKey(k, day[p]!), d, p)) ?? 0) - 1) * 10 +
      Math.max(0, same - 2) * 4
    );
  };
  for (let n = 0; n < 4_000_000; n++) {
    if (
      n % 2000 === 0 &&
      !CLASSES.some((k) =>
        grid.get(k)!.some((day, d) => day.some((_, p) => clashAt(k, d, p))),
      )
    )
      return grid;
    const k = CLASSES[Math.floor(rnd() * CLASSES.length)]!;
    const g = grid.get(k)!;
    const [d1, d2] = [Math.floor(rnd() * 6), Math.floor(rnd() * 6)];
    const [p1, p2] = [
      Math.floor(rnd() * width(k)),
      Math.floor(rnd() * width(k)),
    ];
    if (g[d1]![p1] === g[d2]![p2]) continue;
    if (cost(k, d1, p1) + cost(k, d2, p2) === 0 && rnd() > 0.02) continue;
    const swap = () => {
      add(k, d1, p1, -1);
      add(k, d2, p2, -1);
      [g[d1]![p1], g[d2]![p2]] = [g[d2]![p2]!, g[d1]![p1]!];
      add(k, d1, p1, 1);
      add(k, d2, p2, 1);
    };
    const before = cost(k, d1, p1) + cost(k, d2, p2);
    swap();
    const after = cost(k, d1, p1) + cost(k, d2, p2);
    if (after > before && rnd() > Math.exp((before - after) / 1.2)) swap();
  }
  throw new Error("no clash-free timetable found");
}

async function main() {
  await at("2026-04-01", "07:30");
  const w = await loadWorld();
  const { principal, owner } = w.ctx;
  const teacherFor = new Map(
    w.assignments
      .filter((a) => a.subject)
      .map((a) => [`${a.sectionId}|${a.subject}`, a.staffId]),
  );
  const tk = (k: string, s: string) =>
    teacherFor.get(`${w.klass(k).sectionId}|${s}`)!;
  const grid = solve(tk);
  log("clash-free week found");
  const rooms = new Map<string, string>();
  for (const k of CLASSES)
    rooms.set(
      k,
      (
        await createClassroom(db, principal, {
          branchId: w.branchId,
          name: `Room ${CLASSES.indexOf(k) + 1} (${k})`,
          capacity: 110,
        })
      ).id,
    );
  for (const [s, name] of [
    ["Computer Science", "Computer Lab"],
    ["Drawing", "Art Room"],
    ["Physical Education", "Playground"],
  ] as const)
    rooms.set(
      s,
      (
        await createClassroom(db, principal, {
          branchId: w.branchId,
          name,
          capacity: 120,
        })
      ).id,
    );
  const periods: string[] = [];
  for (const [name, startsAt, endsAt] of TIMES)
    periods.push(
      (
        await createPeriod(db, principal, {
          branchId: w.branchId,
          name,
          startsAt,
          endsAt,
        })
      ).id,
    );
  await eachLimit(CLASSES, 8, async (k) => {
    const g = grid.get(k)!;
    for (let d = 0; d < 6; d++)
      for (let p = 0; p < g[d]!.length; p++) {
        const s = g[d]![p]!;
        // Pre-primary PE has its own teacher and may share the playground hour, so it stays in the class room.
        const room =
          s === "Physical Education" && CLASSES.indexOf(k) < 3
            ? rooms.get(k)!
            : (rooms.get(s) ?? rooms.get(k)!);
        await addDraftSlot(db, principal, {
          group: { sectionId: w.klass(k).sectionId },
          weekday: d + 1,
          periodId: periods[p]!,
          subjectId: w.klass(k).subjects[s]!,
          staffId: tk(k, s),
          classroomId: room,
        });
      }
  });
  for (const k of CLASSES)
    await publishGroupTimetable(db, principal, {
      sectionId: w.klass(k).sectionId,
    });
  log("510 weekly periods published");

  // Syllabus units (per subject), and how far each class has got.
  const unitIds = new Map<string, string[]>();
  const subjectIds = new Map(
    w.classes.flatMap((c) => Object.entries(c.subjects)),
  );
  for (const [s, titles] of Object.entries(UNITS)) {
    const ids: string[] = [];
    for (const title of titles)
      ids.push(
        (
          await createSyllabusUnit(db, principal, {
            subjectId: subjectIds.get(s)!,
            title,
          })
        ).id,
      );
    unitIds.set(s, ids);
  }
  const months = ["2026-04-28", "2026-05-29", "2026-07-30", "2026-08-21"];
  for (const [m, day] of months.entries()) {
    await at(day, "14:00");
    await eachLimit(w.classes, 6, async (c) => {
      for (const s of Object.keys(c.subjects)) {
        const units = unitIds.get(s)!;
        const u = units[m];
        if (u)
          await recordLessonProgress(db, w.teacherOf(c.name, s), {
            group: { sectionId: c.sectionId },
            unitId: u,
            status: m === 3 ? "in_progress" : "completed",
          } as never);
      }
    });
  }
  log("syllabus and progress");

  // Attendance: a register for every class on every school day. Mostly regular children, some often away.
  reseed(5);
  const habit = new Map(
    w.pupils.map((p) => [
      p.enrollmentId,
      chance(0.05) ? 0.62 + rnd() * 0.12 : 0.92 + rnd() * 0.075,
    ]),
  );
  const days = schoolDays("2026-04-02", addDays(DEMO_TODAY, -1));
  const all = w.classes.map((c) => ({
    c,
    teacher: w.classTeacherOf(c.name),
    kids: w.inClass(c.name),
  }));
  const marks = (kids: { enrollmentId: string }[]) =>
    kids.map((k) => ({
      enrollmentId: k.enrollmentId,
      status: (rnd() < habit.get(k.enrollmentId)!
        ? chance(0.03)
          ? "late"
          : "present"
        : chance(0.3)
          ? "leave"
          : "absent") as "present" | "late" | "leave" | "absent",
    }));
  const label = "Morning";
  for (const day of days) {
    await at(day, "08:20");
    const today = all.map((x) => ({ ...x, m: marks(x.kids) }));
    await Promise.all(
      today.map(async (x) => {
        const s = await openAttendanceSession(db, x.teacher, {
          group: { sectionId: x.c.sectionId },
          date: day,
          label,
        } as never);
        await submitAttendanceSession(db, x.teacher, s.id, x.m);
      }),
    );
  }
  log(`attendance for ${days.length} school days`);
  // Today: some registers are in, one is half done, the rest are waiting for you to try.
  await at(DEMO_TODAY, "08:20");
  for (const [i, x] of all.entries()) {
    if (i >= 9) continue;
    const s = await openAttendanceSession(db, x.teacher, {
      group: { sectionId: x.c.sectionId },
      date: DEMO_TODAY,
      label,
    } as never);
    if (i < 8)
      await submitAttendanceSession(db, x.teacher, s.id, marks(x.kids));
    else
      await saveAttendanceDraft(
        db,
        x.teacher,
        s.id,
        marks(x.kids.slice(0, 60)),
      );
  }
  // A few corrections with reasons.
  await at("2026-08-21", "11:00");
  const wrong = await q<{ id: string; section_id: string }>(
    "select r.id, s.section_id from attendance_records r join attendance_sessions s on s.id=r.session_id where s.session_date='2026-08-21' and r.status='absent' order by r.id limit 5",
  );
  for (const r of wrong) {
    try {
      await correctAttendanceMark(db, owner, {
        recordId: r.id,
        status: "late",
        reason: "Reached school at 9:10 with a note from home",
      });
    } catch (e) {
      console.log("correction:", (e as Error).message);
      break;
    }
  }

  // Staff: leave types, leave with cover, and the staff register.
  await at("2026-04-01", "10:00");
  const casual = await createLeaveType(db, owner, {
    name: "Casual leave",
    yearlyAllowanceDays: 12,
  });
  const sick = await createLeaveType(db, owner, {
    name: "Sick leave",
    yearlyAllowanceDays: 10,
  });
  const T = (n: number) => w.teachers[n - 1]!;
  const ctxOf = (n: number) => w.teacherCtx.get(T(n).staffId)!;
  const leaves: [
    number,
    string,
    string,
    string,
    string,
    "approve" | "reject" | null,
  ][] = [
    [
      4,
      "2026-04-20",
      "2026-04-21",
      "casual",
      "Family function in Rohtak",
      "approve",
    ],
    [
      9,
      "2026-05-11",
      "2026-05-12",
      "sick",
      "Fever, doctor advised rest",
      "approve",
    ],
    [6, "2026-07-13", "2026-07-15", "sick", "Viral infection", "approve"],
    [12, "2026-07-24", "2026-07-24", "casual", "Bank work", "reject"],
    [
      8,
      "2026-08-24",
      "2026-08-26",
      "sick",
      "Down with dengue, on bed rest",
      "approve",
    ],
    [14, "2026-08-31", "2026-09-01", "casual", "Sister's wedding", null],
    [
      15,
      "2026-08-27",
      "2026-08-27",
      "casual",
      "Travelling home for Raksha Bandhan",
      null,
    ],
  ];
  const onLeave = new Map<string, Set<number>>();
  for (const [n, from, to, type, reason, decision] of leaves) {
    await at(from > DEMO_TODAY ? DEMO_TODAY : addDays(from, -1), "09:30");
    const { id } = await requestLeave(db, ctxOf(n), {
      typeId: type === "sick" ? sick.id : casual.id,
      startsOn: from,
      endsOn: to,
      reason,
    } as never);
    if (decision)
      await decideLeave(db, principal, {
        leaveId: id,
        decision,
        note:
          decision === "reject"
            ? "Unit tests that day, please pick another"
            : "",
      } as never);
    if (decision === "approve") {
      for (let d = from; d <= to; d = addDays(d, 1))
        onLeave.set(d, new Set([...(onLeave.get(d) ?? []), n]));
      if (from === DEMO_TODAY) {
        const cover = await leaveCover(db, principal, id);

        const groups =
          (
            cover as unknown as {
              groups?: { key?: string; groupKey?: string }[];
            }
          )?.groups ?? [];
        // Two classes are covered; the others are left for you to assign.
        for (const g of groups.slice(0, 2))
          await assignSubstitute(db, principal, {
            leaveId: id,
            groupKey: (g.groupKey ?? g.key)!,
            substituteStaffId: T(10).staffId,
          } as never);
      }
    }
  }
  const staffAll = await q<{ id: string; n: number | null }>(
    `select s.id, case when u.email like 'teacher%' then substring(u.email from 8 for position('@' in u.email)-8)::int end n
    from staff s join tenant_memberships m on m.id=s.membership_id join users u on u.id=m.user_id where s.tenant_id=$1`,
    [w.tenantId],
  );
  for (const day of [...schoolDays("2026-07-01", DEMO_TODAY)]) {
    await at(day, "08:40");
    await Promise.all(
      staffAll.map((s) => {
        const away = s.n && onLeave.get(day)?.has(s.n);
        return markStaffAttendance(db, principal, {
          staffId: s.id,
          day,
          status: away
            ? "leave"
            : chance(0.02)
              ? "half_day"
              : chance(0.01)
                ? "absent"
                : "present",
        } as never);
      }),
    );
  }
  log("staff leave, cover and register");
  await handle.pool.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
